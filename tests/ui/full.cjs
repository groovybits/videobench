// Time and index continuity through the WebAssembly call boundaries.
// No external media. A remux forces separate decodes, with the same presentation times.
const assert = require('node:assert/strict');
const {execFileSync} = require('node:child_process');
const {readFileSync} = require('node:fs');
const run = require('./browser.cjs');

run(async ({p,click,text,done,fixture,requests}) => {
  const encode = (...args) => execFileSync('ffmpeg',['-nostdin','-v','error','-n',...args]);
  const long = process.env.VIDEOBENCH_LONG_ANALYSIS === '1';
  const seconds = long ? 126 : 24, fps = long ? 10 : 30;
  encode('-f','lavfi','-i','testsrc2=size=180x320:rate='+fps+':duration='+seconds,
    '-c:v','libx264','-threads','2','-g','12','-bf','0','-preset','ultrafast','-pix_fmt','yuv420p',fixture('full.mp4'));
  encode('-i',fixture('full.mp4'),'-c','copy',fixture('full.mov'));
  const el=id=>p.locator('#'+id);
  await click('clear');
  await p.setViewportSize({width:390,height:844});
  await click('tab-report');
  for (const [side, file] of [['a','full.mp4'],['b','full.mov']]) await el(side).setInputFiles(fixture(file));
  assert.equal(await el('span').inputValue(),'');
  assert(await p.evaluate(()=>document.body.scrollWidth<=innerWidth+1));
  assert(await el('full').isDisabled());
  let fetches=0;
  p.context().on('request',req=>{ if (req.url().endsWith('framealign.wasm')) fetches++; });
  await click('compare');
  await p.waitForFunction(()=>!document.querySelector('#show-tapes').disabled,null,{timeout:(seconds*3+30)*1000});
  const count=Number(await text('count'));
  assert(count>=seconds*fps*.90, count+' pairs. '+await text('status'));
  assert.equal(fetches,1);
  assert.match(await text('sampling-note'), /Full clip/);
  const [file]=await Promise.all([p.waitForEvent('download'),click('download')]);
  const [head,...rows]=readFileSync(await file.path(),'utf8').trim().split(/\r?\n/);
  assert.equal(rows.length,count);
  const keys=head.split(',');
  let last=-1;
  for(const line of rows) {
    const cols=line.split(',');
    const val=name=>Number(cols[keys.indexOf(name)]);
    assert.equal(val('a_truncated')+val('b_truncated'),0);
    assert.equal(val('a_time_us'),val('b_time_us'));
    assert(val('a_time_us')>last,'duplicate or backward clock');
    last=val('a_time_us');
  }
  assert(last>=(seconds-.2)*1e6);
  console.log('Full clip',count,'of',seconds*fps,'identical PTS, no duplicates, final pair',last,'us. WASM requests',fetches);
  await el('span').fill('0');
  await click('compare');
  assert.match(await text('status'),/positive analysis length/);
  await el('span').fill('2.5');
  for(const side of ['a','b']) await el('start-'+side).fill('8.5');
  await click('compare'); await done();
  assert.match(await text('sampling-note'),/Selected excerpts.*8\.5.*10\./);
  await click('full');
  assert.equal(await el('span').inputValue(),'');
  assert(await el('full').isDisabled());
  assert.equal(await text('count'),'');
  assert.deepEqual(requests,[]);
  console.log('PASS zoom, input validation and reset');
});
