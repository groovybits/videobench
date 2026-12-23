// Independent playback controls for camera timestamps with repeated pictures.
// Run VIDEOBENCH_FIREFOX=1 node tests/ui/firefox-control.cjs with the ordinary player.
const assert = require('node:assert/strict');
const {execFileSync} = require('node:child_process');
const {readFileSync} = require('node:fs');
const {join} = require('node:path');
const run = require('./browser.cjs');
const classifyCards = require('./card-rows.cjs');

// A deterministic 8×8 tile card. Its top row records the source picture number.
// Nothing in the capture or alignment code is given this map.
function card(id) {
  const image = Buffer.alloc(128*128);
  let seed = id+121;
  for (let y=0;y<8;++y) for (let x=0;x<8;++x) {
    seed = (Math.imul(seed,1664525)+1013904223)>>>0;
    const value = y===0 ? ((id>>x)&1)*210+16 : 16+(seed>>>25)+((seed>>>24)%80);
    for (let r=0;r<16;++r) {
      const offset = (16*y+r)*128+16*x;
      image.fill(value,offset,offset+16);
    }
  }
  return image;
}

function encode(file, ids) {
  execFileSync('ffmpeg',['-v','error','-nostdin','-n','-f','rawvideo','-pix_fmt','gray',
    '-s','128x128','-r','16','-i','pipe:0','-pix_fmt','yuv420p','-c:v','libx264',
    '-threads','1','-qp','16','-g','1','-movflags','+faststart',file], {input:Buffer.concat(ids.map(card))});
  const info = JSON.parse(execFileSync('ffprobe',['-v','error','-select_streams','v:0','-show_entries',
    'frame=best_effort_timestamp_time','-of','json',file]));
  const clocks = info.frames.map(f=>Math.round(+f.best_effort_timestamp_time*1e6));
  assert.deepEqual(clocks,ids.map((_,i)=>i*62500));
  const hashes = execFileSync('ffmpeg',['-v','error','-nostdin','-i',file,'-f','framemd5','-'],
    {encoding:'utf8'}).trim().split(/\r?\n/).filter(l=>!l.startsWith('#')).map(l=>l.split(',').at(-1).trim());
  assert.equal(ids.length, hashes.length);
  return {file, frames:ids.map((id,i)=>({id,us:clocks[i],hash:hashes[i]}))};
}

// Read retained samples after matching. A correct timestamp cannot establish
// picture identity and the public pairs CSV excludes unpaired holds.
function observe(sequences) {
  window.cards = sequences.map(seq=>seq.map(({timeUs,image})=>{
    const {width,height,data} = image;
    let id=0;
    for(let i=0;i<8;i++) {
      const x=Math.floor(width*(2*i+1)/16),y=Math.floor(height/16);
      if(data[4*(y*width+x)]>128) id|=1<<i;
    }
    return [id,timeUs];
  }));
}

