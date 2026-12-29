// Cancel while copying the second variant. The first, unfinished batch must
// never replace the existing comparison. Retry without re-entering settings.
const assert=require('node:assert/strict');
const {quick}=require('./encoder-panels.cjs');
require('./local-player.cjs')(async(page,file)=>{
    const q=id=>page.locator('#'+id);
    await q('options-open').click();
    for(const id of ['auto-preview','auto-audio','auto-vmaf']) await q(id).uncheck();
    await q('options-close').click();
    for (const side of ['a','b']) await q(side).setInputFiles(file(side+'.mp4'));
    await q('compare').click();
    await q('results').waitFor({timeout:30000});
    await q('tab-ratings').click();
    const grade=q('ratings').locator('.ratings-scale button').nth(3);
    await grade.click();
    // The rating is stored asynchronously. Compare the settled receipt on both sides.
    await q('ratings').filter({hasText:/Saved on this device/}).waitFor();
    const before=async()=>page.evaluate(()=>['name-a','name-b','count','report-rates','ratings'].map(id=>
        document.getElementById(id).textContent));
    const original=await before();
    assert(Number(original[2])>0);
    await q('encoder-open').click();
    await quick(page);
    await q('second-bitrate').fill('750');
    // Watch the real encoder instead of sleeping across a short recording.
    await q('encoder-progress').evaluate(panel=>{
        const bar=panel.querySelector('progress'), stop=document.getElementById('encoder-stop');
        const observer=new MutationObserver(()=>{
            if (bar.value>50 && bar.value<99 && !stop.hidden && !stop.disabled) {
                observer.disconnect();
                stop.click();
            }
        });
        observer.observe(bar,{attributes:true,attributeFilter:['hidden','value']});
    });
    await q('encoder-preflight[data-state=ready]').waitFor();
    await q('encoder-run').click();
    await q('encoder-status').filter({hasText:/cancelled/i}).waitFor({timeout:30000});
    await q('encoder-stop').waitFor({state:'hidden',timeout:30000});
    assert.match(await q('encoder-status').textContent(),/cancelled/i);
    assert.deepEqual(await before(),original);
    assert.equal(await q('second-bitrate').inputValue(),'750');
    await q('encoder-preflight[data-state=ready]').waitFor();
    await q('encoder-run').click();
    await page.getByRole('button',{name:'Save both in TapeDeck…'}).waitFor({timeout:30000});
    assert.equal(await q('name-a').textContent(),original[0]);
    assert.notEqual(await q('name-b').textContent(),original[1]);
    assert.equal(await q('variant').locator('option').count(),2);
    console.log('PASS stopped second copy, preserved pair, report and rating, then retried both copies');
},'video');
