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
    assert(await q('auto-audio').isChecked());
    await click('options-open');
    await q('auto-vmaf').check();
    await click('options-close');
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
    // Both eight-second tracks pass through the real-time silent worklet.
    await q('report-sound').filter({hasText:'Audio measured · A + B'}).waitFor({state:'attached',timeout:35000});
    for (const side of [0,1]) {
        const values=await q('audio-panel').locator('.side-'+side+' .readings dd').allTextContents();
        const peak=parseFloat(values[0]), seconds=parseFloat(values.at(-1));
        assert(peak>-24 && peak<-20 && seconds>=7.88 && seconds<=8,values.join(' / '));
    }
    // The demo itself must declare its color space. No operator override.
    assert(!await q('vmaf-assume').isChecked());
    await page.waitForFunction(()=>document.querySelector('#vmaf-strip').dataset.state==='error' ||
        /scored|incomplete|skipped/.test(document.querySelector('#report-quality').textContent),null,{timeout:180000});
    assert.equal(await q('vmaf-assume').isChecked(),false);
    assert.match(await text('report-quality'),/VMAF · A 240\/240 · B 240\/240 scored/,await text('vmaf-state'));
    console.log('Caption flash ·',await text('report-quality'));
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
    await page.route('**/demo-damaged.js*',async route=>{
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
    console.log('PASS verified caption tests, +500 ms on CC1 and 708 S1, 240 compared, both tones measured, sequence gap and recovery.');
},'empty');
