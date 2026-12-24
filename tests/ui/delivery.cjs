// All requests use the fixture-only browser harness. No external HLS server.
const assert = require('node:assert/strict');
const {readFileSync} = require('node:fs');
const run = require('./browser.cjs');

run(async ({p, click, text, done, fixture, media, requests}) => {
  await click('clear');
  await p.locator('#b').setInputFiles(fixture('sound-b.mp4'));
  await p.locator('#feed-a summary').click();
  const load = async name => {
    await p.locator('#url-a').fill(media + name);
    await click('load-a');
    await done();
    assert.equal(await p.locator('#url-a').inputValue(), '');
  };
  const headers = {'access-control-allow-origin': '*'};
  const playlist = readFileSync(fixture('sample.m3u8'), 'utf8');
  assert.match(playlist, /sample0\.m4s/);
  const calls = [];
  const missing = 'missing.m4s';
  // There is a second valid entry. Substituting it silently would compare
  // the wrong excerpt. A new import must require an explicit action.
  const multi = playlist.replace('sample0.m4s', missing + '\n#EXTINF:2.0,\nsample0.m4s');
  const fixtures = new Map([
    ['gap.m3u8', multi.replace(missing, '#EXT-X-GAP\n' + missing)],
    ['gone.m3u8', multi],
    [missing, ''],
  ]);
  for (const [name, body] of fixtures) {
    await p.context().route(media + name, async route => {
      const req = route.request();
      assert.equal(req.method(), 'GET');
      assert(!req.postData() && !req.headers().cookie && !req.headers().referer);
      calls.push(name);
      await route.fulfill({
        status: name === missing ? 404 : 200, body, headers,
        contentType: name === missing ? 'video/mp4' : 'application/vnd.apple.mpegurl',
      });
    });
  }
  for (const [name, status] of [['gap.m3u8', /playlist/i], ['gone.m3u8', /clip|segment/i]]) {
    await load(name);
    assert.match(await text('status'), status);
    assert(await p.locator('#compare').isDisabled());
    assert(await p.locator('#play').isDisabled());
    assert.equal(await text('count'), '');
    assert.equal(await text('name-b'), 'sound-b.mp4');
    assert.equal(await p.locator('#decoding video').count(), 0);
  }
  assert.deepEqual(calls, ['gap.m3u8', 'gone.m3u8', missing]);
  assert.deepEqual(requests, ['init.mp4']);

  await load('sample.m3u8');
  assert.match(await text('status'), /Loaded one HLS segment/);
  assert.deepEqual(requests, ['init.mp4', 'sample.m3u8', 'init.mp4', 'sample0.m4s']);
  // All timings use one document clock. The first advance includes a
  // deliberate one-frame dwell. The playback reading follows the on-screen timeline.
  await p.evaluate(() => {
    const el = id => document.getElementById(id);
    const stats = window.deliveryStats = {heap: []};
    // Browser-reported JavaScript heap only. This can be coarsely rounded and
    // does not include decoder, GPU or total process memory.
    const memory = () => {
      const bytes = performance.memory?.usedJSHeapSize;
      if (bytes > 0) stats.heap.push(bytes);
    };
    el('compare').addEventListener('click', () => {
      stats.compare = performance.now();
      memory();
      const poll = setInterval(memory, 200);
      const monitor = new MutationObserver(() => {
        if (el('show-tapes').disabled || el('play').disabled) return;
        stats.ready = performance.now();
        memory();
        clearInterval(poll);
        monitor.disconnect();
      });
      monitor.observe(el('show-tapes'), {attributes:true, attributeFilter:['disabled']});
    }, {once:true, capture:true});
    el('play').addEventListener('click', () => {
      stats.play = performance.now();
      const first = () => {
        if (+el('timeline').value <= 1) return requestAnimationFrame(first);
        stats.advance = performance.now();
        memory();
      };
      requestAnimationFrame(first);
    }, {once:true, capture:true});
  });
  await click('compare');
  await done();
  assert.deepEqual(requests, ['init.mp4', 'sample.m3u8', 'init.mp4', 'sample0.m4s']);
  const pairs = Number(await text('count'));
  assert.equal(pairs, 47, await text('status'));
  await click('play');
  await p.waitForFunction(() => window.deliveryStats.advance > 0);
  await click('play');
  const {compare, ready, play, advance, heap} = await p.evaluate(() => window.deliveryStats);
  assert(compare < ready && ready <= play && play < advance);
  await click('tab-report');
  const [download] = await Promise.all([p.waitForEvent('download'), click('download')]);
  const lines = readFileSync(await download.path(), 'utf8').trim().split(/\r?\n/).slice(1);
  assert.equal(lines.length, pairs);
  // The B fixture omits A frame 15. Fragmented MP4 can have an edit-list
  // offset. Check relative picture times against the first captured pair.
  const [a0, b0] = lines[0].split(',').slice(2,4).map(Number);
  const frame = us => Math.round(us * 24 / 1e6);
  for (const [expected, line] of lines.entries()) {
    const [a, b] = line.split(',').slice(2,4).map(Number);
    const i = frame(a - a0), j = frame(b - b0);
    assert.equal(j, expected, 'Nonconsecutive B picture: ' + line);
    assert.equal(i, j < 15 ? j : j + 1, 'Unexpected HLS picture correspondence: ' + line);
  }
  await click('clear');
  assert.equal(await p.locator('#decoding video').count(), 0);
  console.log('Declared gap and missing fragment rejected. Explicit retry playback passed.', {
    pairs, compareToReadyMs:Math.round(ready-compare), playToAdvanceMs:Math.round(advance-play),
    heapSamples:heap.length, sampledPageHeapMaxMiB:heap.length ? +(Math.max(...heap)/2**20).toFixed(2) : null,
  });
});
