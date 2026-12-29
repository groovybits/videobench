// Exercise AV1 review with the real player, generated media and a simulated Mac bridge.
// Requires FFmpeg with libsvtav1, libx264, AAC, tee and extract_extradata.
const assert=require('node:assert/strict');
const {execFileSync}=require('node:child_process');
const {readFileSync}=require('node:fs');
const {randomUUID}=require('node:crypto');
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
    const saved={name:'output.mp4',size:file.length,modified:Date.now(),token:randomUUID(),
        videoCodec:'av1',audioCodec:'aac',width:320,height:180,duration:2};
    await p.addInitScript(({good,bad,view,saved})=>{
        const part=(name,base64)=>({name,mime:'video/mp4',size:atob(base64).length,base64,modified:Date.now()});
        window.sent=[];
        window.webkit={messageHandlers:{videoBenchCapture:{async postMessage(msg) {
            if(msg.op==='modelAvailability') return 'unsupported';
            if(msg.op==='deliveryCapabilities') return {encoders:['libx264','libsvtav1','aac'],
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
    const fileB=q('delivery-file-b'),help=q('delivery-file-help');
    // A direct-review Mac without the separate save capability must never
    // silently substitute ordinary AV1 when the operator requested review.
    await review.check();
    assert(await fileB.isDisabled() && await toB.isEnabled());
    assert.match(await help.innerText(),/Uncheck review/);
    await review.uncheck();
    await fileB.click();
    await feedback.filter({hasText:'Save cancelled'}).waitFor();
    assert.deepEqual(await ops(),['encodeDeliveryFileB']);
    await p.evaluate(()=>{window.stale=true;window.sent=[];});
    await review.check();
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
    const download=await p.evaluate(()=>new Promise(resolve=>{
        const reader=new FileReader();
        reader.onload=()=>resolve(reader.result.split(',')[1]);
        reader.readAsDataURL(window.download);
    }));
    assert.equal(download,good);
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

    await open(false);
    await p.evaluate(()=>window.saveReview=true);
    await q('delivery-recheck').click();
    await review.check();
    assert(await fileB.isEnabled());
    assert.match(await help.innerText(),/256 MiB.*Playback depends/);
    assert.match(await q('delivery-b-help').innerText(),/Direct to B .*48 MiB/);
    assert.match(await fileB.getAttribute('aria-describedby'),/delivery-file-help/);
    const saveOp='encodeAV1ReviewFileB';
    // Refuse a receipt from a different path and preserve the save location
    // when publication succeeded but its statistics or file grant failed.
    for (const reply of [{av1Review:false},{file:'partial.mp4',savedB:{...saved,name:'partial.mp4'}},
                         {savedB:{...saved,width:640}},{savedB:{...saved,audioCodec:''}},
                         {savedB:{...saved,size:256*1024**2+1}},{savedB:null}]) {
        await p.evaluate(value=>{window.reply=value;window.sent=[];},reply);
        await fileB.click();
        await feedback.filter({hasText:/Saved .*VideoBench Delivery.*B is unchanged/}).waitFor();
        assert.deepEqual(await ops(),[saveOp]);
        assert.equal(await q('name-b').textContent(),'b.mp4');
    }
    await p.evaluate(()=>{window.reply={};window.sent=[];window.late=true;});
    await fileB.click();
    await p.waitForFunction(()=>!!window.finish);
    assert(await q('encoder-save-partial').isHidden());
    assert.equal(await q('encoder-stop').textContent(),'Cancel encoding');
    await q('encoder-stop').click();
    await p.evaluate(()=>{window.finish();window.finish=null;});
    await feedback.filter({hasText:/Saved .*cancelled.*B is unchanged/}).waitFor();
    assert.deepEqual(await ops(),[saveOp,'cancelEncode']);
    assert.equal(await q('name-b').textContent(),'b.mp4');
    await p.evaluate(()=>window.sent=[]);
    await fileB.click();
    await p.waitForFunction(()=>!!window.finish);
    await fps.evaluate(el=>{el.value='30';el.dispatchEvent(new Event('change',{bubbles:true}));});
    await p.evaluate(()=>{window.late=false;window.finish();});
    await feedback.filter({hasText:/Saved .*settings changed/}).waitFor();
    assert.deepEqual(await ops(),[saveOp]);
    assert.equal(await q('name-b').textContent(),'b.mp4');
    await fps.selectOption('25');
    await p.evaluate(()=>{window.sent=[];window.refuse=true;});
    await fileB.click();
    await feedback.filter({hasText:/Saved .*Could not open the saved file/}).waitFor();
    assert.deepEqual(await ops(),[saveOp,'selectSavedB']);
    assert.equal(await q('name-b').textContent(),'b.mp4');
    await p.evaluate(()=>{window.sent=[];window.refuse=false;});
    await fileB.click();
    const stats=q('saved-b-stats');
    await stats.waitFor({state:'attached'});
    assert.deepEqual(await ops(),[saveOp,'selectSavedB']);
    const command=await p.evaluate(()=>window.sent[0]);
    assert.deepEqual(Object.keys(command).sort(),['op','requestId','settings']);
    assert(Number.isSafeInteger(command.requestId));
    assert.equal(command.settings.fps,'25');
    await q('encoder-close').click();
    assert.equal(await q('name-a').textContent(),'source.mp4');
    assert.equal(await q('name-b').textContent(),saved.name);
    assert.match(await stats.innerText(),/AV1.*AAC/);
    assert.match(await stats.innerText(),/Open picture .*output.mp4/);
    // Hold playback open. The verified original can still be submitted to
    // the Mac bridge, without sending a preview or running a quality job.
    await p.evaluate(({saved,good})=>{
        const src=Object.getOwnPropertyDescriptor(HTMLMediaElement.prototype,'src');
        Object.defineProperty(HTMLMediaElement.prototype,'src',{...src,set(value){
            if(this.closest('#encoder-view') && value.startsWith('blob:')) {window.picture=this;return;}
            src.set.call(this,value);
        }});
        const load=HTMLMediaElement.prototype.load;
        HTMLMediaElement.prototype.load=function(...args){if(this!==window.picture)return load.apply(this,args);};
        const picker=document.getElementById('saved-b-picker'),transfer=new DataTransfer();
        const bytes=Uint8Array.from(atob(good),c=>c.charCodeAt(0));
        transfer.items.add(new File([bytes],saved.name,{type:'video/mp4',lastModified:saved.modified}));
        picker.files=transfer.files;
        window.pending=picker.onchange();
    },{saved,good});
    await stats.getByRole('status').filter({hasText:'original now'}).waitFor();
    assert(await p.evaluate(()=>window.picture.isConnected));
    await q('tab-vmaf').click();
    await q('vmaf-inspect').click();
    assert(await original.isHidden());
    await q('vmaf-run').click();
    await q('vmaf-state').filter({hasText:'Stopped at native request'}).waitFor();
    await p.evaluate(()=>window.pending);
    assert.deepEqual(await ops(),[saveOp,'selectSavedB','verifySavedBPicture','vmaf']);
    assert(await p.evaluate(()=>!window.picture.isConnected));
    console.log('PASS saved AV1 review capability, cancellation, stale settings, receipts, exact grant and pending preview');

    // A verified omission is different from a probe that did not report audio.
    await q('vmaf-close').click();
    await q('eject-b').click();
    await open(false);
    await p.evaluate(()=>window.saveReview=true);
    await q('delivery-recheck').click();
    await q('delivery-sound').evaluate(el=>el.open=true);
    await q('out-audio').selectOption('none');
    await review.check();
    await fileB.click();
    await feedback.filter({hasText:/Saved .*B is unchanged/}).waitFor();
    assert.deepEqual(await ops(),[saveOp]);
    encode('-i','review.mp4','-an','-c:v','copy','silent.mp4');
    const silent={...saved,size:readFileSync(fixture('silent.mp4')).length,audioCodec:'',token:randomUUID()};
    await p.evaluate(savedB=>window.reply={savedB},silent);
    await fileB.click();
    await stats.waitFor({state:'attached'});
    await q('encoder-close').click();
    assert.match(await stats.innerText(),/AV1.*No audio/);
    assert.deepEqual(await ops(),[saveOp,saveOp,'selectSavedB']);
    console.log('PASS saved review with explicit No audio and unexpected audio refusal');

    // The new Mac bridge can grant scoring without a WebKit File or picture.
    // Simulate each opt-out separately. Stop at the native scoring request.
    for (const [analyze,score] of [[true,true],[true,false],[false,true]]) {
        await open(false,score);
        await p.evaluate(savedB=>{
            window.saveReview=true;
            window.reply={savedB,recallSavedB:true};
        },{...saved,scoreOriginal:true});
        await q('delivery-recheck').click();
        await review.check();
        await q('auto-preview').evaluate((el,v)=>el.checked=v,analyze);
        await fileB.click();
        await stats.getByRole('status').filter({hasText:'saved AV1 original'}).waitFor({state:'attached'});
        assert.deepEqual(await ops(),[saveOp,'selectSavedB']);
        await q('encoder-close').click();
        if (analyze && score) {
            await p.waitForFunction(()=>window.sent.some(m=>m.op==='vmaf'));
            await q('vmaf-status').filter({hasText:'Stopped at native request'}).waitFor({state:'attached'});
        } else {
            await q('tab-vmaf').click();
            await q('vmaf-inspect').click();
            assert.deepEqual(await ops(),[saveOp,'selectSavedB']);
            assert(await q('vmaf-run').isEnabled());
            await q('vmaf-run').click();
            await q('vmaf-state').filter({hasText:'Stopped at native request'}).waitFor();
        }
        assert.deepEqual(await ops(),[saveOp,'selectSavedB','vmaf']);
    }
    console.log('PASS saved AV1 original, one automatic or manual request, both opt-outs, no picture picker');
},'video');
