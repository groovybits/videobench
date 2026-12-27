// SPDX-License-Identifier: LGPL-2.1-or-later
// Presentation only. Inspect one generated file, then exercise a populated paper layout.
const assert=require('node:assert/strict');
require('./local-player.cjs')(async(page,file)=>{
    const q=id=>page.locator('#'+id);
    await q('tab-report').click();
    assert.equal(await page.locator('#bay-report .receipt strong').textContent(),'Analysis report');
    await q('options-open').click();
    await q('auto-preview').uncheck();
    await q('auto-audio').uncheck();
    await q('options-close').click();
    await q('a').setInputFiles(file('a.mp4'));
    await q('inspect').click();
    await q('results').waitFor({timeout:30000});
    assert.equal(await q('report-name').textContent(),'Analysis report');
    assert.equal(await q('preview-heading').textContent(),'Independent previews');
    assert.match(await q('report-input-a').innerText(),/640×360/);
    assert(!/a\.mp4/.test(await q('report-input-a').innerText()));
    assert(await q('report-input-b').isHidden());
    assert(await q('file-quality').isHidden());
    assert(await q('quality').isHidden());
    assert(await q('unpaired-a').isVisible());
    if (process.env.REPORT_VIEW) await q('results').screenshot({path:process.env.REPORT_VIEW+'-solo.png'});
    // Synthetic text only. No scoring or pair search is required to test responsive sizing.
    await page.evaluate(()=>{
        const node=id=>document.getElementById(id);
        node('results').classList.remove('independent');
        for(const [id,value] of Object.entries({'preview-heading':'Preview coverage','pair-heading':'Matched pairs',
            'coverage-heading-a':'Reference coverage','coverage-heading-b':'Encode coverage','count':'47',
            'coverage-a':'97.9%','coverage-b':'100.0%','unpaired-a':'1 of 48 unpaired','unpaired-b':'0 of 47 unpaired',
            'quality':'38.21 dB','grid':'320 × 180 previews'})) node(id).textContent=value;
        node('file-quality').hidden=false;
        node('report-input-b').parentElement.hidden=false;
        node('report-input-b').textContent='MOV · HEVC · Main 10 · 10 bit · 1920×1080 · 29.97 fps · 44.101 s · 45.3 MiB · AAC';
        for (const [id,value] of Object.entries({'quality-lead':'Similarity','quality-version':'VMAF NEG',
            'quality-other':'Perceptual','quality-alt-version':'VMAF v1','quality-count':'3600',
            'quality-mean':'96.34','quality-alt':'98.52','quality-legacy':'97.88',
            'quality-coverage':'A 3600/3600 · B 3600/3601'})) node(id).textContent=value;
    });
    for(const width of [1400,768,390,320]){
        await page.setViewportSize({width,height:900});
        for(const id of ['results','report-inputs','file-quality','report-timing'])
            assert(await q(id).evaluate(el=>el.scrollWidth<=el.clientWidth+1),id+' overflow at '+width);
        if(process.env.REPORT_VIEW) await q('results').screenshot({path:process.env.REPORT_VIEW+'-'+width+'.png'});
    }
    await page.emulateMedia({media:'print'});
    for(const id of ['report-name','report-input-a','quality-mean','sampling-note']) assert(await q(id).isVisible(),id);
    console.log('PASS single-file analysis report, generated layout at four widths and print');
},'video');
