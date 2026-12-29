// Verify the visible console before Playwright can auto-scroll a clipped control.
const assert = require('node:assert/strict');
const run = require('./browser.cjs');

const laptops = [[1728,940],[1440,800],[1286,690],[1280,720],[1180,800]];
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
        // On narrow displays the monitor and report can extend below the fold.
        const page = {...viewport,bottom:document.documentElement.scrollHeight};
        const a = rect('.deck-a'), b = rect('.deck-b'), monitor = rect('.review');
        const controller = rect('.review .controller'), report = rect('#bay-report'), tabs = rect('.selector');
        for (const selector of ['.deck-a','.deck-b','.review','.selector','#bay-report']) inside(selector,page);
        inside('#screen',monitor);
        const automatic=document.querySelector('#auto-preview').checked;
        const manual=!automatic && document.querySelector('#repeat-compare').hidden;
        if (!!rect('#compare').width!==manual) errors.push('manual comparison control visibility');
        if (controller.width) {
          inside('.review .controller',monitor);
          if (controller.top < rect('#screen').bottom-1) errors.push('controls overlap the picture');
        }
        function checkRow(keys,area) {
          for (const key of keys) inside(key,area);
          const row = keys.map(rect);
          if (row.some((key,i)=>Math.abs(key.top-row[0].top)>1 || (i && row[i-1].right>key.left+1)))
            errors.push(keys.join(' ')+' should form one row');
        }
        const launch=rect('#watch').width>0;
        if (launch===!!rect('#play').width) errors.push('Expected one monitor Play button');
        if (!!controller.width!==(launch||manual)) errors.push('unexpected controller row');
        if (controller.width) checkRow([...(launch?['#watch']:[]),...(manual?['#compare']:[])],controller);
        checkRow(['#mode-a','#mode-wipe','#mode-b','#mode-delta'],monitor);
        checkRow(['#options-open','#enlarge','#monitor-full'],rect('#screen'));
        for (const side of ['a','b']) {
          const deck = rect('.deck-'+side);
          if (!!rect('#inspect-'+side).width===automatic) errors.push('unexpected inspection control on '+side);
          checkRow(['.deck-'+side+' .deck-encode','#play-'+side,...(automatic?[]:['#inspect-'+side])],deck);
          if (state === 'loaded') inside('#start-'+side,deck);
        }
        if (state === 'loaded') inside('#span',rect('#analysis-range'));
        if (state !== 'loaded') {
          inside('#timeline',monitor);
          if (rect('#timeline').top < rect('#screen').bottom-1 || rect('#timeline').bottom > rect('#play').top+1)
            errors.push('scrubber should sit between the picture and Play');
          checkRow(['#prev','#rewind','#play','#speed','#loop','#next','#clear'],monitor);
          if (document.querySelectorAll('.soundkeys button').length!==2) errors.push('expected two speaker keys');
          for (const key of ['#sound-a','#sound-b','#speaker-level']) inside(key,monitor);
        }
        if (phone) {
          if (a.right > b.left+1 || Math.abs(a.top-b.top) > 1) errors.push('decks not side by side');
          if (monitor.top < Math.max(a.bottom,b.bottom)-1) errors.push('monitor overlaps the tapes');
          if (rect('#screen').top >= innerHeight) errors.push('picture starts below the fold');
        } else {
          inside('#screen');
          if (controller.width) inside('.review .controller');
          inside('#clear');
          if (a.bottom > b.top+1 || Math.abs(a.left-b.left) > 1 || Math.max(a.right,b.right) > monitor.left+1 ||
              monitor.top >= a.bottom || monitor.bottom <= b.top)
            errors.push('A should stack above B to the left of the monitor');
          if (state === 'demo') {
            for (const value of ['#count','#coverage-a','#coverage-b','#quality','#gap-analyze','#trial-drawer summary'])
              inside(value,report);
            const gap=rect('#gap-analyze'), trial=rect('#trial-drawer summary');
            if (gap.right>trial.left || Math.abs(gap.top-trial.top)>1) errors.push('picture checks overlap or stack');
          }
        }
        if (report.top < tabs.bottom-1) errors.push('report overlaps tabs');
        if (innerWidth < 1180) {
          if (tabs.top < Math.max(a.bottom,b.bottom,monitor.bottom)-1) errors.push('tabs should follow the bench');
        } else {
          inside('.selector');
          for (const tab of document.querySelectorAll('.selector [role=tab]')) {
            inside('#'+tab.id,tabs);
            if (tab.scrollWidth > tab.clientWidth+1) errors.push(tab.id+' label clipped');
          }
          if (Math.min(tabs.left,report.left) < monitor.right-1 || report.top >= Math.min(innerHeight,monitor.bottom))
            errors.push('analysis should be visible to the right of the monitor');
          if (innerWidth >= 1560) inside('#bay-report');
        }
        return errors;
      },{phone,state});
      assert.deepEqual(issues,[],state+' at '+width+'×'+height+' — '+issues.join(', '));
      // Scrolling to secondary controls is fine on phones. They must still receive taps.
      if (phone && state === 'playing') {
        for (const id of ['clear','play-a','play-b','play','sound-a','sound-b','speaker-level']) await p.locator('#'+id).click({trial:true});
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
  // Hold the loaded state across resizes. Otherwise Stop can replace Compare clips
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
  console.log('PASS compact console on laptop and phone viewports with demo, local clips and playback.');
});
