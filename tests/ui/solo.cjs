// Exercise real seeking, playback and FFmpeg-generated local files. Simulate
// missing presentation callbacks to cover the 10 Hz fallback on both engines.
const assert = require('node:assert/strict');
const {execFileSync} = require('node:child_process');
const run = require('./browser.cjs');

run(async ({p, click, text, done, fixture, requests}) => {
  await p.setViewportSize({width:390, height:844});
  await click('clear');
  await click('tab-scopes');
  await p.evaluate(() => {
    Object.defineProperty(HTMLVideoElement.prototype, 'requestVideoFrameCallback',
      {configurable:true, value:undefined});
    window.soloRuns = 0;
    window.Worker = class extends Worker {
      constructor(url, options) {
        super(url, options);
        if (new URL(url, location.href).pathname.endsWith('/engine/worker.js')) window.soloRuns++;
      }
    };
    const NativeAudio = window.Audio;
    window.soloAudio = [];
    window.Audio = function (...args) {
      const track = new NativeAudio(...args);
      track.muted = true;
      window.soloAudio.push(track);
      return track;
    };
  });
  const el = id => p.locator('#'+id);
  const choose = (side,name) => el(side).setInputFiles(fixture(name));
  const cursor = () => el('timeline').inputValue();
  const pressed = async id => (await el(id).getAttribute('aria-pressed')) === 'true';
  const workers = () => p.evaluate(() => window.soloRuns);
  const silent = () => p.evaluate(() => window.soloAudio.every(a => a.paused && !a.hasAttribute('src')));
  async function checkSolo(side, count = '—') {
    assert.equal(await text('count'),count,await text('status'));
    assert.equal(await text('quality'),'—');
    assert(await el('image').isVisible() && await el('empty').isHidden());
    assert(await el('play').isEnabled() && await el('timeline').isEnabled());
    assert(await pressed('mode-'+side));
    for (const id of ['download','mode-wipe','mode-delta']) assert(await el(id).isDisabled(),id);
    assert(await el('wipe').isHidden());
    assert.equal(await p.locator('#instruments option[value="Difference"]:disabled').count(),3);
    assert.equal(await p.locator('#instruments select').first().inputValue(),'Deck data');
    assert(await p.locator('#instruments .text'+side).isVisible());
    assert(await p.locator('#instruments .text'+(side==='a'?'b':'a')).isHidden());
    assert.equal(await p.locator('#decoding video').count(),0);
  }
  async function inspect(both=false) {
    await click(both?'inspect-both':'inspect');
    await done();
    assert.equal(await workers(),0,'Inspect must bypass the alignment worker');
  }
  for (const side of ['a','b']) {
    const other = side==='a'?'b':'a';
    await choose(side,'sound-'+side+'.mp4');
    assert(await el('compare').isDisabled());
    await inspect();
    await checkSolo(side);
    assert(await el('mode-'+other).isDisabled() && await el('sound-'+other).isDisabled());
    await click('next');
    assert.equal(await cursor(),'2');
    await click('rewind');
    assert.equal(await cursor(),'1');
    await click('clear');
    assert(await el('play').isDisabled() && await el('inspect').isDisabled());
  }

  // Similar footage must remain independent when the operator requests inspection.
  await choose('a','sound-a.mp4');
  await choose('b','sound-b.mp4');
  await el('start-a').fill('0.3');
  await el('start-b').fill('0.6');
  await inspect(true);
  await checkSolo('a');
  await click('next');
  await click('next');
  await click('mode-b');
  await checkSolo('b');
  assert.equal(await cursor(),'1');
  await click('next');
  await click('mode-a');
  assert.equal(await cursor(),'3');
  await click('mode-b');
  assert.equal(await cursor(),'2');
  await click('rewind');
  await el('speed').selectOption('0.5');
  await click('loop');
  await click('play');
  await p.waitForFunction(() => Number(document.querySelector('#timeline').value)>1);
  assert.equal(await p.evaluate(() => window.soloAudio.length),0,'Sound must start muted');
  async function listen(side, start) {
    await click('sound-'+side);
    await p.waitForFunction(min => {
      const tracks = window.soloAudio;
      const last = tracks.at(-1);
      return last && !last.paused && last.readyState>=2 && last.currentTime>=min-.05 &&
        tracks.slice(0,-1).every(a => a.paused && !a.hasAttribute('src'));
    },start);
    assert(await pressed('mode-'+side) && await pressed('sound-'+side) && await pressed('play'));
  }
  await listen('b',.6);
  await listen('a',.3);
  assert(await p.evaluate(() => window.soloAudio.length>=2));
  await click('sound-off');
  assert(await silent());
  await click('play');
  await el('timeline').press('End');
  await click('prev');
  await click('play');
  await p.waitForFunction(() => {
    const bar = document.querySelector('#timeline');
    return Number(bar.value)<Number(bar.max)-2;
  });
  assert(await pressed('play'));
  await click('loop');
  await click('clear');
  assert(await silent() && await el('play').isDisabled());

  // Reproduce unrelated 24 s and 25 s portrait uploads. The matcher really
  // runs this time, but an empty map must leave both independent decks usable.
  for (const [side,pattern,seconds] of [['a','testsrc2',24],['b','testsrc',25]]) {
    const name = side+'-portrait.mp4';
    execFileSync('ffmpeg',['-nostdin','-v','error','-n','-f','lavfi','-i',
      pattern+'=size=180x320:rate=30:duration='+seconds,'-c:v','libx264','-threads','2',
      '-preset','ultrafast','-pix_fmt','yuv420p','-g','30','-movflags','+faststart',fixture(name)]);
    await choose(side,name);
  }
  await click('compare');
  await done();
  assert.equal(await workers(),1);
  await checkSolo('a','0');
  await click('mode-b');
  await checkSolo('b','0');
  await click('play');
  await p.waitForFunction(() => Number(document.querySelector('#timeline').value)>1);
  await click('clear');
  await require('./test-card.cjs')(p);
  await done();
  assert.equal(await text('count'),'23');
  assert(await el('mode-delta').isEnabled() && await el('wipe').isVisible());
  assert.equal(await p.locator('#instruments select').first().inputValue(),'Pair data');
  assert(await silent());
  assert.deepEqual(requests,[]);
  console.log('A alone, B alone, independent clocks, speaker switching, loop, unrelated portrait clips and paired reset passed.');
});
