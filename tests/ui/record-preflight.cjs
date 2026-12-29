// SPDX-License-Identifier: LGPL-2.1-or-later
// Generated files, the real player and controlled device capabilities.
const assert=require('node:assert/strict');
const {advanced,quick,external}=require('./encoder-panels.cjs');
const {readFileSync}=require('node:fs');
require('./local-player.cjs')(async(p,fixture)=>{
    const q=id=>p.locator('#'+id);
    const run=q('encoder-run'),toB=q('delivery-to-b'),status=q('encoder-preflight');
    async function expect(state,message,button=run) {
        await q('encoder-preflight[data-state='+state+']').filter({hasText:message}).waitFor().catch(error=>{
            throw Error('Expected '+state+' '+message,{cause:error});
        });
        assert.equal(await button.isDisabled(),['blocked','checking'].includes(state));
        assert.equal(await q('name-b').textContent(),'b.mp4');
        assert(await q('encoder-stop').isHidden());
    }
    async function start() {
        await q('options-open').click();
        await q('auto-preview').uncheck();
        await q('options-close').click();
        for (const side of ['a','b']) await q(side).setInputFiles(fixture(side+'.mp4'));
        await q('encoder-open').click();
        await quick(p);
    }
    const original=readFileSync(fixture('a.mp4'));
    const mp4=buffer=>({name:'a.mp4',mimeType:'video/mp4',buffer});
    await start();
    await expect('ready',/WebCodecs decoder.*640 × 360/);
    await p.setViewportSize({width:320,height:750});
    assert(await q('encoder-view').evaluate(view=>view.scrollWidth<=view.clientWidth+1));
    await p.setViewportSize({width:1400,height:980});
    const changed=Buffer.from(original);
    const at=changed.indexOf('avc1',changed.indexOf('stsd'));
    assert(at>0);
    changed.write('av01',at);
    await q('second-bitrate').fill('2000');
    await q('encoder-copy-audio').uncheck();
    await q('encoder-help').getByLabel('Width').fill('320');
    await expect('blocked',/Set both dimensions/);
    await q('encoder-recover').filter({hasText:'Use automatic size'}).click();
    await expect('ready',/640 × 360/);
    assert.equal(await q('second-bitrate').inputValue(),'2000');
    assert(!await q('encoder-copy-audio').isChecked());
    await q('encoder-defaults').click();
    await q('a').setInputFiles(mp4(changed));
    await quick(p);
    await expect('blocked',/av01.*Choose a compatible/);
    const route=p.locator('#quick-panel .encoder-path');
    assert.match(await route.innerText(),/unavailable/);
    assert(await q('encoder-recover').isHidden(),'Changing the rate cannot repair unsupported input');
    await external(p);
    await expect('blocked',/av01/,toB);
    assert(await q('delivery-adjust').isHidden());
    assert(await q('delivery-copy-command').isEnabled());
    assert(await q('delivery-import').isEnabled());
    await quick(p);
    await q('a').setInputFiles(fixture('portrait.webm'));
    await quick(p);
    await expect('blocked',/WebM or Matroska.*H.264 MP4/);
    await q('a').setInputFiles(mp4(original));
    await quick(p);
    await expect('ready',/WebCodecs decoder/);
    await p.evaluate(()=>{
        window.codec=VideoEncoder.isConfigSupported.bind(VideoEncoder);
        VideoEncoder.isConfigSupported=async c=>{
            if (c.bitrate===1500000) return new Promise(resolve=>window.answer=()=>resolve({supported:false}));
            if (c.bitrate===8000000 || c.codec.startsWith('avc1.64')) return {supported:false};
            return window.codec(c);
        };
    });
    const preset=name=>q('quick-panel').getByRole('button',{name}).click();
    await preset(/Smaller file/);
    await expect('checking',/Checking A/);
    await p.waitForFunction(()=>!!window.answer);
    await q('a').setInputFiles(mp4(changed));
    await quick(p);
    await expect('blocked',/av01/);
    await p.evaluate(()=>window.answer());
    await expect('blocked',/av01/);
    await q('a').setInputFiles(mp4(original));
    await quick(p);
    await expect('ready',/640 × 360/);
    await preset(/Fine detail/);
    await expect('blocked',/No H.264 encoder.*lower bitrate/);
    await p.setViewportSize({width:320,height:700});
    await q('encoder-recover').filter({hasText:'Try 1.5 Mb/s'}).click();
    await expect('checking',/Checking A/);
    assert(await q('encoder-recover').isHidden());
    await preset(/Balanced/);
    await expect('ready',/640 × 360/);
    await advanced(p);
    await q('out-profile').selectOption('high');
    await expect('blocked',/Automatic profile/,toB);
    await q('delivery-adjust').filter({hasText:'Try Automatic profile'}).click();
    assert.equal(await q('out-profile').inputValue(),'auto');
    assert(await q('delivery-adjust').isHidden());
    await expect('ready',/640 × 360/,toB);
    assert.match(await route.innerText(),/Encoding replaces B/);
    await q('out-fps').selectOption('25');
    await expect('ready',/640 × 360/,toB);
    assert.match(await route.innerText(),/Encoding replaces B/);
    await external(p,'format');
    await q('out-scan').selectOption('deinterlace');
    assert(await toB.isDisabled());
    await q('delivery-external').locator(':scope > summary').click();
    assert.match(await route.innerText(),/FFmpeg command/,'Folded external controls still show the destination');
    assert(await q('encoder-view').evaluate(view=>view.scrollWidth<=view.clientWidth+1));
    await q('delivery-fit-b').click();
    await expect('ready',/640 × 360/,toB);
    await p.setViewportSize({width:1400,height:980});
    await q('encoder-close').click();

    // The worker path remains available even when native decoding is absent.
    await p.evaluate(()=>{window.VideoDecoder=undefined;});
    await q('encoder-open').click();
    await quick(p);
    await expect('ready',/Local decoder.*during recording/);
    await q('encoder-close').click();
    await p.evaluate(()=>{window.Worker=undefined;});
    await q('encoder-open').click();
    await quick(p);
    await expect('blocked',/Web Workers.*FFmpeg/);
    await q('encoder-close').click();
    await p.evaluate(()=>{window.VideoEncoder=undefined;});
    await q('encoder-open').click();
    await quick(p);
    await expect('blocked',/WebCodecs.*HTTPS.*FFmpeg/);
    await q('encoder-plan').check();
    assert(await status.isHidden());
    assert(await q('encoder-editor').getByText('Export settings',{exact:true}).isEnabled());
    const batch=q('encoder-help');
    await batch.getByLabel('B-frames').fill('4');
    await batch.getByLabel('Pixel format').selectOption('yuv444p');
    await batch.getByLabel('Codec').selectOption('libsvtav1');
    await batch.getByLabel('Rate control').selectOption('crf');
    assert(await batch.getByLabel('B-frames').isHidden());
    assert.equal(await batch.getByLabel('Pixel format').inputValue(),'yuv420p');
    await batch.getByLabel('Pixel format').selectOption('yuv420p10le');
    await batch.getByRole('button',{name:'Add'}).click();
    const backend=batch.getByLabel('Codec').last(), pixels=batch.getByLabel('Pixel format').last();
    for (const device of ['videotoolbox','nvenc','qsv']) {
        await backend.selectOption('h264_'+device);
        assert(await pixels.isHidden());
        assert.equal(await pixels.inputValue(),'yuv420p');
        await backend.selectOption('hevc_'+device);
        assert(await pixels.isVisible());
        assert.equal(await pixels.locator('option:enabled').count(),2);
        await pixels.selectOption('yuv420p10le');
        assert.match(await batch.innerText(),/Hardware unverified.*HEVC Main 10/);
    }
    assert(await batch.getByLabel('CRF',{exact:true}).last().isHidden());
    assert(await run.isHidden());
    assert.match(await q('quick-panel').innerText(),/Export settings for a worker/);
    const [download]=await Promise.all([p.waitForEvent('download'),batch.getByText('Export settings',{exact:true}).click()]);
    const exported=JSON.parse(readFileSync(await download.path()));
    assert.deepEqual(exported.variants,[
        {codec:'libsvtav1',crf:22,max_gop:48,preset:'fast',pixel_format:'yuv420p10le'},
        {codec:'hevc_qsv',bitrate_kbps:4000,max_gop:48,preset:'default',pixel_format:'yuv420p10le'},
    ]);
    await p.evaluate(async config=>{
        const {tapeRecipe}=await import('./result-store.js');
        if (!tapeRecipe(config,2)) throw Error('Valid worker settings rejected');
        config.variants[1].command='ignore this';
        if (tapeRecipe(config,2)) throw Error('Command accepted in imported recipe');
        delete config.variants[1].command;
        config.variants[1].codec='h264_qsv';
        if (tapeRecipe(config,2)) throw Error('10-bit H.264 hardware accepted');
        config.variants[1].codec='hevc_qsv';
        config.variants[0].max_b_frames=0;
        if (tapeRecipe(config,2)) throw Error('Invalid AV1 option accepted');
    },exported);
    assert.equal(await q('name-b').textContent(),'b.mp4');
    console.log('PASS worker-only AV1 and Intel export, saved settings validation and previous B');
    console.log('PASS browser input, decoder fallback, real H.264 probe, rejected profiles, stale probes, FFmpeg alternatives');

    await p.addInitScript(()=>{
        window.encoders=['libx265'];
        window.access=true;
        window.jobs=[];
        window.webkit={messageHandlers:{videoBenchCapture:{async postMessage(msg){
            if (msg.op==='modelAvailability') return 'unsupported';
            if (msg.op==='select') return window.access;
            if (msg.op==='deliveryCapabilities') {
                if (!window.encoders) throw Error('busy');
                return {encoders:window.encoders,pixelFormats:{libx264:['yuv420p'],libx265:['yuv420p']}};
            }
            if (msg.op.startsWith('encode')) window.jobs.push(msg.op);
        }}}};
    });
    await p.reload();
    await start();
    await expect('blocked',/FFmpeg needs libx264/);
    await q('encoder-help').getByLabel('Codec').selectOption('libx265');
    await expect('ready',/FFmpeg reports libx265/);
    await q('encoder-help').getByLabel('Pixel format').selectOption('yuv422p');
    await expect('blocked',/cannot use yuv422p/);
    await q('encoder-close').click();
    await p.evaluate(()=>{window.encoders=null;});
    await q('encoder-open').click();
    await quick(p);
    await expect('unknown',/unverified/);
    await p.evaluate(()=>{window.encoders=['libx264'];});
    await q('encoder-recover').click();
    await expect('blocked',/FFmpeg needs libx265/);
    assert(await q('encoder-recover').isHidden(),'Rechecking keeps the selected encoder');
    await p.evaluate(()=>{window.access=false;});
    await q('a').setInputFiles(mp4(original));
    await quick(p);
    await expect('blocked',/grant access/);
    await p.evaluate(()=>{window.access=true;window.encoders=['libx264'];});
    await advanced(p);
    await q('delivery-recheck').click();
    await expect('blocked',/grant access/,toB);
    assert(await q('delivery-render').isDisabled());
    assert.deepEqual(await p.evaluate(()=>window.jobs),[]);
    console.log('PASS simulated Mac codec, pixel format, unavailable FFmpeg probe, denied selection and unchanged B');
});
