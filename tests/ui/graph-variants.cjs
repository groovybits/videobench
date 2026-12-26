// SPDX-License-Identifier: LGPL-2.1-or-later
// Synthetic completed files. B1 drops a frame, B2 is the uncut reference.
const assert=require('node:assert/strict');
require('./local-player.cjs')(async (page,file)=>{
    const q=id=>page.locator('#'+id);
    await page.goto(page.url()+'#avc-preview');
    await page.reload();
    await q('avc-control').check();
    await q('options-open').click();
    await q('auto-preview').uncheck();
    await q('auto-audio').uncheck();
    await q('auto-vmaf').check();
    await q('options-close').click();
    await q('a').setInputFiles(file('a.mp4'));
    await q('b').setInputFiles([file('b.mp4'),file('a.mp4')]);
    for (const slot of [0,1]) {
        await q('variant').selectOption(String(slot));
        await q('tab-vmaf').click();
        await q('vmaf-inspect').click();
        if (await page.locator('#vmaf-options:not([open]) summary').count()) await page.locator('#vmaf-options summary').click();
        await q('vmaf-assume').check();
        await q('vmaf-close').click();
        await q('tab-report').click();
        await q('compare').click();
        await page.locator('#vmaf-strip:is([data-state=success],[data-state=error])').waitFor({timeout:50000});
        assert.equal(await q('vmaf-strip').getAttribute('data-state'),'success',await q('vmaf-state').textContent());
        await q('results').waitFor({timeout:30000});
        assert.equal(await q('count').textContent(),String(47+slot));
    }
    await q('tab-vmaf').click();
    await q('graphs-open').click();
    for (const name of ['VMAF NEG','Hash distance','Preview RGB error']) {
        await q('graphs-metric').selectOption('A · '+name);
        await q('graphs-second').selectOption('B1 · '+name+' vs A');
        const plots=q('graphs-plots').locator('.gx-plot');
        const side=async n=>plots.nth(n).locator('output').textContent();
        assert.match(await q('graphs-help').textContent(),/47 common A readings/);
        await q('graphs-position').fill('15');
        assert.match(await side(0),/0.625000 s/);
        assert.match(await side(1),/No reading/);
        assert.equal(await q('graphs-picture').textContent(),'Pair 16 / 48 · B2');
        await plots.nth(1).locator('canvas').press('ArrowRight');
        assert.match(await side(1),/0.666667 s/);
        assert.equal(await q('graphs-picture').textContent(),'Pair 17 / 48 · B2');
        if (process.env.VARIANT_SHOT && name==='VMAF NEG') await page.screenshot({path:process.env.VARIANT_SHOT});
    }
    await q('graphs-close').click();
    assert.equal(await q('variant').inputValue(),'1');
    console.log('PASS real variant curves share A, preserve a missing score and leave the active deck unchanged.');
},'video');
