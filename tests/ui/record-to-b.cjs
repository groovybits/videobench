// SPDX-License-Identifier: LGPL-2.1-or-later
// A real Advanced recording should run one comparison and leave its meters accessible.
const assert=require('node:assert/strict');
const {statSync}=require('node:fs');
require('./local-player.cjs')(async(p,fixture)=>{
    const q=id=>p.locator('#'+id);
    const evidence=async(id,locator)=>{
        if (process.env.EVID) await locator.screenshot({path:process.env.EVID+'/'+id+'-'+p.viewportSize().width+'.png'});
    };
    await q('options-open').click();
    await q('auto-preview').uncheck();
    await q('options-close').click();
    for (const side of ['a','b']) await q(side).setInputFiles(fixture(side+'.mp4'));
    await q('options-open').click();
    await q('auto-preview').check();
    await q('options-close').click();
    await q('encoder-open').click();
    await q('delivery-mode').click();
    await q('out-bitrate').fill('1530');
    assert.equal(await q('out-size').inputValue(),'source');
    await q('out-gop').evaluate(el=>el.closest('details').open=true);
    await q('out-gop').fill('6');
    await q('out-gop').evaluate(el=>el.closest('details').open=false);
    const replace=q('delivery-to-b');
    assert.match(await replace.textContent(),/Replace B/);
    if(!await p.evaluate(()=>typeof VideoEncoder==='function')) return;
    await q('encoder-preflight[data-state=ready]').waitFor();
    assert(await replace.isEnabled(),await q('delivery-b-help').textContent());
    await p.evaluate(()=>{
        window.comparisons=0;
        document.addEventListener('benchmeasured',()=>window.comparisons++);
    });
    await replace.click();
    await q('record-return').waitFor({timeout:30000}).catch(async e=>{
        throw Error(await q('encoder-view').innerText()+' '+e.message);
    });
    assert(await replace.isHidden());
    assert(await q('encoder-run').isHidden());
    await q('record-handoff').filter({hasText:/Comparison ready/}).waitFor({timeout:30000}).catch(async e=>{
        throw Error(await q('record-handoff').textContent()+' '+e.message);
    });
    await evidence('done',q('encoder-view'));
    assert.match(await q('record-handoff').textContent(),/preview pairs · Unpaired A/);
    assert.equal(await q('play').getAttribute('aria-pressed'),'false');
    await q('record-return').click();
    assert.equal(await q('tab-report').getAttribute('aria-selected'),'true');
    assert(await q('watch').isVisible());
    assert(await q('compare').isHidden());
    await q('deck-more').locator('summary').click();
    assert(await q('repeat-compare').isVisible());
    await q('tab-report').click();
    const report=q('report-rates').locator('button');
    assert.match(await report.innerText(),/A .*B .*B vs A/);
    await report.click();
    const box=q('file-rates');
    await box.locator('.rate-table').waitFor();
    assert.equal(await box.locator('.rate-scale').count(),2);
    const bps=statSync(fixture('a.mp4')).size*8/2;
    const rate=bps>=1e6?(bps/1e6).toFixed(2)+' Mb/s':(bps/1000).toFixed(1)+' kb/s';
    assert.equal(await box.locator('[data-side=a] strong').innerText(),rate);
    assert.equal(await box.locator('.rate-layer[data-layer=video]').count(),2);
    assert.equal(await box.locator('tbody tr').count(),1);
    assert.match(await box.innerText(),/Video 1/);
    assert.equal(await p.evaluate(()=>window.comparisons),1);
    assert(await box.evaluate(el=>el.scrollWidth<=el.clientWidth+1));
    await evidence('file',box);
    console.log('PASS source size, GOP, automatic A/B, Report → Streams, total and video layer');
},'video');
