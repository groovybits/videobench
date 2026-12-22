// Test-only adapter. Do not stage the reader, modify the player on disk or
// accept arbitrary media. The test supplies two generated files via Playwright.
const assert = require('node:assert/strict');
const {readFileSync} = require('node:fs');
const {join} = require('node:path');
const {createHash} = require('node:crypto');

module.exports = async function installFixtureReader(page, url, observe) {
  // Pin ffmpeg-phalign 64e9a205's experiment. Serve it in this test tab only.
  const reader = readFileSync(process.env.VIDEOBENCH_FIXTURE_CLOCK);
  assert.equal(createHash('sha256').update(reader).digest('hex'),
    '9fa2e10c3cfc2f6f771ce5f7327abbfdf3ca028cfcb16e7c293b15e99af8f052');
  let js = readFileSync(join(__dirname,'../../lab/videobench/bench.js'),'utf8');
  function once(before, after) {
    assert.equal(js.split(before).length,2,'Capture adapter needs review at '+before);
    js = js.replace(before,after);
  }
  if (observe) {
    const summary = 'result = {...summarize(sequences, pairs),reason,starts,metadata};';
    once(summary, summary+'\n('+observe.toString()+')(sequences);');
  }
  const capture = 'video.onloadedmetadata = () => {\n            try {\n                checkSize();';
  once(capture, capture.replace('= ()', '= async ()'));
  const playback = '                try {\n                    if (startUs) video.currentTime';
  once(playback, `                if (!remote && !segment && !seek && /^drift-[ab]\\.mp4$/.test(file.name)) {
                    const track = await readTrack(file, signal);
                    const {result} = await decodeWindow(file, track, startUs, limitUs, frame => {
                        check(signal);
                        expectProgress();
                        paint(ctx, frame, track.turn);
                        return {timeUs:frame.timestamp, interrupted:false, image:ctx.getImageData(0,0,width,height)};
                    }, signal);
                    if (finished) return;
                    check(signal);
                    checkSize(true);
                    if (result.length > capacity) throw Error('Fixture too large');
                    samples.push(...result);
                    console.info('clock-direct',side,samples.length);
                    finish();
                    return;
                }
` + playback);
  await page.route(url+'fixture-clock.js', route =>
    route.fulfill({contentType:'text/javascript',body:reader}));
  const trackModule=process.env.VIDEOBENCH_MP4BOX ? '/packet-index.mjs' : './fixture-clock.js';
  await page.route(url+'bench.js?*', route => route.fulfill({
    contentType:'text/javascript',
    body:"import {readTrack} from '"+trackModule+"';\nimport {decodeWindow,paint} from './fixture-clock.js';\n"+js,
  }));
};
