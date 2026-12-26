// Exercise the normal picker and analyzer controls, without revisiting a tab.
// Two local encodes share a name, but only the first has an approved SDR assumption.
const assert=require('node:assert/strict');
const {execFileSync}=require('node:child_process');
const {readFileSync}=require('node:fs');
require('./local-player.cjs')(async (page,file)=>{
    const q=id=>page.locator('#'+id);
    const clip=crf=>{
        const path=file(crf+'.mp4');
        execFileSync('ffmpeg',['-nostdin','-v','error','-n','-f','lavfi','-i','testsrc2=s=320x180:r=24:d=0.5',
            '-an','-c:v','libx264','-crf',String(crf),'-threads','1',path]);
        return {name:'test.mp4',mimeType:'video/mp4',buffer:readFileSync(path)};
    };
    const master=clip(12), first=clip(21), second=clip(26);
    const select=n=>q('variant').selectOption(String(n));
    const text=id=>q(id).textContent();
    let starts=0;
    page.on('worker',worker=>{if (worker.url().includes('quality-worker.js')) starts++;});
    const score=async()=>{
        await page.locator('#vmaf-strip:is([data-state=success],[data-state=error])').waitFor({timeout:30000});
        assert.equal(await q('vmaf-strip').getAttribute('data-state'),'success',await text('vmaf-state'));
    };
    await q('options-open').click();
    for (const setting of ['preview','audio','ai','mux']) assert(await q('auto-'+setting).isChecked(),setting);
    assert(!await q('auto-vmaf').isChecked());
    await q('auto-preview').uncheck();
    await q('auto-audio').uncheck();
    await q('options-close').click();
    await q('a').setInputFiles(master);
    await q('b').setInputFiles([first,second]);
    await q('tab-vmaf').click();
    await q('vmaf-inspect').click();
    await page.locator('#vmaf-options summary').click();
    await q('vmaf-assume').check();
    await q('vmaf-close').click();
    await q('tab-report').click();
    await q('compare').click();
    await q('results').waitFor({timeout:20000});
    await q('offer-add').click();
    await score();
    const mean=await text('quality-mean');
    assert.match(mean,/^\d+\.\d{2}$/);
    await q('review-timeline').evaluate(el=>{
        const bar=el.hidden?document.getElementById('timeline'):el;
        bar.value='6';bar.dispatchEvent(new Event('input'));
    });
    await select(1);
    assert.equal(await text('quality-mean'),'');
    assert(!await q('vmaf-assume').isChecked());
    await q('compare').click();
    await q('results').waitFor({timeout:20000});
    await select(0);
    await q('results').waitFor();
    assert.equal(await text('quality-mean'),mean,'score must return on the picker event');
    assert.match(await text('report-quality'),/12\/12/);
    assert(await q('vmaf-assume').isChecked());
    assert(await q('vmaf-strip').isVisible());
    await q('tab-vmaf').click();
    const plot=q('vmaf-overview').locator('canvas');
    assert.equal(await plot.getAttribute('aria-valuenow'),'5');
    await select(1);
    assert.equal(await plot.count(),0);
    assert.equal(await text('quality-mean'),'');
    assert(!await q('vmaf-assume').isChecked());
    await select(0);
    assert.equal(await plot.getAttribute('aria-valuenow'),'5');
    assert.equal(starts,1);
    await q('b').setInputFiles(first);
    assert.equal(await text('quality-mean'),'');
    assert(!await q('vmaf-assume').isChecked());
    console.log('PASS active report, score and plot restored on selection, isolated assumption and replacement.');
},'empty');
