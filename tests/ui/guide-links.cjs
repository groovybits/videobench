// Check entry points used by the operator guide and earlier signal reports.
const assert = require('node:assert/strict');
require('./local-player.cjs')(async page => {
    const base = page.url().split('#')[0];
    for (const [route, tab] of [['signals', 'test-tapes-toggle'], ['shelf', 'my-tapes-toggle']]) {
        // A fresh navigation matters. The shelf reads the fragment at startup.
        await page.goto('about:blank');
        await page.goto(base + '#' + route);
        await page.locator('#tape-window[open]').waitFor();
        assert.equal(await page.locator('#' + tab).getAttribute('aria-pressed'), 'true');
        assert.equal(page.url(), base + '#' + route);
    }
    await page.goto('about:blank');
    await page.goto(base + '#signals-panel', {waitUntil: 'commit'});
    await page.waitForURL(base + 'tools.html#signals-panel');
    await page.locator('#signals-panel').waitFor({state: 'attached'});
    console.log('Test Signals, TapeDeck and saved signal report links passed.');
}, 'empty');
