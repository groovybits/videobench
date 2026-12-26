// Exercise late opt-in, keeping the VMAF dialog open across picture matching,
// and undoing a queued pass. All scoring uses the player worker and generated video.
const assert=require('node:assert/strict');
require('./local-player.cjs')(async (page,file)=>{
    const q=id=>page.locator('#'+id);
    const load=side=>q(side).setInputFiles(file(side+'.mp4'));
    const phase=state=>page.locator('#vmaf-strip[data-state="'+state+'"]').waitFor({timeout:30000});
    const done=()=>page.waitForFunction(()=>!document.getElementById('results').hidden,null,{timeout:20000});
    let workers=0;
    page.on('worker',worker=>{if (worker.url().includes('quality-worker.js')) workers++;});
    await q('options-open').click();
    await q('auto-preview').uncheck();
    await q('auto-audio').uncheck();
    await q('options-close').click();
    await load('a'); await load('b');
    await q('compare').click();
    await done();
    // No audio scan is keeping the original analysis job open.
    await q('options-open').click();
    await q('auto-vmaf').check();
    await q('options-close').click();
    await q('vmaf-strip').waitFor();
    await phase('error');
    assert.match(await q('vmaf-status').textContent(),/Missing color tags/);
    assert.match(await q('vmaf-report-stage').textContent(),/Missing color tags/);
    assert.equal(workers,1);
    // Confirm for the current files. Toggling on again must retry once.
    await q('vmaf-details').click();
    await q('vmaf-assume').check();
    await q('vmaf-close').click();
    await q('options-open').click();
    await q('auto-vmaf').uncheck();
    await q('auto-vmaf').check();
    await q('options-close').click();
    await phase('success');
    assert.equal(workers,2);
    assert.match(await q('report-quality').textContent(),/47\/48.*47\/47/);
    await q('options-open').click();
    await q('auto-vmaf').uncheck();
    await q('auto-vmaf').check();
    await q('auto-preview').check();
    await q('options-close').click();
    assert.equal(workers,2,'already verified score is reused');

    // Use the queue transition itself to avoid racing a short preview.
    const onQueue=async open=>{
        await page.evaluate(open=>{
            const el=id=>document.getElementById(id);
            const observer=new MutationObserver(()=>{
                if (el('vmaf-strip').dataset.state!=='queued') return;
                observer.disconnect();
                if (open) { el('tab-vmaf').click(); el('vmaf-inspect').click(); }
                else {
                    el('options-open').click();
                    el('auto-vmaf').click();
                    el('options-close').click();
                }
                window.observed=open?el('vmaf-view').open && el('vmaf-run').disabled:!el('auto-vmaf').checked;
            });
            window.observed=null;
            observer.observe(el('vmaf-strip'),{attributes:true,attributeFilter:['data-state']});
        },open);
        await load('b');
        await page.waitForFunction(()=>window.observed!==null);
        assert(await page.evaluate(()=>window.observed));
    };
    await onQueue(true);
    await q('vmaf-view').waitFor();
    await done();
    await phase('error');
    assert.equal(workers,3,'an open VMAF window must not drop the scheduled pass');
    assert.match(await q('vmaf-state').textContent(),/Missing color tags/);
    await q('vmaf-close').click();
    await onQueue(false);
    await done();
    assert(await q('vmaf-strip').isHidden());
    assert(await q('vmaf-report-stage').isHidden());
    assert.equal(workers,3);
    // A settings visit during the on-load delay must not lose that timer.
    await q('options-open').click();
    await q('auto-vmaf').check();
    await q('options-close').click();
    await phase('error');
    await page.evaluate(()=>{
        document.getElementById('b').addEventListener('change',()=>{
            document.getElementById('tab-vmaf').click();
            document.getElementById('vmaf-inspect').click();
        },{once:true});
    });
    await load('b');
    await q('vmaf-view').waitFor();
    await page.waitForTimeout(700);
    await q('vmaf-close').click();
    await done();
    await phase('error');
    assert.equal(workers,5);
    console.log('PASS late opt-in, retry, deduplication, queued feedback, dialog overlap and opt-out.');
},'video');
