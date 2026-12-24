// Exercise the tape shortcuts against the same monitor transport and reports.
const assert = require('node:assert/strict');
const run = require('./browser.cjs');

run(async ({p,click,done,fixture,text,requests}) => {
  const el = id => p.locator('#'+id);
  const pressed = async id => (await el(id).getAttribute('aria-pressed')) === 'true';
  const videos = p.locator('#originals video');
  const audio = () => videos.evaluateAll(vs=>vs.map(v=>!v.muted));
  const start = async id => { await click(id); await done(); };
  async function active(id) {
    assert.equal(await pressed('play'), !!id, await text('status'));
    for (const [key,label] of [['play-a','A'],['play-b','B'],['watch','both']]) {
      assert.equal(await pressed(key), key === id);
      assert.equal(await el(key).textContent(), (key===id ? 'Pause ' : 'Play ')+label);
    }
  }

  await click('clear');
  assert(await el('play-a').isDisabled() && await el('play-b').isDisabled());
  await el('a').setInputFiles(fixture('sound-a.mp4'));
  assert(await el('play-a').isEnabled() && await el('play-b').isDisabled());
  assert(await el('watch').isHidden());
  await el('b').setInputFiles(fixture('sound-b.mp4'));
  await p.setViewportSize({width:390,height:844});
  await start('play-a');
  await active('play-a');
  assert.equal(await videos.count(),1);
  assert(await pressed('mode-a') && await el('mode-b').isDisabled());
  assert(await el('sound-b').isDisabled() && await el('mode-wipe').isDisabled());
  await click('sound-a');
  assert.deepEqual(await audio(),[true]);
  await click('play-a');
  await active(null);
  assert(await videos.evaluate(v=>v.paused));
  const src=await videos.evaluate(v=>v.src);
  await click('play-a');
  await active('play-a');
  assert.equal(await videos.evaluate(v=>v.src),src);
  await start('play-b');
  await active('play-b');
  assert.equal(await videos.count(),1);
  assert(await pressed('mode-b') && await el('mode-a').isDisabled());
  assert(await pressed('sound-b') && await el('sound-a').isDisabled());
  assert.notEqual(await videos.evaluate(v=>v.src),src);
  await start('watch');
  await active('watch');
  assert.equal(await videos.count(),2);
  assert(await pressed('mode-wipe'));
  assert.deepEqual(await audio(),[false,true]);
  await click('watch');
  await active(null);
  await click('watch');
  await active('watch');
  await click('rewind');
  await active(null);
  await click('sound-off');
  await start('play-a');
  assert.deepEqual(await audio(),[false]);
  await click('play');
  await active(null);
  await start('compare');
  const count=await text('count');
  assert(Number(count)>1,await text('status'));
  for (const key of ['play-a','play-b','watch']) {
    await click(key);
    await active(key);
    assert.equal(await text('count'), count);
    assert.equal(await videos.count(),0);
    assert(await el('download').isEnabled());
  }
  await click('play');
  await active(null);
  await click('mode-a');
  await click('sound-b');
  await click('play-a');
  await active('play-a');
  assert(await pressed('sound-a') && !await pressed('sound-b'));
  await click('play-a');
  await active(null);
  await start('inspect');
  await click('play-b');
  await active('play-b');
  assert(await pressed('mode-b'));
  await click('play-a');
  await active('play-a');
  assert(await pressed('mode-a'));
  await click('eject-a');
  await active(null);
  assert(await el('play-a').isDisabled() && await el('play-b').isEnabled());
  await start('play-b');
  await active('play-b');
  assert(await el('sound-a').isDisabled());
  await click('clear');
  assert.equal(await videos.count(),0);
  assert.deepEqual(requests,[]);
  console.log('PASS A, B and both, pause, resume, sound isolation, reports, independent previews and cleanup');
});
