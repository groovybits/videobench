// SPDX-License-Identifier: LGPL-2.1-or-later
// Browser Record → B. Use generated movies and a fresh local player.
const assert=require('node:assert/strict');
const {advanced,external}=require('./encoder-panels.cjs');
const {execFileSync}=require('node:child_process');

require('./local-player.cjs')(async(page,fixture)=>{
    const q=id=>page.locator('#'+id);
    const replace=q('delivery-to-b'),help=q('delivery-b-help'),result=q('delivery-feedback');
    const preset=q('delivery-preset'),check=q('encoder-view').locator('.encoder-check');
    const source=fixture('sound-a.mp4'),multi=fixture('multiple.mp4');
    execFileSync('ffmpeg',['-nostdin','-v','error','-n','-i',source,
        '-map','0:v','-map','0:a','-map','0:a','-c','copy',multi]);
    async function open(file) {
        await q('a').setInputFiles(file);
        if (file===source) {
            await q('options-open').click();
            await q('auto-preview').check();
            await q('options-close').click();
        }
        await q('encoder-open').click();
        await advanced(page);
        await preset.selectOption({label:'QuickTime MOV · H.264 · Source'});
        assert.equal(await q('out-container').inputValue(),'mov');
        assert.equal(await q('out-size').inputValue(),'source');
        assert.match(await q('delivery-command').inputValue(),/output\.mov$/);
        await q('encoder-preflight[data-state=ready]').waitFor();
        assert(await replace.isEnabled(),await help.textContent());
    }
    async function record(expected) {
        await replace.click();
        await result.filter({hasText:expected}).waitFor({timeout:30000}).catch(async e=>{
            throw Error((await result.textContent())+' '+e.message);
        });
    }
    await q('options-open').click();
    await q('auto-preview').uncheck();
    await q('options-close').click();
    await q('b').setInputFiles(fixture('b.mp4'));
    await open(multi);
    await record(/Could not keep the original AAC.*unchanged/);
    assert.equal(await q('name-b').textContent(),'b.mp4');
    await q('encoder-close').click();

    await open(source);
    await preset.selectOption({label:'MP4 · H.264 · 720p'});
    await q('encoder-preflight[data-state=ready]').waitFor();
    assert(await replace.isEnabled(),await help.textContent());
    assert.equal(await q('out-size').inputValue(),'1280x720');
    await q('out-container').selectOption('mov');
    await q('out-fps').selectOption('25');
    await q('encoder-preflight[data-state=ready]').waitFor();
    assert(await replace.isEnabled(),'H.264 MOV can change frame rate in the browser');
    assert.match(await q('delivery-command').inputValue(),/fps=25/);
    await q('out-fps').selectOption('source');
    assert.equal(await q('out-container').inputValue(),'mov');
    assert.equal(await q('out-fps').inputValue(),'source');
    assert.equal(await q('out-size').inputValue(),'1280x720');
    await external(page,'sound');
    await q('out-channels').selectOption('6');
    assert(await replace.isDisabled());
    assert.match(await help.textContent(),/Requires FFmpeg.*Channels/);
    await q('delivery-fit-b').click();
    assert.equal(await q('name-b').textContent(),'b.mp4');
    await q('out-size').selectOption('source');
    await q('out-bitrate').fill('1530');
    await q('out-profile').selectOption('high');
    await q('out-gop').fill('6');
    await q('out-gop').blur();
    await q('encoder-preflight[data-state=ready]').waitFor();
    assert(await replace.isEnabled(),await help.textContent());

    // Simulate a device silently substituting Baseline for High. The
    // verifier must reject the actual AVC headers before touching deck B.
    await page.evaluate(()=>{
        const configure=VideoEncoder.prototype.configure;
        VideoEncoder.prototype.configure=function(config) {
            VideoEncoder.prototype.configure=configure;
            configure.call(this,{...config,codec:'avc1.42002a'});
        };
    });
    await record(/did not honor the H.264 profile/);
    assert.equal(await q('name-b').textContent(),'b.mp4');
    assert(await check.isHidden());
    await replace.click();
    await q('record-handoff').filter({hasText:/Comparison ready/}).waitFor({timeout:30000});
    assert.match(await result.textContent(),/Ready in B.*\.mov.*AAC copied/);
    assert.match(await q('name-b').textContent(),/640x360-1530k\.mov$/);
    await check.locator('summary').click();
    assert.match(await check.innerText(),/High · avc1\.64/);
    assert.match(await check.innerText(),/Verified in MOV/);
    assert.match(await check.innerText(),/48 frames · 24[.]000 fps average · Timestamps match/);
    assert.match(await check.innerText(),/AAC · 44100 Hz · 1 ch/);
    const download=page.waitForEvent('download');
    await q('encoder-view').getByRole('button',{name:'Save MOV'}).click();
    const copy=fixture('saved.mov');
    await (await download).saveAs(copy);
    const probe=file=>JSON.parse(execFileSync('ffprobe',['-v','error','-select_streams','v',
        '-show_entries','frame=pts_time,key_frame:format_tags=major_brand:stream=codec_name,profile,width,height',
        '-of','json',file]));
    const {frames,streams:[video],format}=probe(copy);
    assert.equal(format.tags.major_brand,'qt  ');
    assert.deepEqual(video,{codec_name:'h264',profile:'High',width:640,height:360});
    assert.deepEqual(frames.map(x=>x.pts_time),probe(source).frames.map(x=>x.pts_time));
    assert(frames.every((f,i)=>i%6 || f.key_frame));
    await q('record-return').click();
    assert.notEqual(await q('play').isVisible(),await q('watch').isVisible());
    console.log('PASS MOV playback and download, verified High, GOP and source timestamps. Unsupported settings, AAC and substituted profile preserve B.');
});
