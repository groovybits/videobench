// SPDX-License-Identifier: LGPL-2.1-or-later
// node tests/ui/browser-hevc.cjs  (repeat with VIDEOBENCH_WEBKIT=1)
// Generated files and intercepted static player requests only. No local server.
'use strict';
const assert=require('node:assert/strict');
const {execFileSync}=require('node:child_process');
const {mkdtempSync,readFileSync,rmSync}=require('node:fs');
const {tmpdir}=require('node:os');
const {join}=require('node:path');
const {chromium,webkit}=require('playwright');
const apple=process.env.VIDEOBENCH_WEBKIT==='1';
const ff=(...args)=>execFileSync('ffmpeg',['-nostdin','-v','error','-n','-xerror','-threads','2',...args],{timeout:30000});
const probe=(file,...args)=>JSON.parse(execFileSync('ffprobe',['-v','error','-of','json',...args,file],{timeout:30000}));
const packets=file=>probe(file,'-select_streams','a:0','-show_data_hash','sha256',
    '-show_entries','packet=pts_time,duration_time,size,data_hash:packet_side_data=skip_samples,discard_padding').packets;
const pcm=file=>ff('-i',file,'-map','0:a:0','-f','s16le','pipe:1');

// Set VIDEOBENCH_HEVC_HD=1 for a second encode of a 44.1 kHz clip.
const hd=process.env.VIDEOBENCH_HEVC_HD==='1';
// VIDEOBENCH_HEVC_REORDER=1 exercises presentation offsets and an AVC export after HEVC.
const reordered=process.env.VIDEOBENCH_HEVC_REORDER==='1';
const {w,h,fps,seconds,hz}=hd ? {w:1280,h:720,fps:30,seconds:4,hz:44100} :
    {w:320,h:192,fps:24,seconds:1,hz:48000};

function verify(source,copy,hevc=true) {
    const {streams,format}=probe(copy,'-show_streams','-show_format');
    assert.match(format.format_name,/\bmp4\b/);
    assert.deepEqual(streams.map(s=>s.codec_name),[hevc?'hevc':'h264','aac']);
    const [video,audio]=streams;
    assert.deepEqual([video.width,video.height,video.pix_fmt],[w,h,'yuv420p']);
    if (hevc) assert.equal(video.profile,'Main');
    assert.deepEqual([video.codec_tag_string,video.color_range,video.color_primaries,video.color_transfer,video.color_space],
        [hevc?'hvc1':'avc1','tv','bt709','bt709','bt709']);
    assert.deepEqual([audio.sample_rate,audio.channels,audio.tags?.language],[String(hz),2,'spa']);
    ff('-i',copy,'-map','0:v:0','-map','0:a:0','-f','null','-');
    if (hevc) {
        const elementary=copy+'.hevc';
        ff('-i',copy,'-map','0:v:0','-c:v','copy','-bsf:v','hevc_mp4toannexb','-f','hevc',elementary);
        const [raw]=probe(elementary,'-show_entries','stream=color_range,color_transfer,color_primaries,color_space').streams;
        console.log('HEVC elementary color declarations',raw);
        assert.equal(raw.color_range,'tv');
        for (const tag of ['color_transfer','color_primaries','color_space'])
            assert(!raw[tag] || raw[tag]==='bt709','Elementary '+tag+' contradicts BT.709');
    }
    const {frames}=probe(copy,'-select_streams','v:0','-show_entries','frame=pts_time');
    assert.equal(frames.length,fps*seconds);
    frames.forEach(({pts_time},i)=>assert(Math.abs(Number(pts_time)-i/fps)<1e-6,'Unexpected PTS at picture '+i));
    assert.equal(Number(video.duration),seconds);
    const original=packets(source);
    assert(original.length>1 && original.every(p=>/^SHA256:[a-f0-9]{64}$/.test(p.data_hash)));
    assert.deepEqual(packets(copy),original,'AAC payloads, clock or trim changed');
    const sound=pcm(source);
    assert(sound.length>=hz*seconds*2*2 && sound.some(byte=>byte!==0));
    assert(pcm(copy).equals(sound),'Decoded stereo audio changed');
    console.log('PASS saved B',video.codec_tag_string,video.profile,frames.length,'pictures,',w+'×'+h,'BT.709,',fps,'fps,',
        original.length,'original AAC packets, timestamps, trims, spa and stereo PCM');
}

