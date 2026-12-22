// Real loopback player. No page routes, script replacements, or media uploads.
const assert = require('node:assert/strict');
const {execFileSync} = require('node:child_process');
const {join} = require('node:path');
process.env.VIDEOBENCH_AVC_PREVIEW = '1';
const run = require('./graph-clock.cjs');
run(async ({p,fixture,click,done,text,requests})=>{
  const kit=fixture('test');
  execFileSync('sh',[join(__dirname,'phone-fixtures.sh'),kit],{stdio:'inherit'});
  const workers=[];
  p.on('worker',w=>{if(w.url().includes('capture-worker.js')) workers.push(w);});
  await p.setInputFiles('#a',join(kit,'A.mp4'));
  await p.fill('#start-a','18.500');
  await p.fill('#span','4');
  for(const [name,count] of [['B',240],['cut',228],['other',0]]) {
    await p.setInputFiles('#b',join(kit,name+'.mp4'));
    await p.fill('#start-b',name==='B'?'19.501':'0');
    if(name==='B') {
      const first=p.waitForEvent('worker',{predicate:w=>w.url().includes('capture-worker.js')});
      await click('compare');
      await first;
      await click('stop');
      await done();
      assert(await p.isDisabled('#download'));
      assert.equal(await text('count'),'');
    }
    const before=workers.length;
    await click('compare');
    await done();
    const note=await text('sampling-note');
    console.log(name,await text('count'),note);
    for(const id of ['A','B']) assert(note.includes(id+' · AVC decoder preview.'),await text('status'));
    assert.equal(workers.length-before,2);
    assert.equal(Number(await text('count')),count);
    if(count) {
      const [file]=await Promise.all([p.waitForEvent('download'),click('download')]);
      await file.saveAs(join(kit,name+'-report.csv'));
    } else {
      assert.equal(await text('quality'),'—');
      assert(await p.isDisabled('#download'));
    }
  }
  const proof=JSON.parse(execFileSync('python3',['-IB',join(__dirname,'phone-exports.py'),
    kit,join(kit,'B-report.csv'),join(kit,'cut-report.csv')],{encoding:'utf8'}));
  assert(proof.sound.csv_exact && proof.cut.csv_exact && !proof.device_verified);
  assert.deepEqual(requests,[]);
  console.log('PASS standalone player worker cancellation, 240/240 and 228/228 exact, unrelated withheld.');
}).catch(e=>{ console.error(e);process.exitCode=1; });
