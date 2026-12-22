const assert = require('node:assert/strict');
const run = require('./browser.cjs');
run(async ({p, click, text, requests}) => {
  await click('tab-picture');
  const {examples} = await import('../../lab/videobench/example-reports.js');
  assert.equal(await p.locator('.pv-chart').count(), 6);
  const cursor = p.locator('.pv-scrub');
  await cursor.press('Home');
  assert.equal(await text('position'), 'Pair 1 / 23');
  await cursor.press('End');
  assert.equal(await text('position'), 'Pair 23 / 23');
  await click('prev');
  assert.equal(await cursor.inputValue(), '23');
  for (const [id,name,n] of [['quality','quality.json',10],['signals','signals.json',36]]) {
    const panel = p.locator('#'+id+'-panel');
    await click('tab-'+id);
    await panel.locator('input[type=file]').setInputFiles({name,mimeType:'application/json',buffer:Buffer.from(JSON.stringify(examples[name]))});
    const report = panel.locator('.q-report');
    await panel.getByText(/Report loaded locally/).waitFor();
    assert.equal(await report.locator('.q-graph canvas').count(), n);
    if (id === 'quality') {
      assert.equal(await report.locator('.q-readout b').filter({hasText:'CAMBI'}).count(),3);
      assert.equal(await report.locator('.q-readout b').filter({hasText:'VMAF'}).count(),3);
      await report.locator('.q-scrub').press('End');
      assert.match(await report.locator('.q-index').innerText(), /#46/);
      const jump = report.locator('.q-graph').filter({hasText:'CAMBI · added'}).locator('.q-stats button');
      const dest = (await jump.innerText()).split('#').at(-1);
      await jump.click();
      assert.equal(await report.locator('.q-scrub').inputValue(),dest);
    } else {
      const controls=report.locator('.q-b .q-activity');
      const whole=controls.getByRole('button',{name:'Whole',exact:true});
      await whole.click();
      assert.equal(await report.locator('.q-graph canvas').count(),35);
      await whole.click();
      await controls.getByRole('button',{name:'Detail',exact:true}).click();
      assert.match(await report.locator('.q-b').innerText(),/0–8 bits/);
      await report.locator('.q-b .q-scrub').press('End');
      assert.match(await report.locator('.q-b .q-index').innerText(), /#46/);
      assert.match(await report.locator('.q-a .q-index').innerText(), /#0 /);
    }
    await panel.locator('input[type=file]').setInputFiles({name,mimeType:'application/json',buffer:Buffer.from(JSON.stringify(examples[name]))});
    await panel.getByText(/Report loaded locally/).waitFor();
    assert.equal(await report.locator('.q-graph canvas').count(),n);
    assert.doesNotMatch(await report.innerText(),/Separate FFmpeg example/);
    assert.equal(await text('position'),'Pair 22 / 23');
  }
  for (const width of [320,390,768,1440]) {
    await p.setViewportSize({width,height:960});
    assert(await p.evaluate(() => document.body.scrollWidth <= innerWidth+1), 'Overflow at ' + width);
    assert(await p.evaluate(() => [...document.querySelectorAll('.bay:not([hidden]) .q-graph canvas')].every(c => c.clientWidth > 60)));
  }
  await click('clear');
  assert.equal(await p.locator('.q-graph,.pv-chart').count(),0);
  assert.deepEqual(requests,[]);
  console.log('Six preview, ten quality and 36 native plots. Scrub, local imports and reloads, reset and 320–1440 px layouts passed.');
});