async function exercise(page,folder) {
    const source=join(folder,'master.mp4'), old=join(folder,'previous.mp4');
    ff('-f','lavfi','-i','testsrc2=size='+w+'x'+h+':rate='+fps+':duration='+seconds+','+
        'setparams=range=limited:color_primaries=bt709:color_trc=bt709:colorspace=bt709',
        '-f','lavfi','-i','aevalsrc=0.1*sin(2*PI*440*t)|0.1*sin(2*PI*880*t):s='+hz+':d='+seconds,
        '-c:v','libx264','-threads:v','2','-bf',reordered?'3':'0','-pix_fmt','yuv420p','-color_range','tv',
        '-colorspace','bt709','-color_primaries','bt709','-color_trc','bt709',
        '-c:a','aac','-metadata:s:a:0','language=spa',source);
    ff('-i',source,'-an','-c:v','copy',old);
    const [input]=probe(source,'-select_streams','v:0','-show_streams').streams;
    assert.deepEqual([input.color_range,input.color_primaries,input.color_transfer,input.color_space],
        ['tv','bt709','bt709','bt709'],'Generated master is missing BT.709 tags');
    if (reordered) {
        const video=probe(source,'-select_streams','v:0','-show_entries','packet=pts,dts').packets;
        assert(video.some((p,i)=>i>0 && Number(p.pts)<Number(video[i-1].pts)),'Need non-monotonic input PTS in decode order');
        assert(video[0].dts<0 && video[0].pts===0);
        console.log('AVC input in decode order',video.slice(0,5));
    }
    const master=readFileSync(source);
    const q=id=>page.locator('#'+id), preset=q('delivery-preset'), run=q('delivery-to-b');
    const save=q('encoder-view').getByRole('button',{name:/^Save (?:HEVC )?MP4$/});
    const auto=['auto-preview','auto-audio','auto-vmaf','auto-mux','auto-ai'];
    async function manual() {
        for (const id of auto) assert(!await q(id).isChecked(),id+' must stay off');
    }
    await q('options-open').click();
    for (const id of auto) await q(id).uncheck();
    // A new B can turn the score default on. Record an explicit off choice even
    // when the initially empty player has already left this checkbox unchecked.
    await q('auto-vmaf').dispatchEvent('change');
    await q('options-close').click();
    await manual();
    await q('a').setInputFiles(source);
    await q('b').setInputFiles(old);
    await manual();
    await q('encoder-open').click();
    await q('delivery-mode').click();
    assert.equal(await q('out-codec').inputValue(),'h264','HEVC must be opt-in');
    const label=await preset.locator('option[value="16"]').allTextContents();
    for (const word of [/HEVC/i,/MP4/i,/8.bit/i]) assert.match(label.join(''),word,'Missing HEVC 8-bit MP4 preset 16');

    async function previous() {
        assert.equal(await q('name-a').textContent(),'master.mp4');
        assert.equal(await q('name-b').textContent(),'previous.mp4');
        assert(await save.isHidden());
        assert(readFileSync(source).equals(master));
        await manual();
    }
    async function preflight() {
        const state=q('encoder-preflight:is([data-state=ready],[data-state=blocked])');
        await state.waitFor({timeout:12000}).catch(async e=>{
            throw Error(await q('delivery-b-help').textContent()+' '+await q('encoder-preflight').textContent(),{cause:e});
        });
        const blocked=await state.getAttribute('data-state')==='blocked';
        assert.equal(await run.isDisabled(),blocked,await state.textContent());
        return blocked?await state.innerText():'';
    }
    await page.setViewportSize({width:320,height:760});
    async function narrow(...ids) {
        for (const id of ids) {
            const item=q(id);
            assert(await item.isVisible(),id+' hidden at 320px');
            const fits=await item.evaluate(el=>{
                const rect=el.getBoundingClientRect();
                return rect.left>=-1 && rect.right<=innerWidth+1 && el.scrollWidth<=el.clientWidth+1;
            });
            assert(fits,id+' overflows at 320px');
        }
    }
    // The existing 10-bit FFmpeg preset must not be silently downgraded.
    await preset.selectOption('3');
    assert(await run.isDisabled());
    assert.match(await q('delivery-b-help').innerText(),/10-bit/);
    await previous();
    const available=await page.evaluate(()=>{
        if (!window.VideoEncoder?.isConfigSupported) return false;
        const support=VideoEncoder.isConfigSupported.bind(VideoEncoder);
        window.hevcProbe={deny:true,denied:0,real:0,accepted:0};
        VideoEncoder.isConfigSupported=async config=>{
            if (!/^(hvc1|hev1)\./i.test(config.codec)) return support(config);
            const probe=window.hevcProbe;
            if (probe.deny) {probe.denied++;return {supported:false};}
            probe.real++;
            const answer=await support(config);
            if (answer.supported) probe.accepted++;
            return answer;
        };
        return true;
    });
    await preset.selectOption('16');
    const settings={codec:'hevc',container:'mp4',pixel:'yuv420p',size:'source',fps:'source',audio:'aac'};
    for (const [key,value] of Object.entries(settings)) assert.equal(await q('out-'+key).inputValue(),value,key);
    const refusal=await preflight();
    await narrow('encoder-preflight','delivery-b-help','delivery-to-b');
    assert.match(refusal,available?/HEVC|H\.265/i:/WebCodecs/i);
    await previous();
    if (!available) return console.log('UNAVAILABLE WebCodecs, previous B preserved.',refusal);
    assert(await page.evaluate(()=>window.hevcProbe.denied>0),'No HEVC capability check. '+refusal);
    console.log('PASS simulated HEVC refusal, no fallback or change to either deck');

    async function switchToAVC() {
        await narrow('delivery-adjust');
        assert.equal(await q('delivery-adjust').innerText(),'Switch to H.264');
        await q('delivery-adjust').click();
        assert.equal(await q('out-codec').inputValue(),'h264');
        assert.equal(await q('out-size').inputValue(),'source');
        assert.equal(await q('out-audio').inputValue(),'aac');
        assert.equal(await q('out-bitrate').inputValue(),'4000');
        await previous();
    }
    // Change only the codec to prove an AVC preflight cannot authorize HEVC.
    await page.evaluate(()=>window.hevcProbe.deny=false);
    await switchToAVC();
    assert.equal(await preflight(),'','H.264 control must remain available');
    await preset.selectOption('16');
    const blocked=await preflight();
    const {real,accepted}=await page.evaluate(()=>window.hevcProbe);
    assert(real>0,'Reused H.264 capability for HEVC');
    const feedback=q('delivery-feedback');
    async function saveAVC(latest) {
        if (await q('delivery-adjust').isVisible()) await switchToAVC();
        else await q('out-codec').selectOption('h264');
        assert.equal(await preflight(),'','H.264 must remain available');
        await run.click();
        await feedback.filter({hasText:/Ready in B/}).waitFor({timeout:40000});
        const details=await q('encoder-view').locator('.encoder-check').textContent();
        assert.match(details,/H\.264 MP4/);
        assert.doesNotMatch(details,/HEVC|hvc1/i);
        const [avc]=await Promise.all([page.waitForEvent('download'),save.click()]);
        const reverted=join(folder,'back-to-avc.mp4');
        await avc.saveAs(reverted);
        assert.notEqual(avc.suggestedFilename(),latest);
        latest=avc.suggestedFilename();
        assert.equal(await q('name-b').textContent(),latest);
        assert.equal(await q('name-a').textContent(),'master.mp4');
        assert(readFileSync(source).equals(master));
        verify(source,reverted,false);
        await manual();
        console.log('PASS H.264 export after HEVC choice from reordered AVC');
        return latest;
    }
    if (blocked) {
        assert.match(blocked,/HEVC|H\.265/i);
        if (accepted) assert.match(blocked,/limited-range BT\.709 color/);
        await previous();
        await narrow('encoder-preflight','delivery-b-help','delivery-to-b');
        console.log('UNAVAILABLE HEVC on this engine, previous B preserved.',blocked);
        if (reordered) await saveAVC('previous.mp4');
        return;
    }
    assert(accepted>0);
    assert.match(await q('delivery-b-help').innerText(),/HEVC|H\.265/i);
    await previous();
    assert.match(await q('delivery-reopen').innerText(),/HEVC Main.*BT.709/);
    await narrow('encoder-preflight','delivery-b-help','delivery-to-b');
    console.log('PASS 320px controls, 10-bit refusal, AVC preflight and HEVC recheck');
    if (reordered) {
        // Keep both real codecs. Change only the encoder's returned metadata.
        await page.evaluate(()=>{
            window.outputTest={mode:'range',configs:0};
            window.VideoEncoder=new Proxy(VideoEncoder,{
                construct(Encoder,[init]) {
                    return new Encoder({...init,output(chunk,metadata) {
                        const cfg=metadata?.decoderConfig;
                        const t=window.outputTest;
                        if (cfg && t.mode) {
                            t.configs++;
                            if (t.mode==='range') cfg.colorSpace={primaries:'bt709',transfer:'bt709',matrix:'bt709',fullRange:true};
                            if (t.mode==='sps') {
                                // Append a second, four-byte SPS declaring Main but no dimensions or bit depths.
                                const old=new Uint8Array(cfg.description), changed=new Uint8Array(old.length+9);
                                changed.set(old);
                                changed[22]++;
                                changed.set([161,0,1,0,4,66,1,1,1],old.length);
                                cfg.description=changed.buffer;
                            }
                        }
                        init.output(chunk,metadata);
                    }});
                }
            });
        });
        await run.click();
        await feedback.filter({hasText:/\S/,hasNotText:/Preparing a browser copy/}).waitFor({timeout:35000});
        assert(await page.evaluate(()=>window.outputTest.configs>0));
        assert.match(await feedback.innerText(),/limited-range BT\.709 color/);
        await previous();
        console.log('PASS rejected contradictory HEVC output range before replacing either deck');
        await page.evaluate(()=>window.outputTest.mode='sps');
        await run.click();
        await feedback.filter({hasText:/HEVC Main headers|Ready in B/}).waitFor({timeout:35000});
        assert.match(await feedback.innerText(),/HEVC Main headers/);
        await previous();
        await page.evaluate(()=>window.outputTest.mode='');
        console.log('PASS rejected an incomplete second HEVC sequence header');
    }
    await run.click();
    await feedback.filter({hasText:/\S/,hasNotText:/Preparing a browser copy/}).waitFor({timeout:35000});
    assert.match(await feedback.innerText(),/Ready in B/);
    const receipt=await q('encoder-view').locator('.encoder-check').textContent();
    assert.match(receipt,/HEVC|H\.265/i);
    assert.match(receipt,/AAC passthrough/i);
    const [download]=await Promise.all([page.waitForEvent('download'),save.click()]);
    const copy=join(folder,'saved.mp4');
    await download.saveAs(copy);
    assert.equal(await q('name-b').textContent(),download.suggestedFilename());
    assert.notEqual(download.suggestedFilename(),'previous.mp4');
    assert.equal(await q('name-a').textContent(),'master.mp4');
    assert(readFileSync(source).equals(master));
    await manual();
    verify(source,copy);
    let latest=download.suggestedFilename();
    if (hd) {
        assert.equal(await q('out-bitrate').inputValue(),'4000');
        await q('out-bitrate').fill('1530');
        await q('out-bitrate').press('Tab');
        assert.equal(await preflight(),'');
        await run.click();
        await feedback.filter({hasText:/Ready in B/}).waitFor({timeout:40000});
        const [repeat]=await Promise.all([page.waitForEvent('download'),save.click()]);
        const copy2=join(folder,'second.mp4');
        await repeat.saveAs(copy2);
        assert.notEqual(repeat.suggestedFilename(),download.suggestedFilename());
        assert.equal(await q('name-b').textContent(),repeat.suggestedFilename());
        assert.equal(await q('name-a').textContent(),'master.mp4');
        assert(readFileSync(source).equals(master));
        assert(!readFileSync(copy).equals(readFileSync(copy2)));
        verify(source,copy2);
        await manual();
        latest=repeat.suggestedFilename();
        console.log('PASS second HEVC encode with changed bitrate, saved audio and original preserved.');
    }

    if (reordered) latest=await saveAVC(latest);

    // A quarter-turn needs the local decoder, even with correct color tags.
    const rotated=join(folder,'rotate.mp4');
    ff('-display_rotation','90','-i',source,'-c','copy',rotated);
    await q('encoder-close').click();
    await q('a').setInputFiles(rotated);
    await q('encoder-open').click();
    if (await preset.isHidden()) await q('delivery-mode').click();
    await preset.selectOption('16');
    assert.match(await preflight(),/display transform/);
    assert.equal(await q('name-b').textContent(),latest);
    assert(await save.isHidden());
    await manual();
    console.log('PASS rotation limitation shown before encoding');

    // A ready capability from the tagged master cannot authorize an untagged replacement.
    const untagged=join(folder,'untagged.mp4');
    ff('-f','lavfi','-i','testsrc2=size=320x192:rate=24:duration=1',
        '-c:v','libx264','-threads:v','2','-bf','0','-pix_fmt','yuv420p',untagged);
    assert(!readFileSync(untagged).includes(Buffer.from('colrnclx')),'Expected an untagged control');
    await q('encoder-close').click();
    await q('a').setInputFiles(untagged);
    await q('encoder-open').click();
    if (await preset.isHidden()) await q('delivery-mode').click();
    await preset.selectOption('16');
    assert.match(await preflight(),/limited-range BT.709/);
    assert.equal(await q('name-a').textContent(),'untagged.mp4');
    assert.equal(await q('name-b').textContent(),latest);
    assert(await save.isHidden());
    await manual();
    console.log('PASS untagged source blocked after replacement, saved B preserved');
}

