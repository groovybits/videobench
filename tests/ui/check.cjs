const assert = require('node:assert/strict');
const {readFileSync} = require('node:fs');
const run = require('./browser.cjs');
const checkVideosReleased = require('./videos-released.cjs');

run(async ({p, click, text, done, fixture, requests, openTools}) => {
  await click('tab-report');
  async function checkMap(sourceLength, missing, warning = ['0','0']) {
    const [download] = await Promise.all([p.waitForEvent('download'), click('download')]);
    const [header, ...lines] = readFileSync(await download.path(), 'utf8').trim().split(/\r?\n/);
    assert(header.endsWith(',a_capture_warning,b_capture_warning,a_truncated,b_truncated,seek_preview,identical_files,a_partial,b_partial'));
    for (const line of lines) assert.deepEqual(line.split(',').slice(-8), [...warning,'0','0','0','0','0','0']);
    const pairs = lines.map(line => line.split(',').slice(0, 2).map(Number));
    const expected = Array.from({length: sourceLength - 1}, (_, i) => {
      const b = i + 1;
      return [b < missing ? b : b + 1, b];
    });
    assert.deepEqual(pairs, expected);
  }

  for (const width of [1400, 960, 800, 390, 320]) {
    await p.setViewportSize({width, height: 1600});
    assert(await p.evaluate(() => document.body.scrollWidth <= innerWidth + 1), 'Overflow at ' + width);
  }
  await p.setViewportSize({width: 1280, height: 980});

  const split = p.locator('#split');
  const box = await split.boundingBox();
  const y = box.y + box.height / 2;
  await p.mouse.move(box.x + box.width / 2, y);
  await p.mouse.down();
  await p.mouse.move(box.x + box.width * .74, y, {steps: 8});
  await p.mouse.up();
  assert(Math.abs(Number(await split.inputValue()) - 74) < 2);
  await split.press('Home');
  await split.press('ArrowRight');
  assert.equal(await split.inputValue(), '1');
  await click('prev');
  assert.equal(await text('position'), 'Pair 9 / 23');
  await click('next');
  await click('jump');
  assert.match(await text('details'), /Adjacent gap A 10/);
  await p.locator('#gap-info summary').click();
  assert.equal(await text('gaps'), 'A 10');
  assert.match(await text('status'), /00:00:01:03/);
  assert.equal(await text('identity'), 'Test card');
  await checkMap(24, 10);
  await click('clear');

  async function compare(a, b, cancel = false) {
    for (const [id, file] of [['a', a], ['b', b]]) {
      await p.locator('#' + id).setInputFiles(typeof file === 'string' ? fixture(file) : file);
    }
    await click('compare');
    if (cancel) await click('stop');
    await done();
  }

  const {openSync, ftruncateSync, closeSync} = require('node:fs');
  const sparse = openSync(fixture('oversize.mp4'), 'wx');
  try { ftruncateSync(sparse, 256 * 1024 * 1024 + 1); } finally { closeSync(sparse); }
  await p.locator('#a').setInputFiles(fixture('oversize.mp4'));
  assert(await p.locator('#inspect').isEnabled());
  await click('inspect'); await done();
  assert.match(await text('status'), /local MP4/);
  assert(await p.locator('#compare').isDisabled());
  await compare('wide.mp4', 'b.mp4');
  assert.match(await text('status'), /4K UHD/);
  await compare('black.mp4', 'b.mp4');
  assert.equal(await text('count'), '0');
  assert(await p.locator('#download').isDisabled());
  // Simulate a missing callback on A. The browser should reread just that
  // file at quarter speed and return the entire known map without guessing.
  await p.evaluate(() => {
    const proto = HTMLVideoElement.prototype;
    const frame = proto.requestVideoFrameCallback;
    const play = proto.play;
    window.rates = [];
    proto.play = function (...args) {
      window.rates.push(this.playbackRate);
      return play.apply(this, args);
    };
    window.restorePlay = () => { proto.play = play; };
    proto.requestVideoFrameCallback = function (callback) {
      proto.requestVideoFrameCallback = frame;
      return frame.call(this, () => frame.call(this, callback));
    };
  });
  await compare('a.mp4', 'b.mp4');
  const rates = await p.evaluate(() => { window.restorePlay(); return window.rates; });
  assert.deepEqual(rates.slice(0, 3), [.5, .25, .5]);
  assert(rates.length <= 4);
  assert.equal(await text('count'), '47', await text('status'));
  await checkMap(48, 16);

  // Report an uncaptured presentation only on deck B, regardless of host load.
  await p.evaluate(() => {
    const proto = HTMLVideoElement.prototype, real = proto.getVideoPlaybackQuality;
    // A retry can query the first video twice. Identify B by its authored
    // 47/24 second duration, preserving any other real quality counters.
    proto.getVideoPlaybackQuality = function () {
      const actual = real.call(this);
      if (Math.abs(this.duration - 47/24) > .01) return actual;
      proto.getVideoPlaybackQuality = real;
      return {totalVideoFrames:actual.totalVideoFrames, droppedVideoFrames:1};
    };
  });
  await p.locator('#deck-more summary').click();
  await click('repeat-compare');
  await done();
  assert.match(await text('sampling-note'), /on B\./);
  assert.match(await text('sampling-note'), /B · 47 samples retained, 1 browser drop\./);
  await p.emulateMedia({media:'print'});
  assert(await p.locator('#sampling-note').isVisible());
  await p.emulateMedia({media:'screen'});
  await checkMap(48, 16, ['0','1']);

  // No missing callbacks. Inflate just A on both passes. Preserve all
  // matched pictures, both CSV flags, and the distinction from a browser drop.
  // Select A again so the new decoder counters are actually sampled. An
  // unchanged deck can legitimately reuse the last complete reference.
  await p.locator('#a').setInputFiles(fixture('a.mp4'));
  await p.evaluate(() => {
    const proto = HTMLVideoElement.prototype, real = proto.getVideoPlaybackQuality;
    window.restoreQuality = () => { proto.getVideoPlaybackQuality = real; };
    proto.getVideoPlaybackQuality = function () {
      if (Math.abs(this.duration - 2) > .01) return real.call(this);
      return {totalVideoFrames:49,droppedVideoFrames:0};
    };
  });
  await click('compare');
  await done();
  await p.evaluate(() => window.restoreQuality());
  const note = await text('sampling-note');
  assert.doesNotMatch(note,/Reused local A preview/);
  assert.match(note, /Possible skipped or uncaptured pictures on A\./);
  assert.match(note, /A · 48 samples retained, browser counted 49 frames\./);
  assert.doesNotMatch(note, /browser drop|missing from callbacks/);
  await checkMap(48,16,['1','0']);

  // Synthetic two-row parser fixture only. No native FFmpeg scores are asserted here.
  const frames = [
    {frameNum: 0, metrics: {vmaf: 85, cambi_full_reference: .05}},
    {frameNum: 1, metrics: {vmaf: 88, cambi_full_reference: .20}},
  ];
  const tools = await openTools('quality-panel');
  await tools.locator('#quality-panel input[type=file]').setInputFiles({
    name: 'stub.json', mimeType: 'application/json', buffer: Buffer.from(JSON.stringify({frames})),
  });
  const report = tools.locator('#quality-panel .q-report');
  await report.getByText(/2 pairs/).waitFor();
  assert.match(await report.innerText(), /86\.50/);
  assert.match(await report.innerText(), /0\.125/);
  assert.equal(await text('count'),'47','The imported report cannot replace the active match map');
  await tools.locator('#quality-panel').getByRole('button',{name:'Clear report'}).click();
  assert.equal(await report.innerText(),'');
  await tools.close();
  await p.bringToFront();
  await compare('portrait.webm', 'portrait.webm');
  assert.match(await text('sampling-note'), /^Identical files · Verified byte for byte\. Both decks share one preview\. Coverage counts captured samples only\. Full clip · A 0\.000 s – 0\.900 s · B 0\.000 s – 0\.900 s\.$/);
  assert.equal(await p.locator('.q-report').count(),0);
  assert.equal(await text('count'), '10');

  await compare('portrait.webm', 'a.mp4');
  assert.match(await text('status'), /aspect/);
  await compare('long.mp4', 'long.mp4');
  assert.match(await text('sampling-note'), /Full clip.*4\.9/);
  assert(+await text('count') > 0);
  await compare({
    name: '<img src=foo>.mp4', mimeType: 'video/mp4', buffer: Buffer.from('#EXTM3U\nhttps://example.invalid'),
  }, 'a.mp4');
  assert.match(await text('status'), /local MP4/);
  await compare('a.mp4', 'b.mp4', true);
  assert.match(await text('status'), /cancelled/);
  await click('clear');
  await checkVideosReleased(p);
  assert.equal(await text('count'), '');
  assert.equal(await text('name-a'), 'Add original');
  await require('./test-card.cjs')(p);
  await done();
  assert.equal(await text('count'), '23');
  assert.deepEqual(requests, []);
  console.log('Exact demo and H.264 maps, VP9, wipe, layout, stub JSON import, invalid inputs and reset passed.');
});
