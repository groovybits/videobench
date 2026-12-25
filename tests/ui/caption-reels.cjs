// Both samples must use their own native evidence and the original TS bytes.
// No report picker, separate media, download or external server is needed.
const assert=require('node:assert/strict');
require('./local-player.cjs')(async page=>{
    const q=id=>page.locator('#'+id);
    const click=id=>q(id).click();
    const text=id=>q(id).textContent();
    const downloaded=[];
    page.on('download',d=>downloaded.push(d.suggestedFilename()));
    page.on('filechooser',()=>downloaded.push('picker'));
    const modules=()=>page.evaluate(()=>performance.getEntriesByType('resource')
        .map(r=>new URL(r.name).pathname.split('/').pop()).filter(n=>/^demo-.*\.js$/.test(n)).sort());
    const shelf=async()=>{
        await click('show-signals');
        await page.locator('#signal-grid button[value=captions]').click();
        assert.equal(await q('demo-kind').inputValue(),'captions');
        assert(await q('demo-run').isVisible() && await q('demo-damaged').isVisible());
        assert(await q('feed-test').isHidden() && await q('demo-encodes').isHidden());
    };
    const verified=async n=>{
        await q('ts-cc-status').waitFor({timeout:15000});
        assert.match(await text('ts-status'),/Both recordings match/);
        assert.equal(await text('ts-counts'),n+' pairs · Unpaired A 0 / B 0');
        assert(await q('ts-captions').evaluate(panel=>panel.open && panel.scrollWidth<=panel.clientWidth+1));
        assert(await q('ts-view').evaluate(dialog=>dialog.scrollWidth<=dialog.clientWidth+1));
    };
    // Keep the optional, real-time audio scan out of the headless WebKit
    // picture test. Its audio context can stall during a rapid deck change.
    if (process.env.VIDEOBENCH_WEBKIT==='1') {
        await click('options-open');
        await q('auto-audio').uncheck();
        await click('options-close');
    }
    await shelf();
    assert.deepEqual(await modules(),[]);
    await click('demo-run');
    await verified(240);
    assert.deepEqual(await modules(),['demo-flash.js']);
    assert.equal(await q('ts-position').inputValue(),'45');
    for (const service of ['1','d1']) {
        await q('ts-cc-service').selectOption(service);
        assert.match(await text('ts-cc-status'),/Timing.*\+500 ms \(45000 ticks\)/);
        for (const k of ['a','b']) {
            assert.match(await text('ts-cc-'+k),/FIRST FLASH/);
            assert.match(await text('name-'+k),new RegExp('flash-'+k+'\\.ts'));
        }
    }
    if (process.env.VIDEOBENCH_WEBKIT!=='1') {
        assert.equal(await q('ts-cc-overlay').getAttribute('aria-pressed'),'true');
        for (const k of ['a','b']) await q('ts-cc-'+k).locator('canvas').waitFor();
    }
    await click('ts-close');
    await q('compare').click();
    await page.waitForFunction(()=>!document.querySelector('#show-tapes').disabled,null,{timeout:45000});
    assert.equal(await text('count'),'240',await text('status'));
    await click('tab-ts');
    await click('ts-inspect');
    assert.match(await text('ts-cc-status'),/\+500 ms/);
    await click('ts-close');
    await shelf();
    await click('demo-damaged');
    await verified(30);
    assert.deepEqual(await modules(),['demo-damaged.js','demo-flash.js']);
    assert.equal(await q('ts-cc-service').inputValue(),'d1');
    assert.equal(await q('ts-position').inputValue(),'6');
    assert.match(await text('ts-cc-status'),/B .*Sequence gap/);
    assert.equal(await text('ts-cc-b-text'),'');
    for (const id of [8,10,12]) {
        await click('ts-cc-next');
        assert.equal(await q('ts-position').inputValue(),String(id));
    }
    assert.equal(await text('ts-cc-b-text'),'SAFE');
    await click('ts-close');
    assert(await q('compare').isDisabled());
    await click('eject-a');
    assert(await q('ts-inspect').isHidden());
    assert.equal(await q('ts-captions').locator('canvas,svg').count(),0);
    // A failed digest check must never replace a working pair or report.
    // Reload to clear the browser's imported-module cache.
    await page.route('**/demo-damaged.js',async route=>{
        const response=await route.fetch();
        const body=(await response.text()).replace(/[0-9a-f]{64}/,'0'.repeat(64));
        await route.fulfill({response,body});
    });
    await page.reload();
    await shelf();
    await click('demo-run');
    await verified(240);
    await click('ts-close');
    await shelf();
    await click('demo-damaged');
    await q('broadcast-status').filter({hasText:'Could not verify'}).waitFor();
    await click('close-tapes');
    assert.match(await text('name-b'),/flash-b\.ts/);
    await click('ts-inspect');
    await verified(240);
    assert.deepEqual(downloaded,[]);
    console.log('PASS verified caption tests, +500 ms on CC1 and 708 S1, 240 compared, sequence gap and recovery.');
},'empty');
