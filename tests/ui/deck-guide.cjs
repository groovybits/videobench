// The receipt mirrors the deck controls, including after ejecting a clip.
const assert = require('node:assert/strict');
require('./local-player.cjs')(async(page, fixture) => {
    const q=id=>page.locator('#'+id);
    const check=async (a,b,action)=>{
        assert.equal(await q('ready-a').innerText(),a);
        assert.equal(await q('ready-b').innerText(),b);
        assert.equal(await q('report-action').innerText(),action);
        assert(await q('report-action').isVisible());
        assert(await page.evaluate(()=>document.documentElement.scrollWidth<=window.innerWidth+1));
    };
    await q('report-action').waitFor();
    for(const [width,height] of [[375,812],[1280,800],[1440,900]]) {
        await page.setViewportSize({width,height});
        await check('Add reference','Add encode','Run demo');
        await q('a').setInputFiles(fixture('sound-a.mp4'));
        await check('File loaded','Add encode','Inspect deck A');
        await q('b').setInputFiles(fixture('sound-b.mp4'));
        await check('File loaded','File loaded','Compare clips');
        await q('eject-a').click();
        await check('Add reference','File loaded','Inspect deck B');
        await q('clear').click();
    }
    await q('a').setInputFiles(fixture('sound-a.mp4'));
    await q('b').setInputFiles(fixture('sound-b.mp4'));
    await q('report-action').click();
    await q('results').waitFor({timeout:30000});
    assert.equal(await q('count').textContent(),'47',await q('status').innerText());
    assert(!await q('report-action').isVisible());
    console.log('Deck prompts, mobile and laptop layout, eject and compare passed.');
});
