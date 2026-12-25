// Both endpoints matter. Inspect generated content in check-diagnostic-reels.py
// and load the same lazy modules through the player in this test.
const assert = require('node:assert/strict');
const {selectReel} = require('./test-card.cjs');
require('./local-player.cjs')(async page=>{
    const el=id=>page.locator('#'+id);
    const ready=()=>page.waitForFunction(()=>!document.querySelector('#show-signals').disabled,null,{timeout:60000});
    await ready();
    for(const key of ['express','orbit','pulse','lanterns']){
        await selectReel(page,key);
        assert((await el('demo-overview').textContent()).includes(key==='express'?'24 → 30 fps':'30 fps'));
        assert.equal(await page.locator('#signal-grid button[aria-pressed=true]').getAttribute('value'),key);
        await el('demo-run').click();
        await ready();
        const status=await el('status').textContent();
        assert.equal(await el('name-a').textContent(),'VideoBench-'+key+'-master.mp4',status);
        assert.equal(await el('name-b').textContent(),'VideoBench-'+key+'.mp4',status);
        console.log(key,await el('count').textContent(),status.slice(0,110));
        const pairs=Number(await el('count').textContent());
        if(key==='lanterns' && pairs===0)assert.match(status,/No shared pictures verified/);
        else assert(Number.isInteger(pairs) && pairs>0 && pairs<=({express:96,orbit:108,pulse:120,lanterns:120})[key],status);
        if(key==='pulse')assert.equal(pairs,120);
        if(key==='express'){
            await el('options-open').click();
            await el('auto-vmaf').uncheck();
            await el('auto-audio').uncheck();
            await el('options-close').click();
        }
    }
    await selectReel(page,'pulse');
    await el('demo-encode').click();
    await el('encoder-view').waitFor();
    assert.match(await el('encoder-source').textContent(),/VideoBench-pulse-master.mp4/);
    console.log('PASS four generated pairs and master selection');
},'empty');
