// The ordinary demo loops its original sample. An installer may limit local files.
const assert = require('node:assert/strict');
const run = require('./browser.cjs');
run(async ({p,click,text,fixture,done})=>{
  const el = id => p.locator('#'+id);
  await p.setViewportSize({width:320,height:840});
  assert.equal(await el('demo-repeat').count(),0);
  await el('speed').selectOption('2');
  await click('loop');
  await click('play');
  await p.waitForFunction(()=>document.querySelector('#timeline').value==='23');
  await p.waitForFunction(()=>Number(document.querySelector('#timeline').value)<10);
  await click('play');
  assert.equal(await text('count'),'23');
  await click('loop');
  await el('a').setInputFiles(fixture('a.mp4'));
  await click('play-a');
  await done();
  assert.equal(await el('timeline').getAttribute('max'),'1000');
  await p.waitForFunction(()=>document.querySelector('#timeline').value==='1000');
  assert(await p.locator('#originals video').evaluate(v=>v.paused));
  assert.equal(await text('count'),'');
  console.log('PASS ordinary demo loop and optional 1 second local limit.');
},{playbackLimit:1});
