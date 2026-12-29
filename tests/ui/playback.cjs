// Exercise both native decoders with real, independently cued H.264/AAC clips.
const assert = require('node:assert/strict');
const {execFileSync} = require('node:child_process');
const run = require('./browser.cjs');

run(async ({p,click,text,done,fixture,requests}) => {
  const el = id => p.locator('#'+id);
  const load = (side,name) => el(side).setInputFiles(fixture(name));
  const videos = p.locator('#originals video');
  const state = () => videos.evaluateAll(vs => vs.map(v=>({
    time:v.currentTime, muted:v.muted, paused:v.paused, rate:v.playbackRate, mask:v.style.clipPath,
  })));
  const seek = pos => el('timeline').evaluate((s,pos) => {
    s.value = pos;
    s.dispatchEvent(new Event('input'));
  },pos);
  const watch = async () => {await click('watch');await done()};
  for(const [side, hz] of [['a',440],['b',880]]) {
    const file = 'source-'+side+'.mp4';
    execFileSync('ffmpeg',['-nostdin','-v','error','-n','-f','lavfi','-i',
      'testsrc2=size=160x96:rate=10:duration=126','-f','lavfi','-i',
      'sine=frequency='+hz+':duration=126','-c:v','libx264','-preset','ultrafast',
      '-threads','2','-g','20','-c:a','aac',fixture(file)]);
    await load(side,file);
    await el('start-'+side).fill(side==='a'?'1':'4');
  }
  await p.setViewportSize({width:320,height:840});
  assert(await p.evaluate(()=>document.body.scrollWidth <= innerWidth + 1));
  assert.equal((await text('watch')).trim(),'Play');
  assert.equal(await p.locator('body').getAttribute('data-playback-limit-seconds'),'0');
  await watch();
  assert.equal(await videos.count(),2,await text('status'));
  assert.equal(await el('timeline').getAttribute('max'),'125000');
  assert.equal(await text('count'),'');
  assert(await el('results').isHidden());
  assert(await el('mode-delta').isDisabled());
  assert(await el('wipe').isVisible());
  assert(await p.evaluate(()=>document.body.scrollWidth <= innerWidth + 1));
  assert.match(await text('position'), /02:05/);
  await p.waitForFunction(()=>[...document.querySelectorAll('#originals video')].every(v=>v.readyState>=2 && !v.paused));
  assert((await state()).every(v=>v.muted));
  await click('sound-a');
  assert.deepEqual((await state()).map(v=>v.muted),[false,true]);
  await click('sound-b');
  assert.deepEqual((await state()).map(v=>v.muted),[true,false]);
  await click('sound-b');
  await click('mode-b');
  assert(await el('wipe').isHidden());
  await click('mode-wipe');
  await el('split').evaluate(s=>{s.value=34;s.dispatchEvent(new Event('input'))});
  assert.match((await state())[0].mask,/66%/);
  assert.match((await state())[1].mask,/34%/);
  if (process.env.VIDEOBENCH_FULL_PLAYBACK === '1') {
    await click('rewind');
    await el('speed').selectOption('2');
    await click('sound-b');
    const then = Date.now();
    await click('play');
    // Count decoder jumps only during continuous playback. Ignore the
    // initial rewind, the user handoff and the explicit final frame cue.
    await p.waitForFunction(()=>Number(document.querySelector('#timeline').value)>1000);
    await videos.evaluateAll(vs=>vs.forEach((v,i)=>{
      v.midPlaySeeks=[];
      v.addEventListener('seeking',()=>{
        if (!v.muted && !v.paused && v.currentTime < v.duration-.1) v.midPlaySeeks.push([i,v.currentTime]);
      });
    }));
    await p.waitForFunction(()=>Number(document.querySelector('#timeline').value)>61000,null,{timeout:52000});
    await click('sound-a');
    assert.deepEqual((await state()).map(v=>v.muted),[false,true]);
    await p.waitForFunction(()=>document.querySelector('#timeline').value==='125000',null,{timeout:55000});
    assert.deepEqual(await videos.evaluateAll(vs=>vs.flatMap(v=>v.midPlaySeeks)),[]);
    const pair = await state();
    assert(Date.now()-then>=61000);
    assert(pair.every((v,i)=>v.paused && Math.abs(v.time-[126,126][i])<.1),JSON.stringify(pair));
    await click('sound-a');
    console.log('PASS full 125 seconds at 2× with a speaker handoff and zero mid-play seeks on either audible deck.');
  }
  await seek(72625);
  const pair = await state();
  for(const [i,v] of pair.entries()){
    assert(v.paused);
    assert(Math.abs(v.time-[73.625,76.625][i])<.01,JSON.stringify(pair));
  }
  await click('next');
  await click('prev');
  await el('speed').selectOption('2');
  assert((await state()).every(v=>v.rate===2));
  await click('play');
  await p.waitForFunction(()=>Number(document.querySelector('#timeline').value)>74200);
  await seek(124400);
  await click('play');
  await p.waitForFunction(()=>document.querySelector('#timeline').value==='125000');
  assert((await state()).every(v=>v.paused));
  await click('rewind');
  assert.equal(await el('timeline').inputValue(),'0');
  await seek(65000);
  await click('play');
  await p.waitForFunction(()=>document.querySelector('#timeline').valueAsNumber>65200);
  await click('play');
  assert.equal(await videos.count(),2);
  assert.equal(Number(await el('start-a').inputValue()),1);
  assert.equal(Number(await el('start-b').inputValue()),4);
  if(await el('start-b').isHidden())await click('deck-setup');
  await el('start-b').fill('140');
  await watch();
  assert.match(await text('status'),/B .*Start must be before/);
  assert.equal(await videos.count(),0);
  await load('b','sound-b.mp4');
  await watch();
  await seek(4000);
  assert.match(await text('clock-b'),/End/);
  assert.equal(await el('timeline').getAttribute('max'),'60000');
  await click('eject-b');
  assert.equal(await videos.count(),0);
  await click('play-a');await done();
  assert.equal(await videos.count(),1);
  assert(await el('mode-wipe').isDisabled());
  assert(await el('sound-b').isDisabled());
  assert.equal(await el('mode-a').getAttribute('aria-pressed'),'true');
  assert(await el('start-a').isHidden());
  await click('deck-setup');
  await el('start-a').fill('124');
  assert.equal(await videos.count(),0);
  await click('inspect');
  await done();
  assert.equal(await el('timeline').getAttribute('min'),'1');
  assert(await el('timeline').isEnabled(),await text('status'));
  await click('clear');
  await require('./test-card.cjs')(p);
  await done();
  assert.equal(await text('count'),'23');
  assert.deepEqual(requests,[]);
  console.log('PASS full-length native playback, starts, wipe, sound, end, resume, solo, cleanup and analysis.');
});
