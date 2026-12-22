const assert = require('node:assert/strict');
const run = require('./browser.cjs');

run(async ({p, click, text, done, media, requests, clips}) => {
  // Only inspect the two synthetic tones decoded in this test page.
  await p.evaluate(() => {
    const start=AudioBufferSourceNode.prototype.start;
    window.tones=[];
    AudioBufferSourceNode.prototype.start=function(when,offset,...rest){
      const samples=this.buffer.getChannelData(0);
      const cycles=samples.reduce((count,s,i)=>count+(s>0 && samples[i-1]<=0),0);
      window.tones.push([Math.round(cycles/this.buffer.duration),offset]);
      return start.call(this,when,offset,...rest);
    };
    const Original = window.Audio;
    window.testAudio = [];
    window.Audio = class extends Original {
      constructor(...args) {
        super(...args);
        window.testAudio.push(this);
        const context = new AudioContext();
        const analyzer = context.createAnalyser();
        analyzer.fftSize = 4096;
        analyzer.smoothingTimeConstant = 0;
        context.createMediaElementSource(this).connect(analyzer).connect(context.destination);
        this.frequency = () => {
          const data = new Float32Array(analyzer.frequencyBinCount);
          analyzer.getFloatFrequencyData(data);
          const max = Math.max(...data);
          return max > -58 ? data.indexOf(max) * context.sampleRate / analyzer.fftSize : 0;
        };
      }
    };
  });

  await click('sound-a');
  await click('play');
  await click('sound-b');
  await click('sound-off');
  await click('play');
  const tones=await p.evaluate(()=>window.tones);
  assert.deepEqual(tones.map(row=>row[0]),[400,600]);
  assert.equal(tones[0][1],1.25);
  assert(tones[1][1]>=1.125);
  await click('mode-delta');
  assert(await p.locator('#wipe').isHidden());
  await click('mode-wipe');
  await click('play');
  await p.waitForFunction(() => Number(document.querySelector('#timeline').value) > 11);
  await click('play');
  await click('rewind');
  assert.equal(await p.locator('#timeline').inputValue(), '1');
  await click('loop');
  await p.locator('#speed').selectOption('2');
  await p.locator('#timeline').press('End');
  await click('play');
  await p.waitForFunction(() => Number(document.querySelector('#timeline').value) > 2);
  await click('play');
  await click('loop');
  await click('tab-scopes');
  await p.locator('[aria-label="Instrument 3"]').selectOption('Difference');
  // Printing from Scopes must expose the report even when its tab is hidden.
  await p.emulateMedia({media:'print'});
  assert(await p.locator('#results').isVisible());
  assert(await p.locator('#bay-scopes').isHidden());
  assert.equal(await text('count'),'23');
  // Playwright's PDF writer is Chromium-only.
  if (p.context().browser().browserType().name() === 'chromium') {
    const pdf = await p.pdf({format:'Letter', printBackground:true});
    assert.equal(pdf.subarray(0,5).toString(),'%PDF-');
  }
  await p.emulateMedia({media:'screen'});
  assert(await p.locator('#bay-scopes').isVisible());
  await click('clear');

  async function load(side, url) {
    await p.locator('#url-' + side).fill(url);
    await click('load-' + side);
    await done();
  }
  await p.locator('#feed-a summary').click();
  await load('a', 'http://127.0.0.1/fake.mp4');
  assert.match(await text('status'), /public HTTPS/);
  assert.deepEqual(requests, []);
  await load('a', media + 'sound-a.mp4');
  await p.locator('#feed-b summary').click();
  await load('b', media + 'sound-b.mp4');
  assert.deepEqual(requests, clips.slice(0, 2));
  await click('compare');
  await done();
  assert.equal(await text('count'), '47', await text('status'));

  await p.locator('#speed').selectOption('0.5');
  await click('sound-a');
  await click('play');
  await p.waitForFunction(() => Math.abs(window.testAudio[0]?.frequency() - 530) < 25);
  await p.locator('#speaker-level').press('ArrowLeft');
  assert.equal(await p.evaluate(() => window.testAudio[0].volume), .64);
  await click('sound-b');
  await p.waitForFunction(() => Math.abs(window.testAudio[1]?.frequency() - 680) < 25);
  assert(await p.evaluate(() => window.testAudio[0].paused && !window.testAudio[1].paused));
  await p.waitForFunction(() => document.querySelector('#speaker-note').textContent.includes('timing jump'));
  const silent = () => p.evaluate(() => window.testAudio.every(a => a.paused && !a.hasAttribute('src')));
  await click('sound-off');
  assert(await silent());
  await click('sound-a');
  await p.waitForFunction(() => window.testAudio.length >= 3 && !window.testAudio.at(-1).paused);
  await click('eject-a');
  assert(await p.locator('#compare').isDisabled());
  assert.equal(await text('counter-a'), '--:--.---');
  assert(await silent());

  await p.locator('#feed-a summary').click();
  await load('a', media + 'sample.m3u8');
  await click('compare');
  await done();
  assert.equal(await text('count'), '47', await text('status'));
  assert.deepEqual(requests, clips);
  await click('clear');
  assert.equal(await text('count'), '');
  assert.equal(await p.locator('#url-a').inputValue(), '');
  console.log('Mocked MP4 and fMP4 HLS, playback, A/B tones, mute, eject, instruments and print passed.');
});
