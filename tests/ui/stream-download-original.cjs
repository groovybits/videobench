// Exercise AV1 review with the real player, generated media and a simulated Mac bridge.
// Requires FFmpeg with libsvtav1, libx264, AAC, tee and extract_extradata.
const assert=require('node:assert/strict');
const {execFileSync}=require('node:child_process');
const {readFileSync}=require('node:fs');
const {randomUUID}=require('node:crypto');
const {advanced}=require('./encoder-panels.cjs');

require('./local-player.cjs')(async(p,fixture)=>{
    await p.setViewportSize({width:390,height:844});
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
    const saved={name:'output.mp4',size:file.length,modified:Date.now(),token:randomUUID(),
        videoCodec:'av1',audioCodec:'aac',width:320,height:180,duration:2};
    await p.addInitScript(({good,bad,view,saved})=>{
        const part=(name,base64)=>({name,mime:'video/mp4',size:atob(base64).length,base64,modified:Date.now()});
        window.sent=[];
        window.webkit={messageHandlers:{videoBenchCapture:{async postMessage(msg) {
            if(msg.op==='modelAvailability') return 'unsupported';
            if(msg.op==='encodeDeliveryFromB'){
                (window.fromB??=[]).push(msg);
                if(window.expired)return {stalePickedAV1:true};
                return {file:'output.mp4',folder:'Generated',files:1};
            }
            if(msg.op==='deliveryCapabilities') return {deliveryFromB:true,originalFileBVersion:1,
                deliveryFromPickedAV1:!!window.pickerEnabled,
                deliveryFromAV1Original:!window.noOriginal,encoders:['libx264','libsvtav1','aac'],
                pixelFormats:{libx264:['yuv420p'],libsvtav1:['yuv420p']},...(window.legacy?{}:{av1Review:true}),
                ...(window.saveReview?{av1ReviewFileB:true}:{})};
            if(['encodeDeliveryFileB','encodeAV1ReviewFileB'].includes(msg.op)) {
                window.sent.push(msg);
                if(msg.op==='encodeDeliveryFileB')return null;
                if(window.late)await new Promise(resolve=>window.finish=resolve);
                return {folder:'VideoBench Delivery',file:saved.name,files:1,av1Review:true,savedB:saved,...window.reply};
            }
            if(msg.op==='selectSavedB') {
                window.sent.push(msg);
                return msg.token===(window.reply?.savedB || saved).token && !window.refuse;
            }
            if(msg.op==='verifySavedBPicture') {
                window.sent.push(msg);
                return msg.token===saved.token && msg.name===saved.name && msg.modified===saved.modified && msg.size===saved.size;
            }
            if(msg.op==='select' && msg.side==='b' && !msg.source){
                if(window.next==='wait')return await new Promise(resolve=>{window.finishGrant=resolve;});
                if(window.next==='deny')return false;
                if(window.picked && msg.name?.endsWith(' (AV1 playback).mp4'))
                    return {selected:true,pickedAV1:window.picked};
            }
            if(msg.op==='vmaf') {
                window.sent.push(msg);
                throw Error('Stopped at native request');
            }
            if(['encodeAV1ReviewToB','encodeDeliveryToB'].includes(msg.op)) {
                window.sent.push(msg);
                return {...part('Result (AV1 playback).mp4',view),original:part('Result.mp4',window.stale?bad:good)};
            }
            if(msg.source==='delivery'||msg.op==='cancelEncode') window.sent.push(msg);
            return true;
        }}}};
    },{good,bad:file.toString('base64'),view,saved});
    const q=id=>p.locator('#'+id),review=q('delivery-av1-review'),toB=q('delivery-to-b');
    const feedback=q('delivery-feedback'),fps=q('out-fps');
    const ops=()=>p.evaluate(()=>window.sent.map(m=>m.op));
    async function open(legacy,defaultScore=false) {
        await p.reload();
        await p.evaluate(old=>window.legacy=old,legacy);
        await q('options-open').click();
        await q('auto-preview').uncheck();
        if (!defaultScore) await q('auto-vmaf').evaluate(el=>{el.checked=false;el.dispatchEvent(new Event('change'))});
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

    await open(false);
    await review.check();
    assert.match(await q('delivery-b-help').innerText(),/Keep the previous B/);
    await toB.click();
    await feedback.filter({hasText:'Ready in B'}).waitFor({timeout:12000});
    assert.deepEqual(await ops(),['encodeAV1ReviewToB','select']);
    await q('encoder-close').click();
    const button=q('stream-download'),note=q('stream-download-note');
    const inspect=async()=>{
        await q('format-b').filter({hasText:'H.264'}).click();
        await q('format-view[open]').waitFor();
    };
    let writes=0;
    p.on('download',()=>writes++);
    const save=async(name,bytes)=>{
        const [dl]=await Promise.all([p.waitForEvent('download'),button.click()]);
        assert.equal(dl.suggestedFilename(),name);
        assert.equal(readFileSync(await dl.path()).toString('base64'),bytes);
    };
    const prior=await p.evaluate(()=>window.sent[1].before);
    assert.equal(prior.length,1);
    assert.equal(prior[0].name,'b.mp4');
    assert.equal(prior[0].size,readFileSync(fixture('b.mp4')).length);
    const take=q('variant');
    assert.equal(await take.locator('option').count(),2);
    assert.equal(await take.inputValue(),'1');
    await q('start-b').evaluate(el=>{el.value='1.25';el.dispatchEvent(new Event('input',{bubbles:true}));});
    // A refusal must keep the active AV1 view, cue and original download.
    await p.evaluate(()=>window.next='deny');
    await take.selectOption('0');
    await q('status').filter({hasText:'Could not reopen this take'}).waitFor({state:'attached'});
    assert.equal(await take.inputValue(),'1');
    assert.equal(await q('start-b').inputValue(),'1.25');
    assert.equal(writes,0);
    await p.evaluate(()=>window.next='approved');
    await take.selectOption('0');
    await q('name-b').filter({hasText:'b.mp4'}).waitFor({state:'attached'});
    await inspect();
    assert.doesNotMatch(await note.innerText(),/AV1 original/i);
    await save('b.mp4',readFileSync(fixture('b.mp4')).toString('base64'));
    await q('format-close').click();
    await take.selectOption('1');
    await q('name-b').filter({hasText:'Result (AV1 playback).mp4'}).waitFor({state:'attached'});
    assert.equal(await q('start-b').inputValue(),'1.25');
    await inspect();
    console.log('AV1 review after ENC',await button.isEnabled(),await note.innerText());
    const eligible=await button.isEnabled();
    if(eligible){
        assert.match(await note.innerText(),/AV1 original/i);
        await save('Result.mp4',good);
    }
    await q('format-close').click();
    // Re-export only from the checked original, even after a prior recall.
    await q('encoder-open-b').click();
    await q('encoder-from').selectOption('b');
    await advanced(p);
    await q('delivery-preset').selectOption('0');
    await q('out-fps').selectOption('25');
    assert.match(await q('delivery-reopen').innerText(),/AV1 original/);
    assert.match(await q('delivery-render').getAttribute('aria-describedby'),/delivery-reopen/);
    assert(await q('delivery-to-b').isHidden());
    assert(await q('delivery-file-b').isHidden());
    assert.equal(await q('delivery-command').inputValue(),'');
    await q('delivery-mac-tracks').filter({hasText:'Audio 0'}).waitFor();
    await q('delivery-render').click();
    await feedback.filter({hasText:'Saved output.mp4'}).waitFor();
    const jobs=await p.evaluate(()=>window.fromB);
    assert.equal(jobs.length,1);
    const [job]=jobs;
    assert.equal(job.source.name,'Result (AV1 playback).mp4');
    assert.equal(job.source.size,Buffer.from(view,'base64').length);
    assert.equal(job.original.name,'Result.mp4');
    assert.equal(job.original.size,Buffer.from(good,'base64').length);
    assert.equal(job.settings.codec,'h264');
    assert.equal(job.settings.fps,'25');
    await q('encoder-close').click();
    assert.equal(await take.inputValue(),'1');
    assert.equal(await q('start-b').inputValue(),'1.25');
    assert.equal(await q('name-a').textContent(),'source.mp4');
    assert.equal(await q('name-b').textContent(),job.source.name);
    assert.equal(writes,2);
    console.log('PASS B to folder requests the bound AV1 original and retains both decks.');
    const replace=async mode=>{
        await p.evaluate(m=>window.next=m,mode);
        await q('b').setInputFiles({name:'same.mp4',mimeType:'video/mp4',buffer:Buffer.from(view,'base64')});
        await inspect();
        console.log(mode,await button.isEnabled(),await note.innerText());
        return button.isDisabled();
    };
    const pending=await replace('wait');
    await p.waitForFunction(()=>!!window.finishGrant);
    const denied=await replace('deny');
    await p.evaluate(()=>window.finishGrant(true));
    const after=await button.isDisabled();
    console.log('late grant after replacement',!after,await note.innerText());
    assert.deepEqual([eligible,pending,denied,after],[true,true,true,true]);
    assert.match(await note.innerText(),/choose|permission|access/i);
    assert.equal(writes,2);
    await replace('approved');
    await save('same.mp4',view);
    assert.equal(writes,3);
    await q('format-close').click();
    await q('b').setInputFiles({name:'Result (AV1 playback).mp4',mimeType:'video/mp4',buffer:Buffer.from(view,'base64')});
    await inspect();
    assert(await button.isDisabled());
    assert.match(await note.innerText(),/playback copy/i);
    assert.equal(writes,3);
    await q('format-close').click();
    await q('encoder-open-b').click();
    await q('encoder-from').selectOption('b');
    assert(await q('delivery-mode').isHidden());
    assert(await q('delivery-render').isHidden());
    await q('delivery-render').evaluate(el=>el.onclick());
    assert.equal(await p.evaluate(()=>window.fromB.length),1);
    // A general B export capability alone cannot select a playback copy.
    await open(false);
    await p.evaluate(()=>window.noOriginal=true);
    await q('delivery-recheck').click();
    await review.check();
    await toB.click();
    await feedback.filter({hasText:'Ready in B'}).waitFor({timeout:12000});
    await q('encoder-close').click();
    await q('encoder-open-b').click();
    await q('encoder-from').selectOption('b');
    assert(await q('delivery-mode').isHidden());
    assert(await q('delivery-render').isHidden());
    await q('delivery-render').evaluate(el=>el.onclick());
    assert.deepEqual(await p.evaluate(()=>window.fromB||[]),[]);
    assert.equal(writes,3);
    await q('encoder-view').getByText(/Folder export needs a checked AV1 original/).waitFor();
    await open(false);
    // Ordinary AV1 without the Review check has no verified folder grant.
    await toB.click();
    await feedback.filter({hasText:'Ready in B'}).waitFor({timeout:12000});
    await q('encoder-close').click();
    await q('encoder-open-b').click();
    await q('encoder-from').selectOption('b');
    assert(await q('delivery-mode').isHidden());
    await q('delivery-render').evaluate(el=>el.onclick());
    assert.deepEqual(await p.evaluate(()=>window.fromB||[]),[]);
    console.log('PASS unbound playback and missing original export capability stay unavailable.');

    // A fresh picker selection has no in-page AV1 File. Never send the
    // playback file as an ordinary movie or recreate a direct Review stamp.
    const token=randomUUID();
    const choose=async(picked,enabled)=>{
        await p.reload();
        await q('options-open').click();
        await q('auto-preview').uncheck();
        await q('options-close').click();
        await p.evaluate(([picked,enabled])=>{window.picked=picked;window.pickerEnabled=enabled},[picked,enabled]);
        await q('b').setInputFiles({name:'Selected (AV1 playback).mp4',mimeType:'video/mp4',buffer:Buffer.from(view,'base64')});
        await q('encoder-open-b').click();
    };
    await choose(token,true);
    await advanced(p);
    await q('delivery-preset').selectOption('0');
    await q('out-fps').selectOption('30');
    await q('delivery-mac-tracks').filter({hasText:'Audio 0'}).waitFor();
    assert.match(await q('delivery-reopen').innerText(),/AV1 original/);
    await q('delivery-render').click();
    await feedback.filter({hasText:'Saved output.mp4'}).waitFor();
    const [picked]=await p.evaluate(()=>window.fromB);
    assert.equal(picked.pickedAV1,token);
    assert.equal(picked.original,undefined);
    assert.equal(picked.settings.fps,'30');
    assert.equal(picked.source.name,'Selected (AV1 playback).mp4');
    await p.evaluate(()=>window.expired=true);
    await q('delivery-render').click();
    await feedback.filter({hasText:'Choose the original file on B again'}).waitFor();
    assert(await q('delivery-render').isDisabled());
    assert.match(await q('delivery-reopen').innerText(),/Choose the original file on B again/);
    await q('delivery-render').evaluate(el=>el.onclick());
    assert.equal(await p.evaluate(()=>window.fromB.length),2);
    await q('encoder-close').click();
    await p.evaluate(()=>window.picked=null);
    await q('b').setInputFiles({name:picked.source.name,mimeType:'video/mp4',buffer:Buffer.from(view,'base64')});
    await q('encoder-open-b').click();
    assert(await q('delivery-mode').isHidden());
    assert.equal(await p.evaluate(()=>window.fromB.length),2);
    for(const [receipt,enabled] of [[token,false],['bad',true]]){
        await choose(receipt,enabled);
        assert(await q('delivery-mode').isHidden());
        assert.deepEqual(await p.evaluate(()=>window.fromB || []),[]);
    }
    console.log('PASS picker original job, same-name replacement, missing capability and invalid receipt.');
    console.log('PASS AV1 original, replacement, denied and late native grants. No recreated proxy can reuse the original.');
},'video');
