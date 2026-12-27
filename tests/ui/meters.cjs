const assert = require('node:assert/strict');
const run = require('./browser.cjs');
run(async ({p, click, text, requests, openTools}) => {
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
  const tools = await openTools('quality-panel');
  for (const [id,name,n] of [['quality','quality.json',10],['measurements','signals.json',36]]) {
    const panel = tools.locator('#'+id+'-panel');
    await panel.scrollIntoViewIfNeeded();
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
    await tools.setViewportSize({width,height:960});
    assert(await tools.evaluate(() => document.body.scrollWidth <= innerWidth+1), 'Overflow at ' + width);
    const graphs = tools.locator('.q-graph canvas');
    assert.equal(await graphs.count(),46);
    assert(await graphs.evaluateAll(all => all.every(c => c.clientWidth > 60)));
  }
  for (const panel of ['quality-panel','measurements-panel']) {
    await tools.locator('#'+panel).getByRole('button',{name:'Clear report'}).click();
    assert.equal(await tools.locator('#'+panel+' .q-graph').count(),0);
  }
  await tools.close();
  await p.bringToFront();
  await click('clear');
  assert.equal(await p.locator('.q-graph,.pv-chart').count(),0);
  assert.deepEqual(requests,[]);
  console.log('Six preview, ten quality and 36 native plots. Scrub, local imports and reloads, reset and 320–1440 px layouts passed.');
});
