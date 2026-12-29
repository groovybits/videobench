// Exercise AV1 review with the real player, generated media and a simulated Mac bridge.
// Requires FFmpeg with libsvtav1, libx264, AAC, tee and extract_extradata.
const assert=require('node:assert/strict');
const {execFileSync}=require('node:child_process');
const {readFileSync}=require('node:fs');
const {advanced}=require('./encoder-panels.cjs');

require('./local-player.cjs')(async(p,fixture)=>{
    const encode=(...args)=>execFileSync('ffmpeg',['-nostdin','-v','error','-n',...args],
        {cwd:fixture(''),stdio:'pipe'});
    encode('-i','a.mp4','-f','lavfi','-i','sine=frequency=550:sample_rate=48000:duration=2',
        '-c:v','copy','-ac','2','-c:a','aac','source.mp4');
    // Only a fixed relative filename in the private fixture directory enters the tee muxer.
    encode('-i','source.mp4','-map','0:v:0','-map','0:a:0','-color_range','tv',
        '-vf','fps=25,scale=320:180:out_range=tv,setparams=color_primaries=bt709:color_trc=bt709:colorspace=bt709',
        '-c:v','libsvtav1','-pix_fmt','yuv420p','-b:v','1100k','-g','25','-preset','8',
        '-c:a','aac','-ac','2','-ar','48000','-b:a','192k','-svtav1-params','scm=0',
        '-flags:v','-global_header','-bsf:v','extract_extradata','-f','tee','[f=mp4:movflags=+faststart]review.mp4');
    encode('-i','review.mp4','-c:v','libx264','-threads','2','-bf','0','-c:a','copy','view.mp4');
    const file=readFileSync(fixture('review.mp4')),good=file.toString('base64');
    // Change one byte in the generated av1C sequence, leaving every sample intact.
    const at=file.indexOf('av1C');
    assert(at>=4 && file.lastIndexOf('av1C')===at && at<file.indexOf('mdat'));
    const end=at-4+file.readUInt32BE(at-4);
    assert(end>at+14 && end<=file.indexOf('mdat'));
    file[end-5]^=4;
    const view=readFileSync(fixture('view.mp4')).toString('base64');
    await p.addInitScript(({good,bad,view})=>{
        const part=(name,base64)=>({name,mime:'video/mp4',size:atob(base64).length,base64,modified:Date.now()});
        window.sent=[];
        window.webkit={messageHandlers:{videoBenchCapture:{async postMessage(msg) {
            if(msg.op==='modelAvailability') return 'unsupported';
            if(msg.op==='deliveryCapabilities') return {encoders:['libx264','libsvtav1','aac'],
                pixelFormats:{libx264:['yuv420p'],libsvtav1:['yuv420p']},...(window.legacy?{}:{av1Review:true})};
            if(['encodeAV1ReviewToB','encodeDeliveryToB'].includes(msg.op)) {
                window.sent.push(msg);
                return {...part('Result (AV1 playback).mp4',view),original:part('Result.mp4',window.stale?bad:good)};
            }
            if(msg.source==='delivery'||msg.op==='cancelEncode') window.sent.push(msg);
            return true;
        }}}};
    },{good,bad:file.toString('base64'),view});
    const q=id=>p.locator('#'+id),review=q('delivery-av1-review'),toB=q('delivery-to-b');
    const feedback=q('delivery-feedback'),fps=q('out-fps');
    const ops=()=>p.evaluate(()=>window.sent.map(m=>m.op));
    async function open(legacy) {
        await p.reload();
        await p.evaluate(old=>window.legacy=old,legacy);
        await q('options-open').click();
        await q('auto-preview').uncheck();
        await q('auto-vmaf').evaluate(el=>{el.checked=false;el.dispatchEvent(new Event('change'))});
        await q('options-close').click();
        await q('a').setInputFiles(fixture('source.mp4'));
        await q('b').setInputFiles(fixture('b.mp4'));
        await q('encoder-open').click();
        await advanced(p);
        await q('delivery-preset').selectOption({label:'MP4 · AV1'});
        await q('out-size').selectOption('custom');
        await q('out-width').fill('320');
        await q('out-height').fill('180');
        await q('out-bitrate').fill('1100');
        for(const id of ['coding','picture']) {
            const panel=q('delivery-'+id);
            if(!await panel.evaluate(el=>el.open)) await panel.locator('summary').click();
        }
        await q('out-gop').fill('25');
        await q('out-avSpeed').fill('8');
        await q('out-range').selectOption('limited');
        await q('out-color').selectOption('bt709');
        await fps.selectOption('source');
        assert(await review.isDisabled()||await review.isHidden());
        await fps.selectOption('25');
        if(!legacy) {
            await review.check();
            await q('out-size').selectOption('3840x2160');
            assert(await review.isDisabled() && !await review.isChecked());
            await q('out-size').selectOption('custom');
            await q('out-width').fill('320');
            await q('out-height').fill('180');
            assert(await review.isEnabled());
        }
        assert(await toB.isEnabled());
        assert(!await review.isChecked());
    }
    for(const legacy of [true,false]) {
        await open(legacy);
        if(legacy) assert(await review.isDisabled()||await review.isHidden());
        else assert(await review.isVisible() && await review.isEnabled());
        await toB.click();
        await feedback.filter({hasText:'Ready in B'}).waitFor();
        assert.deepEqual(await ops(),['encodeDeliveryToB','select']);
        // Finish reading the selected playback file before the next
        // simulated app launch. A reload interrupts WebKit's Blob reads.
        await q('format-b').filter({hasText:'320×180'}).waitFor({state:'attached'});
    }
    await open(false);
    await review.check();
    await p.evaluate(()=>window.stale=true);
    await toB.click();
    await feedback.filter({hasText:/B is unchanged|Ready in B/}).waitFor();
    assert.match(await feedback.textContent(),/sequence differs.*B is unchanged/);
    assert.deepEqual(await ops(),['encodeAV1ReviewToB','cancelEncode']);
    assert.equal(await q('name-a').textContent(),'source.mp4');
    assert.equal(await q('name-b').textContent(),'b.mp4');
    await p.evaluate(()=>{
        window.stale=false;
        // Inspect the original offered for download without saving anything to disk.
        const make=URL.createObjectURL,files=new Map();
        URL.createObjectURL=file=>{
            const url=make.call(URL,file);
            files.set(url,file);
            return url;
        };
        document.addEventListener('click',event=>{
            if(!event.target.download) return;
            event.preventDefault();
            window.downloadName=event.target.download;
            window.download=files.get(event.target.href);
        },true);
    });
    await review.check();
    await toB.click();
    await feedback.filter({hasText:'Ready in B'}).waitFor();
    assert.deepEqual(await ops(),['encodeAV1ReviewToB','cancelEncode','encodeAV1ReviewToB','select']);
    assert.equal(await p.evaluate(()=>window.sent[2].settings.fps),'25');
    assert.equal(await q('name-a').textContent(),'source.mp4');
    assert.equal(await q('name-b').textContent(),'Result (AV1 playback).mp4');
    await q('encoder-view').getByRole('button',{name:'Save AV1 MP4'}).click();
    assert.equal(await p.evaluate(()=>window.downloadName),'Result.mp4');
    const saved=await p.evaluate(()=>new Promise(resolve=>{
        const reader=new FileReader();
        reader.onload=()=>resolve(reader.result.split(',')[1]);
        reader.readAsDataURL(window.download);
    }));
    assert.equal(saved,good);
    await q('encoder-close').click();
    await q('tab-vmaf').click();
    await q('vmaf-inspect').click();
    const original=q('vmaf-av1-review');
    assert(await original.isVisible());
    assert.match(await original.innerText(),/original AV1 MP4.*H\.264 copy/);
    assert.equal(await q('vmaf-run').getAttribute('aria-describedby'),'vmaf-av1-review');
    await q('vmaf-close').click();
    await q('eject-b').click();
    assert(await original.evaluate(el=>el.hidden));
    assert.equal(await q('vmaf-run').getAttribute('aria-describedby'),null);
    console.log('PASS Mac AV1 review opt-in, legacy defaults, stale header refusal and exact original save');
},'video');
