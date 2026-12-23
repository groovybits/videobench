// Exercise media delivery through the staged tape UI, including a stalled decoder.
const assert=require('node:assert/strict');
const {execFileSync}=require('node:child_process');
const fs=require('node:fs'),os=require('node:os'),path=require('node:path');
const withShelf=require('./check.cjs');

function clips(dir) {
  const full=Array.from({length:12},(_,i)=>i*100000);
  function make(name,filters,expected) {
    const file=path.join(dir,name+'.mp4');
    execFileSync('ffmpeg',['-v','error','-nostdin','-n','-f','lavfi','-i',
      'testsrc2=size=160x96:rate=10:duration=1.2','-vf',filters,
      '-fps_mode','passthrough','-c:v','libx264','-threads','1','-qp','14','-g','1',file]);
    const data=execFileSync('ffprobe',['-v','error','-select_streams','v:0','-show_entries',
      'frame=best_effort_timestamp_time','-of','json',file]);
    const pts=JSON.parse(data).frames.map(f=>Math.round(+f.best_effort_timestamp_time*1e6));
    assert.deepEqual(pts,expected);
    return {file,pts};
  }
  const a=make('reference','null',full);
  const b=make('copy','scale=320:192',full);
  const hole=make('source-gap',"select='not(eq(n,5))',scale=320:192",full.filter(t=>t!==500000));
  return {a,b,hole};
}
async function run({p,base,requests},dir) {
  const {a,b,hole}=clips(dir);
  await p.addInitScript(()=>{
    const proto=HTMLVideoElement.prototype,request=proto.requestVideoFrameCallback;
    proto.requestVideoFrameCallback=function(fn) {
      const video=this;
      return request.call(video,function deliver(now,meta) {
        const test=window.delivery;
        if(test && video.videoWidth===320 && Math.round(meta.mediaTime*1e6)===500000) {
          test.seen.push(video.playbackRate);
          // Model a missed delivery without changing the native PTS or counter.
          if(test.mode==='loss'||(test.mode==='retry'&&video.playbackRate===.5)) {
            test.omitted++;
            request.call(video,deliver);
            return;
          }
          if(test.mode==='partial') video.pause();
        }
        fn(now,meta);
      });
    };
  });
  await p.goto(base+'bench.html');
  const el=id=>p.locator('#'+id);
  const card=title=>p.locator('#local-tapes article').filter({has:p.getByText(title,{exact:true})});
  const read=async button=>{
    const [download]=await Promise.all([p.waitForEvent('download'),button.click()]);
    return fs.readFileSync(await download.path(),'utf8');
  };
  const saved=new Map();
  for (const mode of ['loss','retry','source gap','partial']) {
    const clip=mode==='source gap'?hole:b;
    const lost=mode==='loss',partial=mode==='partial',warn=lost||partial;
    await p.evaluate(mode=>{window.delivery={mode,seen:[],omitted:0}},mode);
    await el('a').setInputFiles(a.file);
    await el('b').setInputFiles(clip.file);
    await el('compare').click();
    await p.waitForSelector('#download:enabled',{timeout:30000});
    const expected=clip.pts.filter(t=>(!lost||t!==500000)&&(!partial||t<=500000));
    const trace=await p.evaluate(()=>window.delivery);
    assert.equal(trace.omitted,lost?2:mode==='retry'?1:0,mode);
    assert.deepEqual(trace.seen,mode==='source gap'?[]:partial?[.5]:[.5,.25],mode);
    const note=await el('sampling-note').innerText();
    assert.equal(note.includes('uncaptured pictures on B'),warn,note);
    assert.equal(note.includes('Partial preview'),partial,note);
    const csv=(await read(el('download'))).trim().split(/\r?\n/).slice(1).map(row=>row.split(',').map(Number));
    assert(csv.length>0);
    for(const row of csv) {
      assert.deepEqual(row.slice(8),[0,+warn,0,0,0,0,0,+partial]);
      assert.equal(row[2],a.pts[row[0]-1]);
      assert.equal(row[3],expected[row[1]-1]);
    }
    await el('show-tapes').click();
    await el('tape-title').fill(mode);
    await el('save-tape').click();
    const current=card(mode);
    await current.waitFor();
    const summary=await current.innerText();
    console.log(mode,trace,note,summary.replaceAll('\n',' '));
    assert.equal(summary.includes('uncaptured pictures on B'),warn,mode);
    assert.equal(summary.includes('Partial preview'),partial,mode);
    assert.equal(await current.locator('.capture-warning').count(),Number(warn));
    assert.equal((await el('tape-message').innerText()).includes('uncaptured pictures on B'),warn);
    const report=JSON.parse(await read(current.getByRole('button',{name:'Report ↓'})));
    assert.deepEqual(report.skipped,[false,warn]);
    assert.deepEqual(report.partial,[false,partial]);
    assert.deepEqual(report.samples,[a.pts.length,expected.length]);
    assert.deepEqual(report.sampleTimesUs,[a.pts,expected]);
    assert.equal(report.capture[1].callbackMisses,Number(lost));
    assert.deepEqual(report.pairs.map(row=>row.slice(0,5)),
      csv.map(([i,j,ta,tb,,distance])=>[i-1,j-1,ta,tb,distance]));
    assert.equal(report.notes.some(t=>t.includes('uncaptured pictures on B')),warn);
    assert.equal(report.notes.some(t=>t.includes('Partial preview')),partial);
    assert(!JSON.stringify(report).includes('.mp4'));
    saved.set(mode,{summary,report});
    await el('close-tapes').click();
    await el('clear').click();
  }
  await p.setViewportSize({width:390,height:844});
  await p.reload();
  await el('show-tapes').click();
  for (const [label,{summary,report}] of saved) {
    const row=card(label);
    assert.equal(await row.innerText(),summary,label);
    assert.deepEqual(JSON.parse(await read(row.getByRole('button',{name:'Report ↓'}))),report,label);
  }
  assert(await el('tape-window').evaluate(d=>d.scrollWidth<=d.clientWidth));
  await card('partial').getByRole('button',{name:'Load',exact:true}).click();
  // The click starts an IndexedDB read. Wait for the restore to commit.
  await el('tape-window').waitFor({state:'hidden'});
  assert.match(await el('status').innerText(),/Partial preview/);
  assert(await el('results').isHidden());
  await el('b').setInputFiles(hole.file);
  assert.doesNotMatch(await el('status').innerText(),/Partial preview|uncaptured/);
  // An earlier card only saved flags. It must still show warnings without
  // inventing timings or counters. Limit this mutation to the test database.
  await p.evaluate(()=>new Promise((resolve,reject)=>{
    const req=indexedDB.open('groovy-video-tapes');
    req.onerror=()=>reject(req.error);
    req.onsuccess=()=>{
      const db=req.result,tx=db.transaction('cards','readwrite');
      const cursor=tx.objectStore('cards').openCursor();
      cursor.onsuccess=()=>{
        const c=cursor.result;
        if(!c) return;
        const old=c.value;
        if(old.title!=='partial') return c.continue();
        delete old.report.capture;
        delete old.report.sampleTimesUs;
        delete old.report.identical;
        old.title='Legacy';old.report.seek=true;
        c.update(old);
      };
      tx.oncomplete=()=>resolve();
      tx.onabort=()=>reject(tx.error);
      db.close();
    };
  }));
  await p.reload();
  await el('show-tapes').click();
  const old=card('Legacy');
  assert.match(await old.innerText(),/Partial preview.*on B.*Seek preview/s);
  const legacy=JSON.parse(await read(old.getByRole('button',{name:'Report ↓'})));
  assert.equal(legacy.capture,undefined);
  assert.equal(legacy.sampleTimesUs,undefined);
  assert.deepEqual(legacy.partial,[false,true]);
  assert.match(legacy.notes.join(' '),/Partial preview.*uncaptured pictures on B.*Seek preview/);
  assert(!requests.some(s=>s.endsWith('.mp4')));
  console.log('PASS capture loss, clean retry, source gap, partial, CSV, JSON, reopen, source replacement and legacy flags.');
}
const dir=fs.mkdtempSync(path.join(os.tmpdir(),'videobench-warning-'));
withShelf(args=>run(args,dir)).finally(()=>fs.rmSync(dir,{recursive:true,force:true}))
  .catch(e=>{console.error(e);process.exitCode=1});
