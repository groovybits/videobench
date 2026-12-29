// SPDX-License-Identifier: LGPL-2.1-or-later
// One generated recording with two abrupt changes and no comparison job.
// Add --encode-b to check the actual saved 24 fps MP4 on a WebCodecs host with ffprobe.
const encodeB=process.argv.includes('--encode-b');
const codec=process.argv.includes('--hevc')?'hevc':process.argv.includes('--av1')?'av1':'h264';
const assert=require('node:assert/strict');
const {execFileSync}=require('node:child_process');
require('./local-player.cjs')(async(page,file)=>{
    const input=file('three-scenes.mp4');
    const q=id=>page.locator('#'+id);
    execFileSync('ffmpeg',['-v','error','-nostdin','-n','-f','lavfi','-i',
        "testsrc2=s=480x288:r=30:d=3,trim=end_frame=1,loop=loop=89:size=1:start=0,setpts=N/(30*TB),negate=enable='between(n,30,59)',"+
        "setparams=range=limited:color_primaries=bt709:color_trc=bt709:colorspace=bt709",
        '-frames:v','90','-c:v','libx264','-bf','0','-pix_fmt','yuv420p','-color_range','tv',
        '-colorspace','bt709','-color_primaries','bt709','-color_trc','bt709',input]);
    const side=encodeB?'B':'A';
    const movie=encodeB?file('scene-output.mp4'):input;
    if (encodeB) {
        page.setDefaultTimeout(15000);
        await q('options-open').click();
        for (const id of ['auto-preview','auto-ai','auto-audio','auto-vmaf','auto-mux']) await q(id).uncheck();
        await q('options-close').click();
        await q('b').setInputFiles(input);
        await q('encoder-open-b').click();
        const ready=q('encoder-preflight[data-state=ready]');
        await ready.waitFor();
        await q('out-container').selectOption('mp4');
        if(codec!=='h264') await q('delivery-preset').selectOption(codec==='hevc'?'16':'17');
        assert.equal(await q('out-codec').inputValue(),codec);
        await q('out-size').selectOption('source');
        await q('out-fps').selectOption('24');
        await ready.waitFor();
        for (const id of ['encoder-from','encoder-to']) assert.equal(await q(id).inputValue(),'b');
        page.once('dialog',dialog=>dialog.type()==='confirm' && /deck B/.test(dialog.message())?
            dialog.accept():dialog.dismiss());
        await q('delivery-to-b:enabled').click();
        const save=q('encoder-view').getByRole('button',{name:codec==='av1'?'Save AV1 MP4':'Save MP4',exact:true});
        await save.waitFor();
        assert.match(await page.locator('.encoder-check').last().textContent(),/72(?: decoded)? frames · 24\.000 fps average/);
        const [download]=await Promise.all([page.waitForEvent('download'),save.click()]);
        await download.saveAs(movie);
        const [video]=JSON.parse(execFileSync('ffprobe',['-v','error','-select_streams','v:0','-count_frames',
            '-show_entries','stream=codec_name,avg_frame_rate,nb_read_frames,duration,start_time','-of','json',movie],
            {timeout:15000})).streams;
        assert.deepEqual([video.codec_name,video.avg_frame_rate,+video.nb_read_frames,+video.duration],[codec,'24/1',72,3]);
        assert.equal(Number(video.start_time),0,'The saved video must start at zero');
        // Reopen the movie from disk so the old preview cannot supply the scene times.
        await page.reload();
    }
    await q('options-open').click();
    for (const id of ['auto-audio','auto-ai','auto-vmaf']) await q(id).uncheck();
    await q('auto-preview').check();
    await q('options-close').click();
    await q(side.toLowerCase()).setInputFiles(movie);
    await q('results').waitFor({timeout:15000});
    await q('tab-picture').click();
    await q('graphs-open').click();
    const choices=await q('graphs-scenes').locator('option').allTextContents();
    console.log('Scene choices',choices);
    const canvas=page.locator('#graphs-plots canvas').first();
    // A browser may deliver its first AV1 preview callback one frame late.
    // The graph must start at the first observation, even if the file starts at zero.
    await canvas.press('Home');
    const first=(await canvas.getAttribute('aria-valuetext')).split(' · ')[0].trim();
    if(encodeB && codec==='av1') assert(['0.000000 s','0.041667 s'].includes(first),first);
    else assert.equal(first,'0.000000 s');
    assert.deepEqual(choices.slice(1),['Scene 1 · '+first,'Scene 2 · 1.000000 s','Scene 3 · 2.000000 s']);
    if(!await q('graphs-range').evaluate(el=>el.open)) await q('graphs-range').locator('summary').click();
    await q('graphs-scenes').selectOption({index:1});
    await q('graphs-scenes').selectOption({index:2});
    await q('graphs-range').locator('summary').click();
    const current=side+' preview scene 2 of 3';
    await page.waitForFunction(label=>document.querySelector('#graphs-plots canvas')
        .getAttribute('aria-valuetext')?.includes(label),current);
    assert.ok((await q('graphs-position').getAttribute('aria-valuetext')).includes(current));
    if (process.env.GRAPH_WINDOW_SHOTS) await page.locator('.gx-plot').first().screenshot({path:process.env.GRAPH_WINDOW_SHOTS+'/scenes-'+page.viewportSize().width+'.png'});
    await canvas.press('End');
    assert.ok((await q('graphs-position').getAttribute('aria-valuetext')).includes(side+' preview scene 3 of 3'));
    console.log('PASS sampled picture cuts, scene ranges and accessible cursor');
});
