// A late zoom on a long generated file. Force a counter gap without dropping
// actual frames, so the warning is independent of decoder and aligner quality.
const assert = require('node:assert/strict');
const {execFileSync} = require('node:child_process');
const run = require('./browser.cjs');

run(async ({p,click,text,done,fixture,requests}) => {
  const source = fixture('late.mp4');
  execFileSync('ffmpeg',['-nostdin','-v','error','-n','-f','lavfi','-i',
    'testsrc2=size=160x96:rate=10:duration=126','-c:v','libx264','-threads','2',
    '-g','10','-bf','0','-preset','ultrafast','-pix_fmt','yuv420p',source]);
  await click('clear');
  await p.locator('#a').setInputFiles(source);
  await p.locator('#start-a').fill('122');
  await p.locator('#span').fill('2');
  await p.evaluate(() => {
    const proto = HTMLVideoElement.prototype;
    const frame = proto.requestVideoFrameCallback;
    window.clockLog = [];
    let count = 0;
    window.counterGap = 3;
    proto.requestVideoFrameCallback = function(callback) {
      return frame.call(this,(now,meta) => {
        const presentedFrames = ++count + (meta.mediaTime >= 123 ? window.counterGap : 0);
        window.clockLog.push([meta.mediaTime,this.currentTime,meta.presentedFrames,presentedFrames]);
        callback(now,{...meta,presentedFrames});
      });
    };

  });
  await click('inspect');
  await done();
  await click('tab-report');
  const note = await text('sampling-note');
  if (!note) console.log('No report',await text('status'),JSON.stringify(await p.evaluate(()=>window.clockLog)));
  assert.match(note,/A 122\..*123\./);
  assert.match(note,/A · \d+ samples retained, 3 presentations missing from callbacks/);
  await click('tab-streams');
  assert.match(await text('streams-panel'), /Callback counter gaps\s*3/);
  assert.equal(await p.locator('#decoding video').count(),0);
  console.log('PASS independent, 126 s local file, zoom 122–124 s.', note);
  await p.evaluate(() => { window.counterGap = 0; });
  await click('inspect');
  await done();
  await click('tab-report');
  const replay = await text('sampling-note');
  if (!replay) console.log('No replay',await text('status'),JSON.stringify(await p.evaluate(()=>window.clockLog)));
  assert.match(replay,/A 122\..*123\./);
  assert.doesNotMatch(replay,/presentations missing from callbacks/);
  await click('tab-streams');
  assert.match(await text('streams-panel'),/Callback counter gaps\s*0/);
  assert.deepEqual(requests,[]);
  console.log('PASS no stale warning after a clean capture, no remote clip requests.');
});
