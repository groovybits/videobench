// Local regression for phones that stop issuing video frame callbacks.
// Keep native blob playback, seeking, image capture and the WASM matcher real.
const assert = require('node:assert/strict');
const {execFileSync} = require('node:child_process');
const {readFileSync, appendFileSync, copyFileSync} = require('node:fs');
const run = require('./browser.cjs');

run(async ({p, click, text, done, fixture, requests}) => {
  await click('tab-report');
  await p.setViewportSize({width:390,height:844});
  // MP4 runs the HTML playback path. MOV comparisons use the local
  // file decoder regardless of whether the browser issues callbacks.
  const movie = fixture('portrait.mp4');
  const hevc = process.env.VIDEOBENCH_HEVC === '1';
  const codec = hevc ? ['-c:v','libx265','-tag:v','hvc1','-x265-params','pools=2:log-level=error']
                     : ['-c:v','libx264'];
  execFileSync('ffmpeg', ['-nostdin','-loglevel','error','-n','-f','lavfi',
    '-i','testsrc2=size=360x640:rate=30:duration=24',...codec,'-threads','2',
    '-preset','ultrafast','-pix_fmt','yuv420p','-movflags','+faststart',movie]);
  // Distinct files with the same picture timeline must take independent paths.
  const second = fixture('second.mp4');
  copyFileSync(movie, second);
  appendFileSync(second, Buffer.from([0,0,0,8,102,114,101,101]));
  await p.locator('#a').setInputFiles(movie);
  await p.locator('#b').setInputFiles(second);
  await p.locator('#span').fill('4');
  await p.evaluate(() => {
    const proto = HTMLVideoElement.prototype, playback = proto.play;
    const callbacks = proto.requestVideoFrameCallback;
    let firstDeck;
    window.loadedSizes = [];
    const blobURL = URL.createObjectURL.bind(URL), sizes = new Map();
    URL.createObjectURL = blob => {
      const url = blobURL(blob);
      sizes.set(url, blob.size);
      return url;
    };
    // Keep the audio analyzer enabled. Its URLs are played by audio
    // elements, independent of video decoder retries.
    const src = Object.getOwnPropertyDescriptor(HTMLMediaElement.prototype, 'src');
    Object.defineProperty(proto, 'src', {
      ...src,
      set(url) {
        window.loadedSizes.push(sizes.get(url));
        src.set.call(this, url);
      },
    });
    window.captureStats = {plays:0, firstLast:0, stalled:0};
    proto.play = function () {
      ++window.captureStats.plays;
      if (window.blockPlayback) return Promise.reject(new DOMException('Stopped', 'NotAllowedError'));
      return playback.call(this);
    };
    // Allow A to complete normally. On B, playback moves but no frames are reported.
    proto.requestVideoFrameCallback = function (cb) {
      firstDeck ??= this;
      if (this !== firstDeck) {
        window.captureStats.stalled++;
        return callbacks.call(this, () => {});
      }
      return callbacks.call(this, (now, meta) => {
        window.captureStats.firstLast = meta.mediaTime;
        cb(now, meta);
      });
    };
  });
  const checkCleanup = async () => {
    assert.equal(await p.locator('#decoding video').count(),0);
    assert(await p.locator('#compare').isEnabled());
  };
  const checkSampled = async () => {
    await done();
    const count = Number(await text('count'));
    assert(count >= 35 && count <= 40, count + ' pairs · ' + await text('status'));
    assert.match(await text('sampling-note'), /Seek preview.*approximate/i);
    assert.doesNotMatch(await text('sampling-note'), /Local file decode/);
    assert.match(await text('identity'), /Seek preview/);
    assert.match(await text('sampling-note'), /Selected excerpts/);
    await p.emulateMedia({media:'print'});
    assert(await p.locator('#sampling-note').isVisible());
    await p.emulateMedia({media:'screen'});
    const [file] = await Promise.all([p.waitForEvent('download'),click('download')]);
    const [head,...lines] = readFileSync(await file.path(),'utf8').trim().split(/\r?\n/);
    assert(head.endsWith('a_truncated,b_truncated,seek_preview,identical_files,a_partial,b_partial'));
    assert.equal(lines.length, count);
    for (const line of lines) {
      const row = line.split(',');
      assert.deepEqual(row.slice(-6), ['1','1','1','0','0','0']);
      assert(Math.abs(+row[2] - +row[3]) <= 50000);
      assert(+row[2] < 4000000 && +row[3] % 100000 === 0);
    }
    await checkCleanup();
    console.log(hevc ? 'HEVC' : 'H.264', count, 'matched samples. Separate seek and trim flags.');
  };
  await click('compare');
  await checkSampled();
  const stats = await p.evaluate(() => window.captureStats);
  const loads = await p.evaluate(() => window.loadedSizes);
  assert.equal(loads.length, 3);
  assert.deepEqual(loads, [loads[0],loads[0]+8,loads[0]+8], 'A must never be reopened when B stalls');
  assert.equal(stats.plays, 2);
  assert(stats.firstLast >= 4, 'A did not reach the excerpt boundary');
  assert.equal(stats.stalled, 1);
  console.log('A completed before B stalled.', stats);
  // A rejection before the first presentation must also allow a sparse preview.
  await p.evaluate(() => {window.blockPlayback = true;});
  await click('compare');
  await checkSampled();
  await click('compare');
  await p.waitForFunction(() => document.querySelector('#placeholder').textContent.includes('Sampling'));
  await click('stop');
  await done();
  assert.match(await text('status'), /cancelled/i);
  await checkCleanup();
  await click('clear');
  await require('./test-card.cjs')(p);
  await done();
  assert(await p.locator('#sampling-note').isHidden());
  assert.equal(await text('count'),'23');
  assert.deepEqual(requests,[]);
  console.log('Second-deck stall, blocked playback, cancellation and demo reset passed.');
});
