// A phone-sized viewport, generated portrait material, and a local mock HTTP host.
// This exercises browser playback and the real matcher, not an iOS device or HEVC.
const assert = require('node:assert/strict');
const {execFileSync} = require('node:child_process');
const {readFileSync} = require('node:fs');
const run = require('./browser.cjs');

run(async ({p, click, text, done, fixture, media, requests, clips}) => {
  await click('tab-report');
  const encode = (...args) => execFileSync('ffmpeg', ['-nostdin', '-loglevel', 'error', '-n', ...args]);
  const source = fixture('phone.mp4');
  encode('-f', 'lavfi', '-i', 'testsrc2=size=360x640:rate=30:duration=24',
    '-f', 'lavfi', '-i', 'sine=frequency=480:sample_rate=48000:duration=24',
    '-c:v', 'libx264', '-threads', '2', '-preset', 'veryfast', '-pix_fmt', 'yuv420p',
    '-bf', '0', '-c:a', 'aac', '-movflags', '+faststart', source);
  // Remux so the clocks should agree even when a browser drops a presentation.
  encode('-i', source, '-c', 'copy', '-movflags', '+faststart', fixture('phone.mov'));
  encode('-i', source, '-t', '2', '-c', 'copy', fixture('short.mp4'));
  // B falls below the file decoder's minimum dimensions. The player must
  // discard the already decoded A and retry both decks in HTML playback.
  encode('-i', source, '-t', '2', '-an', '-vf', 'scale=144:256', '-c:v', 'libvpx-vp9',
    '-threads', '2', '-deadline', 'realtime', '-metadata:s:v:0', 'BPS=1234567', fixture('small.webm'));
  const choose = (side, name) => p.locator('#' + side).setInputFiles(fixture(name));
  const note = p.locator('#sampling-note');
  async function checkExcerpt(flags, seconds) {
    const count = Number(await text('count'));
    assert.equal(count, 30 * seconds, count+' pairs. '+await text('status'));
    assert(await note.isVisible());
    assert.match(await note.innerText(), /Local file decode/);
    assert.doesNotMatch(await note.innerText(), /seek preview|used browser playback|missing from callbacks/i);
    assert.match(await note.innerText(), /first (?:4|four)|truncat|excerpt/i);
    await p.emulateMedia({media:'print'});
    assert(await note.isVisible(), 'Printed report lost the excerpt notice');
    await p.emulateMedia({media:'screen'});
    const [file] = await Promise.all([p.waitForEvent('download'), click('download')]);
    const [header, ...lines] = readFileSync(await file.path(), 'utf8').trim().split(/\r?\n/);
    const columns = header.split(',');
    const find = name => {
      const index = columns.indexOf(name);
      assert(index >= 0, 'Missing CSV field ' + name);
      return index;
    };
    const [ta, tb, ca, cb] = ['a_time_us','b_time_us','a_truncated','b_truncated'].map(find);
    assert.equal(lines.length, count);
    let last = -1;
    for (const line of lines) {
      const row = line.split(',');
      assert.deepEqual([row[ca], row[cb]], flags);
      assert.equal(row[ta], row[tb], 'Expected matching source times in remuxed copies');
      const time = Number(row[ta]);
      if (last === -1) assert(time >= 0 && time < 200000, 'Excerpt missed the start');
      assert(time > last && time < seconds * 1000000, 'Unexpected presentation time ' + time);
      last = time;
    }
    assert(last >= (seconds - .2) * 1000000, 'Excerpt ended early at ' + last);
    console.log('Portrait comparison', flags, count, 'matched samples through', last, 'µs.');
  }

  await p.setViewportSize({width: 390, height: 844});
  await click('clear');
  await choose('a', 'phone.mov');
  await choose('b', 'phone.mp4');
  await click('compare');
  await p.locator('#placeholder').filter({hasText:/Decoding file A/}).waitFor({timeout:15000});
  assert.equal(await p.locator('#decoding video').count(), 0);
  await click('stop');
  await done();
  assert.match(await text('status'), /cancelled/i);
  assert.equal(await p.locator('video').count(), 0);
  assert(await p.locator('#compare').isEnabled());
  await p.locator('#span').fill('4');
  await click('compare');
  await done();
  await checkExcerpt(['1','1'], 4);
  assert(await p.evaluate(() => document.body.scrollWidth <= innerWidth + 1));
  await click('play');
  await p.waitForFunction(() => Number(document.querySelector('#timeline').value) > 3);
  await click('play');
  await p.locator('#timeline').press('End');
  assert(await p.locator('#next').isDisabled());
  assert.match(await text('clock-a'), /(?:3\.\d{3}|4\.000) s/);
  assert.deepEqual(requests, []);

  // Replacing one deck clears that deck's truncation flag only.
  await choose('b', 'short.mp4');
  await click('compare');
  await done();
  await checkExcerpt(['1','0'], 2);
  assert.deepEqual(requests, []);

  // Check cancellation during actual HTML playback separately from the
  // direct file decoder. A failed partial decode cannot leak into the retry.
  await choose('b', 'small.webm');
  await click('compare');
  await p.waitForFunction(() => document.querySelector('#decoding video')?.currentTime > 0,
    null, {timeout:15000});
  await click('stop');
  await done();
  assert.match(await text('status'), /cancelled/i);
  assert.equal(await p.locator('video').count(), 0);
  assert(await p.locator('#compare').isEnabled());
  await click('compare');
  await done();
  assert.match(await note.innerText(), /B · .*Both decks used browser playback/);
  assert.doesNotMatch(await note.innerText(), /Local file decode/);
  assert(Number(await text('count')) >= 50, await text('status'));
  assert.deepEqual(requests, []);
  const rates = p.locator('#file-rates');
  await rates.locator('.rate-note').filter({hasText:'tagged track rates'}).waitFor({state:'attached'});
  assert.equal(await rates.locator('[data-side="a"] .rate-layer[data-layer="video"]').count(), 1);
  assert.equal(await rates.locator('[data-side="b"] .rate-layer').count(), 0);
  assert.equal(await rates.locator('tbody tr:first-child td:nth-child(3)').textContent(), '—');
  console.log('Small WebM on B restarted both decks in browser playback. Only MOV tracks were measured.');

  // A large local file need not be buffered by the page. Add a valid MP4
  // padding box so a small, deterministic UHD test crosses the URL byte cap.
  const uhd = fixture('uhd.mp4');
  encode('-f', 'lavfi', '-i', 'testsrc2=size=320x180:rate=8:duration=5',
    '-vf', 'scale=3840:2160:flags=neighbor', '-threads', '2', '-c:v', 'libx264',
    '-preset', 'ultrafast', '-crf', '30', '-pix_fmt', 'yuv420p', uhd);
  const {appendFileSync,statSync} = require('node:fs');
  const free = Buffer.alloc(21 * 1024 * 1024);
  free.writeUInt32BE(free.length, 0);
  free.write('free', 4);
  appendFileSync(uhd, free);
  assert(statSync(uhd).size > 20 * 1024 * 1024);
  await choose('a', 'uhd.mp4');
  await choose('b', 'uhd.mp4');
  await click('compare');
  await done();
  assert(Number(await text('count')) >= 24, await text('status'));
  assert.match(await note.innerText(), /Selected excerpts/);
  assert.deepEqual(requests, []);
  console.log('UHD local comparison above 20 MiB passed with',await text('count'),'pairs.');
  await choose('b', 'short.mp4');

  // Expose the same 24 s MP4 to the existing local route and exercise URL limits.
  clips.push('phone.mp4');
  await p.locator('#feed-a summary').click();
  await p.locator('#url-a').fill(media + 'phone.mp4');
  await click('load-a');
  await done();
  assert.deepEqual(requests, ['phone.mp4']);
  await click('compare');
  await done();
  assert.match(await text('status'), /(?:4|four)\s*(?:s|seconds)/i);
  assert.equal(await text('count'), '');
  assert.equal(await p.locator('video').count(), 0);
  await click('clear');
  await require('./test-card.cjs')(p);
  await done();
  assert.equal(await text('count'), '23');
  assert(await note.isHidden());
  console.log('24 s local MOV/MP4, cancellation, transport, mixed duration, CSV, print and remote limit passed.');
});
