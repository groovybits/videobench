const assert = require('node:assert/strict');
const {readFileSync}=require('node:fs');
require('./browser.cjs')(async({p,click,text,requests})=>{
  await click('tab-picture');
  const panel=p.locator('.pa'), charts=panel.locator('.pa-chart');
  assert.equal(await charts.count(),2);
  assert.match(await text('activity-summary'), /Deck A .*23\/23.*\nDeck B .*22\/22/);
  const cursor=p.locator('.pv-scrub');
  await cursor.press('Home');
  assert.equal(await panel.getByText('First sample').count(),2);
  await cursor.press('End');
  for (const selector of ['.pa-whole','.pa-peak','.pa-detail']) {
    const sw=panel.locator('button'+selector);
    const initial=await sw.getAttribute('aria-pressed');
    await sw.click();
    assert.notEqual(await sw.getAttribute('aria-pressed'),initial);
    if(selector==='.pa-detail')assert.match(await panel.locator('.pv-scale').first().innerText(),/8 bits/);
    else assert(!await panel.locator('span'+selector).first().isVisible());
    await sw.click();
  }
  await charts.first().click({position:{x:1,y:20}});
  assert.equal(await text('position'),'Pair 1 / 23');
  const [file]=await Promise.all([p.waitForEvent('download'),panel.locator('.pa-save').click()]);
  const lines=readFileSync(await file.path(),'utf8').trim().split(/\r?\n/);
  assert.equal(lines.length,48);
  assert.match(lines[0],/activity_bits,activity_pct,activity_peak_bits,activity_peak_pct/);
  assert.match(lines[0],/,mean_luma,rms_contrast,luma_change,mean_rgb_spread,near_white_pct,rgb_limit_pct$/);
  const before=await cursor.inputValue();
  const picture=p.locator('.pv-picture');
  await picture.click();
  assert.equal(await picture.getAttribute('aria-pressed'),'true');
  assert.equal(await p.locator('.pv-chart').count(),6);
  assert.match(await p.locator('.pv-grid').innerText(),/RMS contrast/);
  const readings=p.locator('.pv-grid .pv-values').first().locator('span');
  assert.match(await readings.first().innerText(),/^A \d/);
  assert.match(await readings.last().innerText(),/^B \d/);
  assert.equal(await cursor.inputValue(),before);
  for(const width of [320,390,1440]){
    await p.setViewportSize({width,height:960});
    assert(await p.evaluate(()=>document.body.scrollWidth<=innerWidth+1),'Overflow at '+width);
  }
  await cursor.press('End');
  const end=await cursor.inputValue();
  await p.locator('.pv-overview').click();
  assert.equal(await picture.getAttribute('aria-pressed'),'false');
  assert.equal(await cursor.inputValue(),end);
  assert.match(await p.locator('.pv-grid').innerText(),/RGB PSNR/);
  if(process.env.ACTIVITY_SCREENSHOT)await panel.screenshot({path:process.env.ACTIVITY_SCREENSHOT});
  await click('clear');
  assert.equal(await charts.count(),0);
  assert.deepEqual(requests,[]);
  console.log('Activity graphs and export passed the two-deck demo, detail and independent switches, 47 rows, scrubbing and clear.');
});