async function run() {
    const folder=mkdtempSync(join(tmpdir(),'browser-hevc-'));
    let browser;
    try {
        browser=apple?await webkit.launch({executablePath:process.env.WEBKIT_PATH}):
            await chromium.launch({executablePath:process.env.CHROME_PATH,args:['--disable-background-networking',
                '--mute-audio','--disable-extensions','--host-resolver-rules=MAP * ~NOTFOUND']});
        console.log(browser.browserType().name(),browser.version());
        const page=await browser.newPage({viewport:apple?{width:390,height:844}:{width:1360,height:960},
            isMobile:apple,hasTouch:apple,serviceWorkers:'block'});
        const issues=[];
        page.on('pageerror',e=>issues.push(e.message));
        page.setDefaultTimeout(10000);
        await page.addInitScript(()=>{
            const send=Worker.prototype.postMessage;
            window.decoderJobs={encode:0,next:0,denied:0};
            Worker.prototype.postMessage=function(data,...args){
                if (Object.keys(data).length!==1 || !(data.encode instanceof File || data.next===true)) {
                    window.decoderJobs.denied++;
                    throw Error('Only local picture decoding is allowed.');
                }
                window.decoderJobs[data.encode?'encode':'next']++;
                return send.call(this,data,...args);
            };
        });
        // Same isolated static player as record-playback.cjs. No analysis workers.
        await page.context().route('**/*',route=>{
            const url=new URL(route.request().url());
            if (url.protocol==='blob:') return route.continue();
            if (url.origin!=='https://fixture.invalid' || route.request().method()!=='GET' ||
                (url.pathname!=='/videobench/engine/decoder.wasm' &&
                 !/^\/videobench\/(?:engine\/)?[a-zA-Z0-9_-]+\.(?:html|css|js|webp)$/.test(url.pathname))) return route.abort();
            if (/\/engine\/worker\.js$/.test(url.pathname)) {
                issues.push('Unexpected worker '+url.pathname);
                return route.abort();
            }
            return route.fulfill({path:join(__dirname,'../../lab',url.pathname)});
        });
        await page.goto('https://fixture.invalid/videobench/index.html');
        await exercise(page,folder);
        const jobs=await page.evaluate(()=>window.decoderJobs);
        console.log('Local decoder messages',jobs);
        assert.equal(jobs.denied,0);
        assert.deepEqual(issues,[]);
    } finally {
        try {await browser?.close();}
        finally {rmSync(folder,{recursive:true,force:true});}
    }
}
run().catch(error=>{console.error(error);process.exitCode=1;});
