// Both endpoints matter. Inspect generated content in check-diagnostic-reels.py
// and load the same lazy modules through the player in this test.
const assert = require('node:assert/strict');
const {selectReel} = require('./test-card.cjs');
require('./local-player.cjs')(async page=>{
    // Observe the actual matcher output before the UI reduces it to counts.
    await page.evaluate(()=>{
        const OriginalWorker=window.Worker;
        window.Worker=class extends OriginalWorker {
            constructor(url,opts) {
                super(url,opts);
                if(String(url).includes('/engine/worker.js'))this.addEventListener('message',e=>{
                    if(Array.isArray(e.data))window.reelMatches.push(e.data);
                });
            }
        };
    });
    const el=id=>page.locator('#'+id);
    const ready=()=>page.waitForFunction(()=>!document.querySelector('#show-signals').disabled,null,{timeout:60000});
    await ready();
    for(const key of ['express','orbit','pulse','lanterns']){
        await selectReel(page,key);
        assert((await el('demo-overview').textContent()).includes(key==='express'?'24 → 30 fps':'30 fps'));
        assert.equal(await page.locator('#signal-grid button[aria-pressed=true]').getAttribute('value'),key);
        await page.evaluate(()=>window.reelMatches=[]);
        await el('demo-run').click();
        await ready();
        const status=await el('status').textContent();
        assert.equal(await el('name-a').textContent(),'VideoBench-'+key+'-master.mp4',status);
        assert.equal(await el('name-b').textContent(),'VideoBench-'+key+'.mp4',status);
        console.log(key,await el('count').textContent(),status.slice(0,110));
        const pairs=Number(await el('count').textContent());
        const minimum={express:72,orbit:107,pulse:120,lanterns:120}[key];
        assert(pairs>=minimum,status);
        const maps=await page.evaluate(()=>window.reelMatches);
        assert(maps.some(rows=>rows.length===pairs),status);
        for(const rows of maps){
            for(const {reference,candidate} of rows){
                const wanted=key==='express'?Math.floor((4*candidate+1)/5):
                    key==='orbit' && candidate>=60 && candidate<72?59:candidate;
                assert.equal(reference,wanted,key+' B '+candidate);
            }
        }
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
