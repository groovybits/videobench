// SPDX-License-Identifier: LGPL-2.1-or-later
// Generated local files only. Keep automatic work off throughout.
const assert=require('node:assert/strict');
const {execFileSync}=require('node:child_process');
const {readFileSync}=require('node:fs');
require('./local-player.cjs')(async(page,file)=>{
    const q=id=>page.locator('#'+id), preset=q('delivery-preset'), record=q('delivery-to-b');
    const shot=async name=>{
        if (process.env.ENCODER_SHOTS) await page.screenshot({path:process.env.ENCODER_SHOTS+'/'+name+'.png'});
    };
    const source=file('in.mp4');
    execFileSync('ffmpeg',['-nostdin','-v','error','-n','-f','lavfi','-i','testsrc2=size=320x192:rate=24:duration=1,'+
        'setparams=range=limited:color_primaries=bt709:color_trc=bt709:colorspace=bt709',
        '-f','lavfi','-i','sine=f=440:r=48000:d=1','-threads','1','-bf','0','-c:v','libx264','-pix_fmt','yuv420p',
        '-color_range','tv','-colorspace','bt709','-color_primaries','bt709','-color_trc','bt709','-c:a','aac',source]);
    const master=readFileSync(source);
    const auto=['auto-preview','auto-vmaf','auto-audio','auto-mux','auto-ai'];
    await q('options-open').click();
    for(const key of auto) {await q(key).uncheck();await q(key).dispatchEvent('change');}
    await q('options-close').click();
    await q('a').setInputFiles(source);
    await q('encoder-open').click();
    await preset.waitFor({timeout:5000});
    assert(await q('delivery-options').evaluate(el=>el.open),'Advanced settings open on ENC');
    const toggle=async open=>{
        await q('delivery-external').locator(':scope > summary').click();
        await page.waitForFunction(value=>document.getElementById('delivery-panel').hasAttribute('data-local')!==value,open);
    };
    const option=async (id,value,allowed)=>{
        const choice=q(id).locator('option[value="'+value+'"]');
        const state=await choice.evaluate(o=>({disabled:o.disabled,hidden:o.hidden,reason:o.title}));
        assert(!state.hidden,id+' hidden '+value);
        assert.equal(state.disabled,!allowed,id+' '+value+' '+state.reason);
        if(!allowed) assert(state.reason && (await q(id).getAttribute('aria-describedby')).includes('delivery-local-guide'));
    };
    for(const [id,value] of [['out-container','hls'],['out-container','mxf'],['out-container','webm'],
        ['out-codec','mpeg2'],['out-pixel','yuv420p10le'],['out-size','3840x2160'],['out-audio','ac3'],
        ['out-mode','crf'],['delivery-preset','2'],['delivery-preset','3']]) await option(id,value,false);
    for(const value of ['0','13','14','16','17']) await option('delivery-preset',value,true);
    for(const id of ['out-fps','out-gop','out-audio','out-bitrate','out-profile','out-size'])
        assert(await q(id).isVisible(),id+' should be available at first glance');
    for(const value of ['source','24000/1001','24','25','30000/1001','30','50','60000/1001','60'])
        await option('out-fps',value,true);
    await q('out-fps').selectOption('25');
    assert.match(await q('delivery-command').inputValue(),/fps=25/);
    await q('encoder-preflight[data-state=ready]').waitFor({timeout:15000});
    assert(await record.isEnabled());
    await q('out-fps').selectOption('source');
    // Refuse 60 and simulate a browser silently ignoring 50. Keep the
    // selected Source check, the 25 fps answer and actual encoders real.
    await page.evaluate(()=>{
        const check=VideoEncoder.isConfigSupported.bind(VideoEncoder);
        window.restoreRates=()=>{VideoEncoder.isConfigSupported=check;};
        VideoEncoder.isConfigSupported=config=>{
            if(/^(hvc1|av01)[.]/i.test(config.codec)) {
                if(config.framerate===60)return Promise.resolve({supported:false});
                if(config.framerate===50)return check({...config,framerate:30});
            }
            return check(config);
        };
    });
    for(const codec of ['hevc','av1']){
        await q('out-codec').selectOption(codec);
        await page.waitForFunction(()=>document.querySelector('#out-fps option[value="60"]').disabled);
        for(const value of ['50','60'])await option('out-fps',value,false);
        await option('out-fps','source',true);
        assert.equal(await q('out-fps').inputValue(),'source');
        await q('encoder-preflight:is([data-state=blocked],[data-state=ready])').waitFor({timeout:15000});
        if(await record.isEnabled())await option('out-fps','25',true);
        await toggle(true);
        await option('out-fps','60',true);
        await toggle(false);
        await option('out-fps','60',false);
        await q('out-codec').selectOption('h264');
        await option('out-fps','60',true);
    }
    await page.evaluate(()=>window.restoreRates());
    assert(await q('delivery-copy-command').isHidden());
    await q('out-container').selectOption('mov');
    await option('out-codec','hevc',false);
    await q('out-container').selectOption('mp4');
    await option('out-codec','hevc',true);
    for(const width of [320,1200]){
        await page.setViewportSize({width,height:800});
        await q('delivery-preset').evaluate(el=>el.scrollIntoView({block:'center'}));
        assert(await q('encoder-view').evaluate(el=>el.scrollWidth<=el.clientWidth+1),'dialog overflow '+width);
        await shot('app-'+width);
    }
    const initial=await q('delivery-command').inputValue();
    await toggle(true);
    assert.equal(await q('delivery-command').inputValue(),initial);
    assert(await q('delivery-copy-command').isVisible());
    const search=q('delivery-search');
    await search.fill('video pid');
    await q('delivery-hits').getByRole('button',{name:/Choose MPEG-TS/}).click();
    assert(await q('out-container').evaluate(el=>el===document.activeElement));
    await q('delivery-external-format').locator('summary').click();
    await q('out-scan').selectOption('deinterlace');
    assert.match(await q('delivery-command').inputValue(),/bwdif=mode=send_field/);
    assert(await record.isDisabled());
    await q('out-scan').evaluate(el=>el.scrollIntoView({block:'center'}));
    await shot('terminal');
    await preset.selectOption('15');
    // An invalid hidden field must reopen its group without producing a command.
    await q('delivery-external-sound').locator('summary').click();
    await q('out-channels').selectOption('1');
    await q('delivery-external-sound').locator('summary').click();
    await toggle(false);
    await q('out-audioRate').evaluate(el=>{
        el.value='320';
        el.dispatchEvent(new Event('input',{bubbles:true}));
    });
    await q('out-audioRate[aria-invalid=true]').waitFor();
    assert(await record.isDisabled());
    assert.equal(await q('delivery-command').inputValue(),'');
    await q('out-audioRate').fill('128');
    assert(await q('delivery-command').inputValue());
    assert.match(await q('delivery-command').inputValue(),/libx264.*output[.]ts/);
    assert(await record.isDisabled());
    await option('out-container','hls',true);
    await preset.selectOption('2');
    assert.match(await q('delivery-command').inputValue(),/libx265.*fmp4.*output.m3u8/);
    assert(await record.isDisabled());
    const hls=await q('delivery-command').inputValue();
    await toggle(false);
    assert(await record.isDisabled());
    assert.equal(await q('delivery-command').inputValue(),hls);
    assert.equal(await q('out-container').inputValue(),'hls');
    assert(await q('delivery-fit-b').isVisible());
    await q('delivery-fit-b').click();
    assert.equal(await q('out-codec').inputValue(),'h264');
    await preset.selectOption('16');
    await q('encoder-preflight:is([data-state=blocked],[data-state=ready])').waitFor({timeout:15000});
    const state=await q('encoder-preflight').getAttribute('data-state');
    assert.equal(await record.isDisabled(),state==='blocked');
    console.log('HEVC preflight',state,await q('encoder-preflight').textContent());
    if(state==='blocked') await option('out-codec','hevc',false);
    await preset.selectOption('13');
    await q('encoder-preflight[data-state=ready]').waitFor({timeout:15000});
    assert(await record.isEnabled());
    await record.click();
    await q('delivery-feedback').filter({hasText:/Ready in B/}).waitFor({timeout:20000});
    const save=q('encoder-view').getByRole('button',{name:/^Save MOV$/});
    const [download]=await Promise.all([page.waitForEvent('download'),save.click()]);
    const saved=file('out.mov');
    await download.saveAs(saved);
    const streams=JSON.parse(execFileSync('ffprobe',['-v','error','-count_frames','-show_streams','-of','json',saved])).streams;
    assert.deepEqual(streams.map(s=>s.codec_name),['h264','aac']);
    assert.equal(+streams[0].nb_read_frames,24);
    assert(readFileSync(source).equals(master));
    for (const id of auto) assert(!await q(id).isChecked(),id);
    console.log('PASS local option reasons, 320/1200px, external HLS preserved, explicit recovery, saved H.264 MOV 24 pictures plus AAC');
    // No encoder API. Local formats explain why, and external commands remain usable.
    await page.addInitScript(()=>{window.VideoEncoder=undefined;});
    await page.reload();
    await q('encoder-open').click();
    await preset.waitFor({timeout:5000});
    assert(await q('delivery-options').evaluate(el=>el.open),'Advanced settings open on ENC');
    await option('delivery-preset','0',false);
    await option('out-container','mp4',false);
    assert.match(await q('delivery-local-guide').innerText(),/WebCodecs/);
    assert(await record.isDisabled());
    await toggle(true);
    await option('delivery-preset','0',true);
    await option('out-container','mp4',true);
    assert(await q('delivery-copy-command').isEnabled());
    console.log('PASS simulated missing WebCodecs dims local formats and preserves external commands');
    // Check the existing Mac capability gate with a simulated bridge only.
    await page.addInitScript(()=>{
        window.webkit={messageHandlers:{videoBenchCapture:{async postMessage(msg) {
            if(msg.op==='modelAvailability') return 'unsupported';
            if(msg.op==='deliveryCapabilities') return {encoders:['libx264','aac'],pixelFormats:{libx264:['yuv420p']}};
            if(msg.op.startsWith('encode')) throw Error('No native encode in this check');
            return true;
        }}}};
    });
    await page.reload();
    await q('options-open').click();
    for(const id of auto) {await q(id).uncheck();await q(id).dispatchEvent('change');}
    await q('options-close').click();
    await q('a').setInputFiles(source);
    await q('encoder-open').click();
    if(await preset.isHidden()) await q('delivery-mode').click();
    await preset.waitFor({timeout:5000});
    assert.equal(await q('delivery-external').count(),0);
    await preset.selectOption('2');
    await q('delivery-support').filter({hasText:/libx265/}).waitFor();
    assert(await q('delivery-render').isDisabled() && await record.isDisabled());
    assert(await q('delivery-copy-command').isEnabled());
    console.log('PASS simulated Mac missing libx265 refusal and independent terminal action');
},'empty');
