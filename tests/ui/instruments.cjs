const assert = require('node:assert/strict');
const run = require('./browser.cjs');

const sizes = [[1601,902], [1280,720], [390,755], [768,900]];

run(async ({p, click, text}) => {
  const controls = ['gsi','ts','vmaf'];
  const buttons = p.locator('.selector').getByRole('tab');
  const tabs = await buttons.evaluateAll(nodes =>
    nodes.map(n => n.id.slice('tab-'.length)));
  assert.deepEqual(tabs, ['report','ratings','gsi','scopes','streams','ts','picture','vmaf','cadence','audio','sync']);
  async function select(tab) {
    const button = buttons.nth(tabs.indexOf(tab));
    assert.equal(await button.getAttribute('aria-controls'),'bay-'+tab);
    await button.click();
    assert.equal(await button.getAttribute('aria-selected'),'true');
    const panel = p.getByRole('tabpanel').and(p.locator('#bay-'+tab));
    assert(await panel.isVisible(),tab);
    assert.equal(await panel.getAttribute('aria-labelledby'),'tab-'+tab);
    if (tab==='ratings') {
      assert(await panel.locator('.idle').isVisible(),'The test card has no local pair to rate');
      assert(await panel.locator('#ratings').isHidden());
    } else if (tab==='gsi' && await panel.locator('#gi-idle').isVisible()) {
      assert(await panel.locator('#gi-idle-models').isEnabled());
    } else if (tab==='gsi' && await panel.locator('#gi-model').inputValue()==='writing-tools') {
      assert(await panel.locator('#apple-select').isVisible());
      assert(await panel.locator('#apple-chat').isEnabled());
    } else if (tab==='gsi') {
      assert(await panel.locator('#gsi-question').isVisible());
      assert(await panel.locator('#gi-read').isEnabled());
    }
    if (controls.includes(tab))
      assert(await panel.getByRole('button',{disabled:false}).first().isVisible(),tab+' needs an available control');
  }
  const position = () => p.evaluate(() => ['timeline','position','clock-a','clock-b'].map(id => {
    const el = document.getElementById(id);
    return id === 'timeline' ? el.value : el.textContent;
  }));

  async function inspect(tab, state = '') {
    const label = [p.viewportSize().width,tab,state].join(' ');
    assert.equal(await p.locator('.bay:visible').count(), 1, label);
    const issues = await p.locator('#bay-'+tab).evaluate(async (bay,{expanded,controlPanel}) => {
      const settled = () => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)));
      await settled();
      const errors = [];
      const box = bay.getBoundingClientRect();
      if (document.documentElement.scrollWidth > innerWidth+1) errors.push('page overflow');
      if (bay.scrollWidth > bay.clientWidth+1 || bay.scrollHeight > bay.clientHeight+1 ||
          bay.scrollTop || bay.scrollLeft) errors.push('nested scrolling');
      if (!box.height || box.left < -1 || box.right > innerWidth+1) errors.push('bay off screen');
      // The default demo must fit on laptops even before any document scrolling.
      if (!expanded && innerWidth >= 1180 && box.bottom + scrollY > innerHeight+1)
        errors.push('demo below viewport by '+Math.ceil(box.bottom+scrollY-innerHeight)+' px');
      const targets = new Set();
      for (const selector of ['section','button,input,select,textarea,summary','canvas','p,figcaption,dd']) {
        let lowest;
        for (const node of bay.querySelectorAll(selector)) {
          // Chromium can report a box for the collapsed body of a details element.
          if (node.closest('details:not([open])') && !node.closest('summary')) continue;
          const r = node.getBoundingClientRect();
          if (!r.width || !r.height || getComputedStyle(node).visibility === 'hidden') continue;
          if (r.top < box.top-1 || r.bottom > box.bottom+1 || r.left < box.left-1 || r.right > box.right+1)
            errors.push((node.id || node.className || node.tagName)+' outside bay');
          if (!lowest || r.bottom >= lowest.getBoundingClientRect().bottom) lowest = node;
        }
        if (lowest) targets.add(lowest);
        else if (!controlPanel && (selector === 'section' || selector === 'canvas')) errors.push('missing '+selector);
      }

      // Make decorative wood hit-testable even if it normally passes clicks through.
      // Scroll only the document. The panel can be taller than the viewport.
      const sheet = document.styleSheets[0];
      const rule = sheet.insertRule('.bench::before,.bench::after{pointer-events:auto!important}',0);
      try {
        for (const node of targets) {
          const bottom = node.getBoundingClientRect().bottom;
          if (bottom > innerHeight-4 || bottom < 4) {
            window.scrollTo({top:scrollY+bottom-innerHeight/2,behavior:'instant'});
            await settled();
          }
          const r = node.getBoundingClientRect();
          const hit = document.elementFromPoint(r.left+r.width/2, r.bottom-Math.min(4,r.height/2));
          // A trace can have its own cursor, value overlay or caption.
          if (!bay.contains(hit))
            errors.push((node.id || node.tagName)+' covered by '+(hit?.className || hit?.tagName || 'nothing'));
        }
      } finally {
        sheet.deleteRule(rule);
      }
      return errors;
    },{expanded:Boolean(state),controlPanel:controls.includes(tab) || tab==='ratings'});
    assert.deepEqual(issues, [], label+' '+issues.join(', '));
  }

  for (const [width,height] of sizes) {
    await p.setViewportSize({width,height});
    for (const tab of tabs) {
      const paused = await position();
      await select(tab);
      await inspect(tab);
      assert.deepEqual(await position(), paused, 'Switching to '+tab+' changed the monitor');
      if (tab === 'picture') {
        const help = p.locator('#preview-panel summary').filter({hasText:'How to read these measurements'});
        await help.click();
        assert(await p.locator('#preview-panel details[open] p').last().isVisible());
        await inspect(tab,'help open');
        await help.click();
      }
      if (tab === 'cadence') {
        await p.locator('.cd-next').click();
        assert.match(await p.locator('.cd-index').innerText(), /Gap 1\/1/);
        assert.equal(await p.locator('.cd-neighbors canvas:visible').count(),3);
        await inspect(tab,'gap neighbors');
        await p.locator('.cd-before').click();
        assert.match(await text('position'), /Pair 9 /);
        await p.locator('.cd-next').click();
        await p.locator('.cd-after').click();
        assert.match(await text('position'), /Pair 10 /);
      }
    }
  }

  const paused = await position();
  await p.setViewportSize({width:sizes[0][0],height:sizes[0][1]});
  await inspect('sync','resized');
  assert.deepEqual(await position(), paused);
  await click('loop');
  await click('play');
  await p.waitForFunction(() => Number(document.querySelector('#timeline').value) > 11);
  await click('play');
  await click('loop');
  const advanced = await position();
  assert.notEqual(advanced[2],paused[2]);
  assert.notEqual(advanced[3],paused[3]);
  await click('tab-report');
  assert.deepEqual(await position(), advanced);
  await click('report-ask');
  assert(await p.locator('#bay-gsi #gi-review').isVisible());
  assert.deepEqual(await position(),advanced);
  await click('clear');
  assert.equal(await text('count'),'');
  for (const tab of controls) {
    await select(tab);
    await inspect(tab,'without analysis');
  }
  console.log('PASS all eleven instrument tabs, LLM AI 🧠, TS and VMAF without analysis, expanded help, gap neighbors, resizing and playback on four viewports.');
});
