// Check entry points used by the operator guide and older media reports.
const assert = require('node:assert/strict');
require('./local-player.cjs')(async page => {
    const base = page.url().split('#')[0];
    for (const [route, tab] of [['test-tapes', 'test-tapes-toggle'], ['signals', 'test-tapes-toggle'], ['shelf', 'my-tapes-toggle']]) {
        // A fresh navigation matters. The shelf reads the fragment at startup.
        await page.goto('about:blank');
        await page.goto(base + '#' + route);
        await page.locator('#tape-window[open]').waitFor();
        assert.equal(await page.locator('#' + tab).getAttribute('aria-pressed'), 'true');
        if (tab === 'test-tapes-toggle') {
            assert.equal(await page.locator('#shelf-heading').textContent(), 'Test Tapes');
            assert.equal(await page.locator('#reel-shelf').getAttribute('aria-label'), 'Test Tapes');
        }
        assert.equal(page.url(), base + '#' + route);
    }
    for (const link of ['#measurements-panel', '#signals-panel', 'tools.html#signals-panel']) {
        await page.goto('about:blank');
        await page.goto(base + link, {waitUntil: 'commit'});
        await page.waitForURL(base + 'tools.html#measurements-panel');
        await page.locator('#measurements-panel').waitFor({state: 'visible'});
        assert.equal(await page.locator('#measurements-panel h2').textContent(), 'Media analysis');
    }
    console.log('Test Tapes, TapeDeck and saved media report links passed.');
}, 'empty');
