// Exercise the actual scorer with two generated clips and a shorter preview.
const assert=require('node:assert/strict');
const {readFileSync}=require('node:fs');
require('./local-player.cjs')(async(page,file)=>{
    const q=id=>page.locator('#'+id);
    const text=id=>q(id).textContent();
    let passes=0;
    page.on('worker',worker=>{if(worker.url().includes('quality-worker.js')) passes++;});
    const errors=[];
    page.on('pageerror',error=>errors.push(error.message));
    await page.goto(page.url()+'#avc-preview');
    await page.reload();
    await q('avc-control').check();
    await q('options-open').click();
    for(const id of ['auto-preview','auto-audio','auto-vmaf']) await q(id).uncheck();
    await q('options-close').click();
    for(const side of ['a','b']) await q(side).setInputFiles(file(side+'.mp4'));
    await q('span').fill('1');
    // Dismiss the length hint before the next click so the layout can settle.
    await q('span').press('Enter');
    assert.equal(await q('span-seconds').inputValue(),'1');
    await q('tab-report').click();
    assert.equal(await q('tab-report').getAttribute('aria-selected'),'true');
    await q('compare').click();
    try {
        await q('results').waitFor({timeout:30000});
    } catch (error) {
        const detail=[await text('status'),await text('placeholder'),await text('help'),...errors].filter(Boolean);
        throw new Error('Preview comparison did not produce a visible report. '+detail.join(' · '),{cause:error});
    }
    assert(await q('file-quality').isHidden());
    const preview=await text('quality');
    await q('tab-vmaf').click();
    await q('vmaf-inspect').click();
    await q('vmaf-options').locator('summary').click();
    await q('vmaf-assume').check();
    await q('vmaf-run').click();
    await page.locator('#vmaf-feedback:is([data-state=success],[data-state=error])').waitFor({timeout:60000});
    assert.match(await text('vmaf-state'),/Both file digests match/);
    const [download]=await Promise.all([page.waitForEvent('download'),q('vmaf-json').click()]);
    const report=file('quality.json');
    await download.saveAs(report);
    const {frames,alignment}=JSON.parse(readFileSync(report));
    const mean=(key,precision=2)=>(frames.reduce((n,f)=>n+f.metrics[key],0)/frames.length).toFixed(precision);
    await q('vmaf-close').click();
    await q('tab-report').click();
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
    if (await q('rewind').isEnabled()) await q('rewind').click();
    await q('show-stats').click();
    const metrics=frames[0].metrics;
    const overlay=()=>q('frame-stats').innerText();
    assert((await overlay()).includes('VMAF NEG '+metrics.neg.toFixed(2)),await overlay());
    assert((await overlay()).includes('SSIM '+metrics.float_ssim.toFixed(5)));
    assert((await overlay()).includes('PSNR Y/Cb/Cr dB '+['psnr_y','psnr_cb','psnr_cr'].map(k=>metrics[k].toFixed(2)).join('/')));
    await q('quality-model').selectOption('v1');
    assert((await overlay()).includes('VMAF v1 '+metrics.v1.toFixed(2)));
    await q('enlarge').click();
    if (page.viewportSize().width>=800) assert((await overlay()).includes('CAMBI A '+metrics.cambi_source.toFixed(3)));
    await page.locator('.monitor-close').click();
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
    await q('vmaf-inspect').click();
    await q('vmaf-file').setInputFiles(report);
    await page.locator('#vmaf-feedback[data-state=success]').waitFor();
    assert(frames.length<alignment.reference_count,'fixture must leave reference frames unscored');
    const state=await text('vmaf-state');
    assert(state.endsWith(`Scored pairs cover ${frames.length}/${alignment.reference_count} frames in A and ${frames.length}/${alignment.candidate_count} in B.`),state);
    const [reopened]=await Promise.all([page.waitForEvent('download'),q('vmaf-json').click()]);
    const roundTrip=file('quality-reopened.json');
    await reopened.saveAs(roundTrip);
    const saved=JSON.parse(readFileSync(roundTrip));
    assert.deepEqual(saved.alignment,alignment);
    assert.deepEqual(saved.frames,frames);
    await q('vmaf-close').click();
    const graph=q('vmaf-overview').locator('canvas');
    const graphClock=q('vmaf-overview').locator('.vm-clock');
    const select=async a=>{
        const {width,height}=await graph.boundingBox();
        await graph.click({position:{x:width*(a+.5)/alignment.reference_count,y:height/2}});
    };
    const clocks=()=>Promise.all(['a','b'].map(side=>text('clock-'+side)));
    await graph.waitFor();
    // B closes the gap left by A frame 15. Check the two resulting deck clocks.
    const row=alignment.pairs.findIndex(([a])=>a===16);
    assert(row>=0);
    assert.equal(alignment.pairs[row][1],15);
    await select(16);
    for (const [side,clock] of (await clocks()).entries()) {
        const index=side?15:16;
        assert(clock.endsWith((alignment.times_us[side][index]/1e6).toFixed(3)+' s'),clock);
    }
    assert.equal(await graphClock.textContent(),`Preview · A 16 / B 15 · NEG ${frames[row].metrics.neg.toFixed(2)}`);

    const selected=await clocks();
    // A 15 shares B 15's time but was omitted from B and has no scored partner.
    assert.equal(alignment.times_us[0][15],alignment.times_us[1][15]);
    await select(15);
    assert.match(await graphClock.textContent(),/Unpaired A frame 15 · No score/);
    assert.deepEqual(await clocks(),selected);

    const [a,b]=alignment.pairs.at(-1);
    assert(alignment.times_us[0][a]>1e6);
    await select(a);
    assert.equal(await graphClock.textContent(),`Scored pair · Outside preview range · A ${a} / B ${b} · NEG ${frames.at(-1).metrics.neg.toFixed(2)}`);
    assert.deepEqual(await clocks(),selected);

    await q('graphs-open').click();
    assert.equal(await q('graphs-metric').inputValue(),'A · VMAF NEG');
    await q('graphs-position').fill(String(a));
    assert.equal(await text('graphs-picture'),'Full-file score');
    assert.equal(await text('graphs-region'),'Outside preview range');
    assert.deepEqual(await clocks(),selected);
    await q('graphs-close').click();

    const staleGraph=await graph.elementHandle();
    await q('tab-report').click();
    await q('b').setInputFiles({name:'b.mp4',mimeType:'video/mp4',buffer:readFileSync(file('a.mp4'))});
    assert(await q('file-quality').isHidden());
    assert.equal(await text('quality-mean'),'');
    assert.equal(await text('quality-metrics'),'');
    assert.equal(await q('quality-model').inputValue(),'v1');
    await q('tab-vmaf').click();
    await q('vmaf-inspect').click();
    await q('vmaf-file').setInputFiles(report);
    await page.locator('#vmaf-feedback[data-state=error]').waitFor();
    assert.match(await text('vmaf-state'),/Report does not match deck B/);
    assert(await q('vmaf-readings').isHidden());
    assert.equal(await graph.count(),0);
    await q('vmaf-close').click();

    // Complete the swap and build a current preview with the reversed decks.
    await q('a').setInputFiles(file('b.mp4'));
    await q('tab-report').click();
    await q('compare').click();
    await q('results').waitFor({timeout:30000});
    assert(Number(await text('count'))>0);
    const swapped=await clocks();
    // Pick a shared timestamp before the omission so a time-only seek can land.
    const [tapFrame]=alignment.pairs.find(([a,b])=>a===b && a>0);
    await staleGraph.evaluate((canvas,{frame,count})=>{
        if (canvas.isConnected) throw Error('Stale graph is still in the page');
        // Replay a tap with the old layout so the source check is exercised.
        canvas.getBoundingClientRect=()=>({left:0,width:count});
        canvas.dispatchEvent(new MouseEvent('click',{clientX:frame}));
    },{frame:tapFrame,count:alignment.reference_count});
    assert.match(await staleGraph.getAttribute('aria-valuetext'),/Sources changed/);
    assert.deepEqual(await clocks(),swapped);
    await staleGraph.dispose();

    await q('tab-vmaf').click();
    await q('vmaf-inspect').click();
    await q('vmaf-file').setInputFiles(report);
    await page.locator('#vmaf-feedback[data-state=error]').waitFor();
    assert.match(await text('vmaf-state'),/Report does not match deck A/);
    assert(await q('vmaf-readings').isHidden());
    assert.equal(await graph.count(),0);
    assert.equal(passes,1);
    console.log('PASS full-file means, graph seek, preview boundary and stale report rejection after deck swap');
},'video');
