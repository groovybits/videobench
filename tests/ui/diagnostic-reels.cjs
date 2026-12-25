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
    // SIGNAL_QUALITY=1 exercises the complete local scoring and audio passes.
    // Use the actual report fields, which may finish in either order.
    const withQuality=process.env.SIGNAL_QUALITY==='1';
    if(withQuality){
        await el('options-open').click();
        await el('auto-audio').check();
        await el('auto-vmaf').check();
        await el('options-close').click();
    }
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
        if(withQuality){
            const sound=el('report-sound');
            const readySound='Audio measured · A + B';
            const wait={state:'attached',timeout:60000};
            try {
                await sound.filter({hasText:/Audio measured|Tap to measure|No audio readings/}).waitFor(wait);
                if((await sound.textContent()).includes('Tap to measure audio'))
                    await sound.locator('button').click();
                await sound.filter({hasText:readySound}).waitFor(wait);
                await el('quality-mean').filter({hasText:/[0-9]/}).waitFor(wait);
            } catch(error) {
                throw Error(key+' · '+await sound.textContent()+' · '+await el('vmaf-state').textContent(),{cause:error});
            }
            const scored=Number(await el('quality-count').textContent());
            const sourceCount=key==='express'?96:120;
            assert(scored>=minimum && scored<=sourceCount,key);
            assert.equal(await el('quality-coverage').textContent(),'A '+scored+'/'+sourceCount+' · B '+scored+'/120');
            for(const id of ['quality-mean','quality-alt','quality-legacy']){
                const reading=await el(id).textContent();
                assert(reading && Number.isFinite(Number(reading)),key+' '+id);
            }
            console.log('PASS',key,scored,'scored pictures and audio on A and B');
        }else if(key==='express'){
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
