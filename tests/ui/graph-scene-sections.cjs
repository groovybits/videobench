// SPDX-License-Identifier: LGPL-2.1-or-later
// One generated recording with two abrupt changes and no comparison job.
const assert=require('node:assert/strict');
const {execFileSync}=require('node:child_process');
require('./local-player.cjs')(async(page,file)=>{
    const input=file('three-scenes.mp4');
    const q=id=>page.locator('#'+id);
    execFileSync('ffmpeg',['-v','error','-nostdin','-n','-f','lavfi','-i',
        "testsrc2=s=480x288:r=30:d=3,trim=end_frame=1,loop=loop=89:size=1:start=0,setpts=N/(30*TB),negate=enable='between(n,30,59)'",
        '-frames:v','90','-c:v','libx264','-bf','0','-pix_fmt','yuv420p','-color_range','tv',
        '-colorspace','bt709','-color_primaries','bt709','-color_trc','bt709',input]);
    await q('options-open').click();
    for (const id of ['auto-audio','auto-ai','auto-vmaf']) await q(id).uncheck();
    await q('auto-preview').check();
    await q('options-close').click();
    await q('a').setInputFiles(input);
    await q('results').waitFor({timeout:15000});
    await q('tab-picture').click();
    await q('graphs-open').click();
    const choices=await q('graphs-scenes').locator('option').allTextContents();
    console.log('Scene choices',choices);
    assert.equal(choices.length,4);
    assert.match(choices[1],/^Scene 1/);
    assert.match(choices[2],/^Scene 2/);
    assert.match(choices[3],/^Scene 3/);
    const canvas=page.locator('#graphs-plots canvas').first();
    if(!await q('graphs-range').evaluate(el=>el.open)) await q('graphs-range').locator('summary').click();
    await q('graphs-scenes').selectOption({index:1});
    await q('graphs-scenes').selectOption({index:2});
    await q('graphs-range').locator('summary').click();
    await page.waitForFunction(()=>/A preview scene 2 of 3/.test(document.querySelector('#graphs-plots canvas').getAttribute('aria-valuetext')));
    assert.match(await q('graphs-position').getAttribute('aria-valuetext'),/A preview scene 2 of 3/);
    if (process.env.GRAPH_WINDOW_SHOTS) await page.locator('.gx-plot').first().screenshot({path:process.env.GRAPH_WINDOW_SHOTS+'/scenes-'+page.viewportSize().width+'.png'});
    await canvas.press('End');
    assert.match(await q('graphs-position').getAttribute('aria-valuetext'),/A preview scene 3 of 3/);
    console.log('PASS sampled picture cuts, scene ranges and accessible cursor');
});
