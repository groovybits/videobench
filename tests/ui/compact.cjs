// Verify the visible console before Playwright can auto-scroll a clipped control.
const assert = require('node:assert/strict');
const run = require('./browser.cjs');

const laptops = [[1728,940],[1440,800],[1280,720]];
const phones = [[320,650],[390,755],[430,850]];

run(async ({p, click, done, fixture, text}) => {
  async function check(state) {
    for (const [width,height] of [...laptops,...phones]) {
      const phone = width < 600;
      await p.setViewportSize({width,height});
      const issues = await p.evaluate(async ({phone,state}) => {
        window.scrollTo(0,0);
        await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)));
        const errors = [];
        const rect = selector => document.querySelector(selector).getBoundingClientRect();
        const viewport = {top:0,left:0,bottom:innerHeight,right:innerWidth};
        function inside(selector, box = viewport) {
          const r = rect(selector);
          if (!r.width || !r.height || r.left < box.left-1 || r.top < box.top-1 ||
              r.right > box.right+1 || r.bottom > box.bottom+1) errors.push(selector+' hidden or clipped');
        }
        if (document.documentElement.scrollWidth > innerWidth+1) errors.push('page overflow');
        const rack = rect('.rack'), monitor = rect('.review'), report = rect('#bay-report');
        inside('.rack');
        inside('#screen');
        for (const key of ['#compare','#deck-more summary']) inside(key,rack);
        if (state === 'loaded') {
          for (const key of ['#start-a','#start-b','#span','#watch','#inspect-a','#inspect-b']) inside(key,rack);
        }
        if (state !== 'loaded') {
          for (const key of ['#play','#sound-a','#sound-b','#sound-off']) inside(key,monitor);
        }
        if (phone) {
          if (state === 'playing' && innerWidth >= 390) {
            for (const key of ['#play','#sound-a','#sound-b','#speaker-level']) inside(key);
          }
          const a = rect('.deck-a'), b = rect('.deck-b');
          if (a.right > b.left || Math.abs(a.top-b.top) > 1) errors.push('decks not side by side');
          if (monitor.top < rack.bottom || report.top < monitor.bottom) errors.push('overlapping sections');
        } else {
          inside('.review');
          inside('.selector');
          inside('#bay-report');
          if (rack.right > monitor.left || monitor.right > report.left) errors.push('columns overlap');
          if (state === 'demo') {
            for (const value of ['#count','#coverage-a','#coverage-b','#quality','#gap-analyze','#trial-drawer summary'])
              inside(value,report);
            const gap=rect('#gap-analyze'), trial=rect('#trial-drawer summary');
            if (gap.right>trial.left || Math.abs(gap.top-trial.top)>1) errors.push('picture checks overlap or stack');
          }
        }
        return errors;
      },{phone,state});
      assert.deepEqual(issues,[],state+' at '+width+'×'+height+' — '+issues.join(', '));
      // Scrolling to secondary controls is fine on phones. They must still receive taps.
      if (phone && state === 'playing') {
        for (const id of ['play','sound-a','sound-b','sound-off']) await p.locator('#'+id).click({trial:true});
      }
    }
  }

  await check('demo');
  // Longer evidence should flow below the fold, never into half a column.
  await p.setViewportSize({width:1280,height:720});
  const trial=p.locator('#trial-drawer summary');
  const fullWidth=async selector=>assert(await p.locator(selector).evaluate(el=>
    el.getBoundingClientRect().width>=document.querySelector('#results').getBoundingClientRect().width-1 &&
    el.scrollWidth<=el.clientWidth+1),selector+' should expand to the width of the report');
  await trial.click();
  await fullWidth('#trial-drawer');
  await trial.click();
  await click('gap-analyze');
  assert(await p.locator('#gap-result').isVisible());
  await fullWidth('#gi-gap');
  await click('clear');
  // Hold the loaded state across resizes. Otherwise Stop can replace Analyze
  // mid-measurement when the automatic preview starts on a slower browser.
  await click('options-open');
  await p.locator('#auto-preview').uncheck();
  await click('options-close');
  for (const side of ['a','b']) await p.locator('#'+side).setInputFiles(fixture('sound-'+side+'.mp4'));
  await check('loaded');
  await click('watch');
  await done();
  assert.equal(await p.locator('#originals video').count(),2,await text('status'));
  await check('playing');
  await click('deck-setup');
  for (const id of ['start-a','start-b','span','eject-a','eject-b']) {
    assert(await p.locator('#'+id).isVisible(),id+' should be editable');
  }
  await click('deck-setup');
  assert(await p.locator('#start-b').isHidden());
  await p.setViewportSize({width:1440,height:800});
  assert(await p.locator('#start-b').isVisible(),'Desktop always shows starts');
  assert(await p.locator('#deck-setup').isHidden());
  console.log('PASS compact console on three laptop and three phone viewports with demo, local clips and playback.');
});
