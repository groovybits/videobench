// Exercise the actual scorer with two generated clips and a shorter preview.
const assert=require('node:assert/strict');
const {readFileSync}=require('node:fs');
require('./local-player.cjs')(async(page,file)=>{
    const q=id=>page.locator('#'+id);
    const text=id=>q(id).textContent();
    let passes=0;
    page.on('worker',worker=>{if(worker.url().includes('quality-worker.js')) passes++;});
    await q('options-open').click();
    for(const id of ['auto-preview','auto-audio','auto-vmaf']) await q(id).uncheck();
    await q('options-close').click();
    for(const side of ['a','b']) await q(side).setInputFiles(file(side+'.mp4'));
    await q('span').evaluate(el=>{el.value='1';el.dispatchEvent(new Event('input'));});
    await q('compare').click();
    await q('tab-report').click();
    await q('results').waitFor({timeout:30000});
    assert(await q('file-quality').isHidden());
    const preview=await text('quality');
    await q('vmaf-open').click();
    await q('vmaf-options').locator('summary').click();
    await q('vmaf-assume').check();
    await q('vmaf-run').click();
    await page.locator('#vmaf-feedback:is([data-state=success],[data-state=error])').waitFor({timeout:60000});
    assert.match(await text('vmaf-state'),/Both file digests match/);
    const [download]=await Promise.all([page.waitForEvent('download'),q('vmaf-json').click()]);
    const {frames,alignment}=JSON.parse(readFileSync(await download.path()));
    const mean=(key,precision=2)=>(frames.reduce((n,f)=>n+f.metrics[key],0)/frames.length).toFixed(precision);
    await q('vmaf-close').click();
    await q('file-quality').waitFor();
    assert.equal(await q('quality-model').inputValue(),'neg');
    assert.equal(await text('quality-lead'),'Similarity');
    assert.equal(await text('quality-mean'),mean('neg'));
    assert.equal(await text('quality-alt'),mean('v1'));
    assert.equal(await text('quality-legacy'),mean('legacy'));
    assert.equal(await text('quality-count'),String(frames.length));
    assert(+await text('count')<frames.length);
    assert.equal(await text('quality-coverage'),'A '+frames.length+'/'+alignment.reference_count+' · B '+frames.length+'/'+alignment.candidate_count);
    assert.match(await text('quality-context'),/BT.709 assumed for A and B.*640×360.*yuv420p/);
    await q('quality-model').selectOption('v1');
    assert.equal(await text('quality-lead'),'Perceptual');
    assert.equal(await text('quality-mean'),mean('v1'));
    assert.equal(await text('quality-alt'),mean('neg'));
    assert.equal(await text('quality'),preview);
    await q('quality-technical').locator('summary').click();
    assert.deepEqual(await q('quality-metrics').locator('dd').allTextContents(),
        ['psnr_y','psnr_cb','psnr_cr','float_ssim','cambi_full_reference','cambi_source','cambi']
            .map((key,i)=>mean(key,i<3?2:i===3?5:3)));
    for(const width of [1400,390,320]){
        await page.setViewportSize({width,height:850});
        if (process.env.QUALITY_REPORT_SHOT)
            await q('file-quality').screenshot({path:process.env.QUALITY_REPORT_SHOT+'-'+width+'.png'});
        assert(await q('file-quality').evaluate(el=>el.scrollWidth<=el.clientWidth+1),'quality overflow at '+width);
    }
    await page.emulateMedia({media:'print'});
    assert(await q('quality-model').isHidden());
    assert(await q('quality-mean').isVisible());
    assert.equal(await q('quality-mean').innerText(),mean('v1'));
    assert(await q('quality-metrics').isVisible());
    await page.emulateMedia({media:'screen'});
    await q('quality-graphs').click();
    await q('vmaf-overview').locator('canvas').waitFor();
    await q('tab-report').click();
    assert.equal(passes,1);
    await q('b').setInputFiles(file('b.mp4'));
    assert(await q('file-quality').isHidden());
    assert.equal(await text('quality-mean'),'');
    assert.equal(await text('quality-metrics'),'');
    assert.equal(await q('quality-model').inputValue(),'v1');
    console.log('PASS full-file means, color, lead model, print, graph, preview, same-name replacement');
},'video');
