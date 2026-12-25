// Exercise delayed overlap with real media, the 10 Hz seek path and the WASM matcher.
const assert = require('node:assert/strict');
const {execFileSync} = require('node:child_process');
const {readFileSync} = require('node:fs');
const run = require('./browser.cjs');

run(async ({p, click, text, done, fixture, requests}) => {
  await click('tab-report');
  const encode = (name, input) => execFileSync('ffmpeg', [
    '-nostdin','-v','error','-n','-f','lavfi','-i',input,'-c:v','libx264',
    '-preset','ultrafast','-threads','2','-pix_fmt','yuv420p','-qp','18',
    '-g','30','-movflags','+faststart',fixture(name),
  ]);
  const scene = 'testsrc2=size=180x320:rate=30:duration=';
  encode('a24.mp4',scene+'24');
  encode('b25.mp4','testsrc=size=180x320:rate=30:duration=5,format=yuv420p[lead];'+
    scene+'20[body];[lead][body]concat=n=2:v=1:a=0');
  encode('late-inpoint.mp4','testsrc2=size=96x64:rate=10:duration=65');
  await p.setViewportSize({width:390,height:844});
  await click('clear');

  const el = id => p.locator('#'+id);
  const load = (side,file) => el(side).setInputFiles(fixture(file));
  const start = (side,value) => el('start-'+side).fill(value);
  async function submit(id = 'compare') {
    await click(id);
    await done();
    assert.equal(await p.locator('#decoding video').count(),0);
  }
  async function csv(id, name) {
    const [download] = await Promise.all([p.waitForEvent('download'),click(id)]);
    assert.equal(download.suggestedFilename(),'videobench-'+name+'.csv');
    const [header,...lines] = readFileSync(await download.path(),'utf8').trim().split(/\r?\n/);
    const keys = header.split(',');
    return lines.map(line => {
      const fields = line.split(',');
      assert.equal(fields.length,keys.length);
      return Object.fromEntries(keys.map((key,i) => [key,fields[i]]));
    });
  }
  async function checkSignals(a,b) {
    assert(await el('download').isDisabled() && await el('save-signals').isVisible());
    const rows = await csv('save-signals','signals');
    assert.equal(rows.length,a.length+b.length);
    assert(rows.every(row => row.seek_preview === '1' && !('b_minus_a_us' in row)));
    for (const [deck,times] of [['A',a],['B',b]]) {
      const samples = rows.filter(row => row.deck === deck);
      assert.deepEqual(samples.map(row => Number(row.time_us)),times);
      assert(samples.every((row,i) => Number(row.sample) === i+1));
    }
  }
  const ticks = (startUs,n=40) => Array.from({length:n},(_,i) => startUs+i*100000);

  // Real presentation callbacks can return a preroll frame. Sending original
  // minute-plus PTS to the short-clip matcher would exceed its clock limit.
  for (const side of ['a','b']) {
    await load(side,'late-inpoint.mp4');
    await start(side,'63.125');
  }
  await submit();
  assert.match(await text('sampling-note'), /Identical files/, await text('status'));
  const late = await csv('download','pairs');
  assert(late.length >= 10 && late.length <= 19);
  for (const row of late) {
    assert.equal(row.a_time_us,row.b_time_us);
    assert(Number(row.a_time_us)>=63125000 && Number(row.a_time_us)<65000000);
  }
  await click('clear');
  await p.evaluate(() => {
    Object.defineProperty(HTMLVideoElement.prototype,
      'requestVideoFrameCallback',{configurable:true,value:undefined});
  });
  await load('a','a24.mp4');
  await load('b','b25.mp4');
  for (const [side,value] of [['a','-1'],['b','0.0001'],['b','']]) {
    await start(side,value);
    await submit();
    assert.match(await text('status'),new RegExp('Start '+side.toUpperCase()+' must be in seconds'));
    assert.equal(await p.evaluate(() => document.activeElement.id),'start-'+side);
    await start(side,'0');
  }
  await start('a','24');
  await submit();
  assert.match(await text('status'),/Start must be before the end/);
  await click('zero-a');

  await el('span').fill('4');
  // The first four seconds are unrelated. Both clocks must survive a failed match.
  await submit();
  assert.equal(await text('count'),'0',await text('status'));
  assert.equal(await text('quality'),'—');
  await checkSignals(ticks(0),ticks(0));
  await start('a','1.125');
  await start('b','5.125');
  await click('ahead-b');
  assert.equal(await el('start-b').inputValue(),'6.125');
  assert(await el('play').isDisabled() && await el('save-signals').isHidden());
  await submit();
  const count = Number(await text('count'));
  assert(count >= 36 && count <= 40,await text('status'));
  assert(await el('save-signals').isHidden() && await el('download').isEnabled());
  const pairs = await csv('download','pairs');
  assert.equal(pairs.length,count);
  for (const row of pairs) {
    assert.equal(row.seek_preview,'1');
    assert.equal(row.a_sample,row.b_sample);
    assert.equal(Number(row.a_time_us),1125000+(Number(row.a_sample)-1)*100000);
    assert.equal(Number(row.b_time_us),6125000+(Number(row.b_sample)-1)*100000);
    assert.equal(row.b_minus_a_us,'5000000');
  }
  assert.match(await text('sampling-note'),/A 1\.125 s .*5\.025 s .*B 6\.125 s .*10\.025 s/);

  // Same source bytes with different in-points must never reuse the first decode.
  for (const side of ['a','b']) {
    await load(side,'late-inpoint.mp4');
    assert.equal(await el('start-'+side).inputValue(),'0');
  }
  await start('a','60.125');
  await start('b','63.525');
  await submit('inspect-both');
  assert.equal(await text('count'),'—',await text('status'));
  assert.doesNotMatch(await text('sampling-note'),/Identical files/);
  await checkSignals(ticks(60125000),ticks(63525000,15));
  await click('clear');
  assert.deepEqual(requests,[]);
  console.log('Delayed overlap:',count,'pairs, +5 s in source clocks. Invalid starts and independent signals beyond 60 s passed.');
});
