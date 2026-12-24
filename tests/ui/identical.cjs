// Distinguish byte equality from equal names, sizes, clocks and decoded excerpts.
const assert = require('node:assert/strict');
const {execFileSync} = require('node:child_process');
const {appendFileSync, copyFileSync, mkdirSync, statSync, utimesSync} = require('node:fs');
const run = require('./browser.cjs');

run(async ({p, click, done, fixture, text, requests}) => {
  await click('tab-report');
  const movie = fixture('source.mov');
  execFileSync('ffmpeg', ['-nostdin', '-loglevel', 'error', '-n', '-f', 'lavfi',
    '-i', 'testsrc2=size=360x640:rate=30:duration=24', '-c:v', 'libx264',
    '-threads', '2', '-preset', 'veryfast', '-pix_fmt', 'yuv420p', '-movflags', '+faststart', movie]);
  const free = Buffer.alloc(2 * 1024 * 1024);
  free.writeUInt32BE(free.length, 0);
  free.write('free', 4);
  function copy(dir, lastByte, source=movie) {
    mkdirSync(fixture(dir));
    // Keep the MP4 reference on the playback cache path. Rewrapping
    // its name as MOV would trigger the separate file decoder instead.
    const name = fixture(dir + (source.endsWith('.mp4') ? '/phone.mp4' : '/phone.mov'));
    copyFileSync(source, name);
    free[free.length - 1] = lastByte;
    appendFileSync(name, free);
    utimesSync(name, 1700000000, 1700000000);
    return name;
  }
  const a = copy('a', 0), same = copy('same', 0), changed = copy('changed', 1);
  assert.equal(statSync(a).size, statSync(changed).size);
  assert.equal(statSync(a).mtimeMs, statSync(changed).mtimeMs);
  await p.setViewportSize({width:390, height:844});
  await click('clear');
  await p.evaluate(() => {
    const proto = HTMLMediaElement.prototype;
    const src = Object.getOwnPropertyDescriptor(proto, 'src');
    window.videoLoads = 0;
    Object.defineProperty(HTMLVideoElement.prototype, 'src', {
      ...src,
      set(value) {
        // A preview and the independent playback/thumbnail players all
        // open blobs. Only the capture player mounts under #decoding.
        if (this.closest('#decoding') && String(value).startsWith('blob:')) window.videoLoads++;
        src.set.call(this, value);
      },
    });
  });
  const note = p.locator('#sampling-note');
  // A short, clean control can be reused. A warned phone capture cannot.
  const short = fixture('clean.mp4');
  execFileSync('ffmpeg',['-nostdin','-v','error','-n','-f','lavfi','-i','testsrc2=size=192x108:rate=16',
    '-frames:v','32','-an','-c:v','libx264','-threads','1','-g','16','-bf','2','-sc_threshold','0',short]);
  await p.locator('#a').setInputFiles(copy('short-a',0,short));
  for (const n of [0,1]) {
    await p.locator('#b').setInputFiles(copy('short-b'+n,n,short));
    await p.evaluate(() => { window.videoLoads = 0; });
    await click('compare');
    await done();
    const message = await text('sampling-note');
    console.log('Clean A', n ? 'different B' : 'identical B', await text('count'), message);
    assert.equal(Number(await text('count')),32);
    assert.equal(message.includes('Identical files'),!n);
    assert.equal(message.includes('Reused local A preview.'),!!n);
    assert.equal(await p.evaluate(() => window.videoLoads),1,'Decode A once, then only the changed B');
  }
  await click('clear');
  for (const file of [same, changed]) {
    await p.locator('#a').setInputFiles(a); // independent cold controls
    await p.locator('#b').setInputFiles(file);
    await p.locator('#span').fill('4');
    await p.evaluate(() => { window.videoLoads = 0; });
    await click('compare');
    await done();
    const count = Number(await text('count'));
    if (await note.isVisible()) console.log('Capture report', await note.innerText());
    assert.equal(count,120,await text('status'));
    assert.equal(await p.evaluate(() => window.videoLoads), 0, 'MOV uses the file decoder');
    assert.equal(await p.locator('#decoding video').count(), 0);
    assert(await note.isVisible());
    const message = await note.innerText();
    assert.match(message, /Local file decode.*Selected excerpts/i);
    assert.equal(message.includes('Identical files'), file === same, message);
    assert(!message.includes('Reused local A preview.'),message);
    for (const [key, time] of [['Home', / 0\.0\d\d s$/], ['End', / 3\.[89]\d\d s$/]]) {
      await p.locator('#timeline').press(key);
      for (const id of ['clock-a', 'clock-b']) assert.match(await text(id), time);
    }
    console.log(file === same ? 'Identical MOV files' : 'Different last byte',
      'file decode,', count, 'pairs.');
  }
  await click('clear');
  assert(await note.isHidden());
  const still = fixture('black.mov');
  execFileSync('ffmpeg',['-nostdin','-v','error','-n','-f','lavfi','-i','color=black:size=192x108:rate=16',
    '-frames:v','32','-an','-c:v','libx264','-threads','1',still]);
  await p.locator('#a').setInputFiles(copy('still-a',0,still));
  await p.locator('#b').setInputFiles(copy('still-b',0,still));
  await p.evaluate(() => { window.videoLoads = 0; });
  await click('compare');
  await done();
  assert.match(await note.innerText(), /Verified byte for byte/);
  assert.equal(Number(await text('count')),32,'Repeated frames in a verified copy retain their positions');
  assert.equal(await p.evaluate(() => window.videoLoads),1,'Verified static copies use one capture');
  console.log('Self-comparison · all 32 static frames paired');
  await click('clear');
  assert.deepEqual(requests, []);
});
