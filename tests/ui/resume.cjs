// Simulate a phone that needs a tap on the specific video element before
// it will play or finish a paused seek. Keep the real decoder and matcher.
const assert = require('node:assert/strict');
const {readFileSync} = require('node:fs');
const run = require('./browser.cjs');

run(async ({p, click, done, fixture, text, requests}) => {
  await p.setViewportSize({width:390,height:844});
  const a = fixture('sound-a.mp4'), b = fixture('sound-b.mp4');
  await p.locator('#a').setInputFiles(a);
  await p.locator('#b').setInputFiles(b);
  await p.evaluate(() => {
    const media = HTMLMediaElement.prototype;
    const video = HTMLVideoElement.prototype;
    const time = Object.getOwnPropertyDescriptor(media, 'currentTime');
    const play = media.play;
    const callback = video.requestVideoFrameCallback;
    window.testMode = 'B';
    window.attempts = 0;
    let released;
    video.play = function () {
      ++window.attempts;
      if (window.testMode === 'partial' || (window.testMode === 'B' && window.attempts === 1))
        return play.call(this);
      if (released !== this) return Promise.reject(new DOMException('Blocked','NotAllowedError'));
      return play.call(this);
    };
    document.addEventListener('click', e => {
      if (e.isTrusted && e.target.id === 'resume-deck')
        released = document.querySelector('#decoding video');
    }, true);
    Object.defineProperty(video, 'currentTime', {
      ...time,
      set(value) {
        if (released === this || window.testMode === 'partial') time.set.call(this, value);
      },
    });
    video.requestVideoFrameCallback = function (cb) {
      return callback.call(this, (now, meta) => {
        cb(now, meta);
        if (window.testMode === 'partial' && meta.mediaTime >= .8) this.pause();
      });
    };
  });
  const resume = p.locator('#resume-deck');
  const waitForTap = async side => {
    await resume.waitFor({state:'visible',timeout:18000});
    assert.equal(await resume.innerText(), 'Tap to play '+side);
    assert(await resume.evaluate(el => {
      const box = el.getBoundingClientRect(), screen = document.querySelector('#screen').getBoundingClientRect();
      return box.top >= screen.top && box.bottom <= screen.bottom && box.height >= 44;
    }));
  };
  const check = async () => {
    await done();
    assert(await resume.isHidden());
    assert.equal(await p.locator('#decoding video').count(),0);
    assert(await p.locator('#compare').isEnabled());
  };
  await click('compare');
  await waitForTap('B');
  await click('resume-deck');
  await check();
  assert.match(await text('sampling-note'), /Seek preview.*approximate/);
  assert.doesNotMatch(await text('sampling-note'), /Identical files/);
  assert(Number(await text('count')) >= 3, await text('status'));
  assert.equal(await p.evaluate(() => window.attempts), 3);
  console.log('B resumed with a user tap, A retained, edited clip pairs:', await text('count'));
  await p.evaluate(() => { window.testMode = 'A'; });
  await click('compare');
  await waitForTap('A');
  await click('stop');
  await check();
  assert.match(await text('status'), /cancelled/i);
  await p.evaluate(() => { window.testMode = 'partial'; });
  await p.locator('#b').setInputFiles(a);
  await click('compare');
  await check();
  assert.match(await text('sampling-note'), /Partial preview.*A and B/);
  await click('tab-report');
  const [file] = await Promise.all([p.waitForEvent('download'),click('download')]);
  const [header,...rows] = readFileSync(await file.path(),'utf8').trim().split(/\r?\n/);
  assert(header.endsWith('seek_preview,identical_files,a_partial,b_partial'));
  assert(rows.length >= 10 && rows.length <= 22);
  for (const row of rows) {
    const fields = row.split(',');
    assert.deepEqual(fields.slice(-8), ['1','1','0','0','0','1','1','1']);
    assert.equal(fields[2], fields[3]);
  }
  await click('clear');
  assert.deepEqual(requests, []);
  console.log('Cancelled the A prompt. Preserved and labeled', rows.length, 'partial pairs.');
});