run(async ({p,click,text,fixture,done,requests})=>{
  const seq = Array.from({length:32},(_,i)=>i);
  const a = encode(fixture('cards.mp4'),seq);
  const b = encode(fixture('edit.mp4'),[...seq.slice(0,10),9,9,...seq.slice(10,18),...seq.slice(22)]);
  const c = encode(fixture('other.mp4'),seq.map(i=>i+32));
  const byID = new Map();
  for (const {id,hash} of [...a.frames,...b.frames,...c.frames]) {
    if (byID.has(id)) assert.equal(hash,byID.get(id),'decoded frame changed for card '+id);
    byID.set(id,hash);
  }
  assert.equal(new Set(byID.values()).size,64,'the hold is the only repeated card in a file');
  let source = readFileSync(join(__dirname,'../../lab/videobench/bench.js'),'utf8');
  const trace=process.env.VIDEOBENCH_TRACE_CLOCK==='1';
  const lose=process.env.VIDEOBENCH_LOSE_CALLBACK==='1';
  function after(mark, code) {
    assert.equal(source.split(mark).length,2,'review hook for '+mark);
    source=source.replace(mark,()=>mark+code);
  }
  if (trace) {
    after('const timeUs = Math.round(meta.mediaTime * 1000000);',`
      window.clockTrace.push([side,rate,meta.presentedFrames,timeUs,Math.round(video.currentTime*1e6),samples.length,pendingUs??null]);`);
    after('const missed = skipped || metadata.countMismatch || metadata.uncertainTail;',`
      window.clockTrace.push({side,rate,missed,metadata,err:err?.message,pts:samples.map(s=>s.timeUs)});`);
    after('const fresh = await attempt(.25);',`
      window.clockTrace.push({prior:e.samples.length,fresh:fresh.samples.length,
        mismatch:e.samples.flatMap(s=>{
          const other=fresh.samples.find(t=>t.timeUs===s.timeUs);
          return other&&samePixels(s.image,other.image)?[]:[s.timeUs];
        })});`);
    after('if (improvesCapture(clip, next)) clip = next;',`
      window.clockTrace.push({side:id,kept:clip.samples.length,accepted:clip===next});`);
  }
  if (lose) {
    // Suppress delivery once on the initial read of the unedited input.
    // Keep the native counter intact. The replay gets no replacement pixels or timestamps.
    after('let presentationTimer, pendingUs;',`
      if (window.injectLoss && file.name==='cards.mp4' && !seek) {
        window.attempts.push([side,rate]);
        const request=video.requestVideoFrameCallback.bind(video);
        video.requestVideoFrameCallback=fn=>request(function observe(now,meta) {
          if (rate===.5 && Math.round(meta.mediaTime*1e6)===1750000 && !window.omissions) {
            window.omissions++;
            callback=request(observe);
          } else fn(now,meta);
        });
      }`);
  }
  const anchor = 'const data = {...summarize(sequences, pairs),reason,starts,metadata};';
  assert.equal(source.split(anchor).length,2,'review sample observation hook');
  await p.route(new URL('bench.js',p.url()).href+'?*',r=>r.fulfill({
    contentType:'text/javascript',body:source.replace(anchor,()=>anchor+'\n('+observe.toString()+')(sequences);'),
  }));
  await p.reload();
  await done();
  const failures = [];
  for (const [label,left,right] of [['cut',a,b],['reverse cut',b,a],['unrelated',a,c],['reverse unrelated',c,a]]) {
    if (await p.locator('#clear').isEnabled()) await click('clear');
    await p.evaluate(inject=>{
      window.cards=null;window.clockTrace=[];window.injectLoss=inject;window.attempts=[];window.omissions=0;
    },lose && label.includes('cut'));
    await p.locator('#a').setInputFiles(left.file);
    await p.locator('#b').setInputFiles(right.file);
    await click('compare');
    await done();
    const captured = await p.evaluate(()=>window.cards);
    if (trace) console.log('trace',label,JSON.stringify(await p.evaluate(()=>window.clockTrace)));
    if (lose && label.includes('cut')) {
      const side=left===a?'A':'B';
      const probe=await p.evaluate(()=>[window.omissions,window.attempts]);
      console.log(label,'omitted callbacks and reads',probe);
      if (JSON.stringify(probe)!==JSON.stringify([1,[[side,.5],[side,.25]]]))
        failures.push({label,expected:'one suppression and a single slower read on '+side,probe});
    }
    if (!captured) {
      failures.push({label,error:await text('status')});
      continue;
    }
    for (const [side,file] of [left,right].entries()) {
      const expected = file.frames.map(f=>[f.id,f.us]);
      if (JSON.stringify(captured[side])!==JSON.stringify(expected))
        failures.push({label,side,expected,captured:captured[side]});
    }
    const n = Number(await text('count'));
    assert(!/Identical files/.test(await text('sampling-note')));
    if (left===c || right===c) {
      console.log(label,n,'pairs, quality',await text('quality'));
      assert.equal(n,0);
      assert.equal(await text('quality'),'—');
      assert(await p.locator('#download').isDisabled());
      continue;
    }
    // Repeated picture 9 is deliberately ambiguous. No occurrence is scored.
    const expected = left.frames.flatMap(({id,us},i)=>{
      const j = right.frames.findIndex(f=>f.id===id);
      if (j<0 || id===9) return [];
      const target = right.frames[j].us;
      return [[i+1,j+1,us,target,target-us]];
    });
    assert.equal(expected.length,27);
    const rows = [];
    if (n) {
      const [download] = await Promise.all([p.waitForEvent('download'),click('download')]);
      const csv = readFileSync(await download.path(),'utf8').trim().split(/\r?\n/);
      assert(csv[0].startsWith('a_sample,b_sample,a_time_us,b_time_us,b_minus_a_us,'));
      for (const row of csv.slice(1)) rows.push(row.split(',').slice(0,5).map(Number));
    }
    assert.equal(rows.length,n);
    const missing = (xs,ys)=>xs.filter(x=>!ys.some(y=>x.every((v,i)=>y[i]===v)));
    const wrong = missing(rows,expected), lost = missing(expected,rows);
    console.log(label,n,'pairs,',wrong.length,'unexpected rows,',lost.length,'missing rows');
    const diagnostics=classifyCards(expected,rows,captured,[left.frames,right.frames]);
    console.log(label,'source identities and timestamps',diagnostics);
    if (JSON.stringify(rows)!==JSON.stringify(expected)) failures.push({label,wrong,lost,rows});
  }
  assert.deepEqual(requests,[]);
  console.log('Differences',JSON.stringify(failures));
  assert.deepEqual(failures,[]);
  console.log('PASS exact clocks, card IDs, unscored hold, cut recovery and unrelated sources in both orders.');
});
