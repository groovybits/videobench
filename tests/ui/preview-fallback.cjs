// Both tracks are legitimate. The preview supports exactly one video track,
// so it must discard the index and leave ordinary playback in charge.
const assert = require('node:assert/strict');
const {execFileSync} = require('node:child_process');
const {readFileSync} = require('node:fs');
process.env.VIDEOBENCH_AVC_PREVIEW='1';
require('./graph-clock.cjs')(async ({p,fixture,click,done,text,requests})=>{
  const plain=fixture('one.mp4'), multi=fixture('two.mp4');
  function ff(...args) { execFileSync('ffmpeg',['-nostdin','-v','error','-n',...args]); }
  ff('-f','lavfi','-i','testsrc2=size=192x108:rate=16','-frames:v','32','-an',
    '-c:v','libx264','-threads','1','-g','16','-bf','2','-sc_threshold','0',plain);
  ff('-i',plain,'-map','0:v','-map','0:v','-c','copy',multi);
  let workers=0;
  p.on('worker',w=>{if(w.url().includes('capture-worker.js')) workers++;});
  for (const side of ['a','b']) await p.setInputFiles('#'+side,multi);
  let control;
  for(const opted of [false,true]) {
    await p.setChecked('#avc-control',opted);
    await click('compare');
    await done();
    const note=await text('sampling-note');
    console.log('Opted in',opted,await text('count'),note);
    assert.equal(workers,Number(opted)); // identical decks share one complete capture
    assert.equal(note.includes('AVC preview unavailable'),opted);
    assert.equal(Number(await text('count')),32);
    const [file]=await Promise.all([p.waitForEvent('download'),click('download')]);
    const rows=readFileSync(await file.path(),'utf8').trim().split(/\r?\n/);
    assert.equal(rows.length,33);
    for (const [i,row] of rows.slice(1).entries())
      assert.deepEqual(row.split(',').slice(0,5).map(Number),[i+1,i+1,i*62500,i*62500,0]);
    if (opted) assert.deepEqual(rows,control);
    else control=rows;
  }
  assert.deepEqual(requests,[]);
  console.log('PASS dual video fallback and ordinary playback, 32/32 timestamps, identical CSV.');
}).catch(e=>{console.error(e);process.exitCode=1;});
