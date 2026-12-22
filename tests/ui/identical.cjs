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
  function copy(dir, lastByte) {
    mkdirSync(fixture(dir));
    const name = fixture(dir + '/phone.mov');
    copyFileSync(movie, name);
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
        if (String(value).startsWith('blob:')) window.videoLoads++;
        src.set.call(this, value);
      },
    });
  });
  const note = p.locator('#sampling-note');
  await p.locator('#a').setInputFiles(a);
  for (const [file, expected] of [[same, 1], [changed, 2]]) {
    await p.locator('#b').setInputFiles(file);
    await p.locator('#span').fill('4');
    await p.evaluate(() => { window.videoLoads = 0; });
    await click('compare');
    await done();
    const count = Number(await text('count'));
    if (await note.isVisible()) console.log('Capture report', await note.innerText());
    assert(count >= 100 && count <= 120, count + ' pairs · ' + await text('status'));
    assert.equal(await p.evaluate(() => window.videoLoads), expected);
    assert.equal(await p.locator('#decoding video').count(), 0);
    assert(await note.isVisible());
    const message = await note.innerText();
    assert.match(message, /Selected excerpts/i);
    assert.equal(message.includes('Identical files'), expected === 1, message);
    for (const [key, time] of [['Home', / 0\.0\d\d s$/], ['End', / 3\.[89]\d\d s$/]]) {
      await p.locator('#timeline').press(key);
      for (const id of ['clock-a', 'clock-b']) assert.match(await text(id), time);
    }
    console.log(expected === 1 ? 'Identical MOV files' : 'Different last byte', expected, 'video loads,', count, 'pairs.');
  }
  await click('clear');
  assert(await note.isHidden());
  assert.deepEqual(requests, []);
});
