// Synthetic, device-free browser recording through the real A and B tuners.
// All URL requests are intercepted locally. No server or capture grants.
// FFprobe verifies the source and encoded camera clocks independently.
// CAMERA_LONG=1 adds a real-time recording across the one-minute boundary.
const assert=require('node:assert/strict');
const {execFileSync}=require('node:child_process');
const {join,resolve,sep}=require('node:path');
const {chromium,webkit}=require('playwright');
// CAMERA_WEBKIT=1 uses WebKit's MP4 recorder for both tapes.
const apple=process.env.CAMERA_WEBKIT==='1';

async function run() {
    const browser=apple ? await webkit.launch({executablePath:process.env.WEBKIT_PATH}) : await chromium.launch({executablePath:process.env.CHROME_PATH,
        args:['--disable-background-networking','--mute-audio','--disable-extensions','--host-resolver-rules=MAP * ~NOTFOUND']});
    try {
        const page=await browser.newPage({viewport:{width:1280,height:920},hasTouch:true,isMobile:true,serviceWorkers:'block'});
        const errors=[], root=join(__dirname,'../../lab'), origin='https://fixture.invalid';
        page.on('pageerror',e=>errors.push(e.message));
        await page.route('**/*',route=>{
            const req=route.request(), u=new URL(req.url());
            if (u.protocol==='blob:' && u.origin===origin) return route.continue();
            const path=resolve(root,'.'+u.pathname);
            if (req.method()!=='GET'||u.origin!==origin||!path.startsWith(root+sep)) {
                errors.push('Unexpected request');
                return route.abort();
            }
            return route.fulfill({path});
        });
        await page.addInitScript(apple=>{
            const test=window.fixture={calls:[],streams:[],deny:true,webm:!apple && location.hash!=='#mp4',clips:[]};
            const supports=MediaRecorder.isTypeSupported.bind(MediaRecorder);
            MediaRecorder.isTypeSupported=mime=>(!test.webm || mime.startsWith('video/webm')) && supports(mime);
            const url=URL.createObjectURL.bind(URL);
            URL.createObjectURL=blob=>{
                if (blob instanceof File && blob.name.startsWith('camera-')) test.clips.push(blob);
                return url(blob);
            };
            async function capture(source,opts) {
                test.calls.push({source,opts});
                if (test.deny) throw new DOMException('Not allowed','NotAllowedError');
                const canvas=document.createElement('canvas'), ctx=canvas.getContext('2d');
                canvas.width=test.portrait?180:320;
                canvas.height=test.portrait?320:180;
                const stream=canvas.captureStream(24);
                let x=0;
                const timer=setInterval(()=>{
                    ctx.fillStyle='#00354a';
                    ctx.fillRect(0,0,320,180);
                    // The bar alone repeats every 28 ticks, before either
                    // take ends. Use the same changing chart in both engines
                    // so independently started WebM and MP4 takes have
                    // distinct pictures even when the bar wraps around.
                    for(let j=0;j<54;j++){
                        const k=(j*17+(x>>1)*29)%101;
                        ctx.fillStyle='hsl('+((j*13)%360)+',60%,'+(13+k*0.67)+'%)';
                        ctx.fillRect((j%9)*36, Math.floor(j/9)*30,35,29);
                    }
                    ctx.fillStyle='#ffac3b';
                    ctx.fillRect(x++%28*10,20,40,120);
                    ctx.fillStyle='white';
                    ctx.fillText('Local test',140,166);
                    if (!stream.active) clearInterval(timer);
                },40);
                if (opts.audio && source==='camera') {
                    const ac=new AudioContext(), oscillator=ac.createOscillator();
                    const output=ac.createMediaStreamDestination();
                    oscillator.connect(output);
                    oscillator.start();
                    stream.addTrack(output.stream.getAudioTracks()[0]);
                    const check=setInterval(()=>{
                        if (!stream.active) {clearInterval(check);ac.close();}
                    },100);
                }
                test.streams.push(stream);
                return stream;
            }
            test.devices=Object.assign(new EventTarget(),{
                getUserMedia:opts=>capture('camera',opts),getDisplayMedia:opts=>capture('display',opts)
            });
            Object.defineProperty(navigator,'mediaDevices',{value:test.devices});
        },apple);
        await page.goto(origin+'/videobench/index.html');
        assert(await page.evaluate(()=>navigator.mediaDevices===window.fixture?.devices));
        page.setDefaultTimeout(apple?12500:7000);
        const q=id=>page.locator('#'+id);
        const click=id=>q(id).click();
        const text=id=>q(id).textContent();
        const firstChunk=()=>page.waitForFunction(()=>/^00:00:0[1-9] · [1-9].*bytes \/ 256 MiB(?: · |$)/.test(
            document.getElementById('camera-elapsed').textContent));
        const allReleased=async()=>assert(await page.evaluate(()=>
            fixture.streams.every(s=>s.getTracks().every(t=>t.readyState==='ended'))));
        const endSharing=()=>page.evaluate(()=>{
            const track=fixture.streams.at(-1).getVideoTracks()[0];
            track.stop();
            track.dispatchEvent(new Event('ended'));
        });
        const partialTake=async deck=>{
            await q('camera-note').filter({hasText:'partial'}).waitFor().catch(async error=>{
                throw Error('Deck '+deck+' · '+await text('camera-note'),{cause:error});
            });
            await allReleased();
            assert(await q('camera-video').evaluate(v=>!v.srcObject && v.duration>0 && Number.isFinite(v.duration)));
            assert.equal(await text('camera-load'),'Use recording on '+deck);
            assert(await q('camera-load').isEnabled());
            assert(await q('camera-save').isVisible());
            assert.match(await q('camera-save').getAttribute('href'),/^blob:/);
        };
        await click('tuner-a');
        await q('camera-picker').waitFor();
        await page.evaluate(()=>document.getElementById('camera-preview').click());
        assert.equal(await page.evaluate(()=>fixture.calls.length),0);
        await click('camera-preview');
        await q('camera-note').filter({hasText:'declined'}).waitFor();
        await page.evaluate(()=>{fixture.deny=false;});
        await q('camera-source').selectOption('environment');
        await click('camera-preview');
        await q('camera-record').waitFor();
        await page.evaluate(()=>{
            fixture.streams.at(-1).getVideoTracks()[0].stop();
            navigator.mediaDevices.dispatchEvent(new Event('devicechange'));
        });
        await q('camera-preview').waitFor();
        await allReleased();
        await click('camera-preview');
        await q('camera-record').waitFor();
        await q('camera-source').selectOption('user');
        await allReleased();
        await q('camera-audio').check();
        await click('camera-preview');
        await click('camera-record');
        await firstChunk();
        if (!apple) {
            const shown=await page.waitForFunction(()=>Number(document.getElementById('camera-elapsed')
                .textContent.match(/ · (\d+) preview frames shown/)?.[1])||0);
            await page.waitForFunction(previous=>Number(document.getElementById('camera-elapsed')
                .textContent.match(/ · (\d+) preview frames shown/)?.[1])>previous,await shown.jsonValue());
            assert(await q('camera-stop').isVisible());
        }
        // Shift only the UI clock. The finalized clip must still have its
        // actual media duration, not the hour reported by this simulated timer.
        await page.evaluate(()=>{
            const now=performance.now.bind(performance);
            performance.now=()=>now()+3600000;
        });
        await page.waitForFunction(()=>document.getElementById('camera-elapsed').textContent.startsWith('01:'));
        await page.evaluate(()=>{delete performance.now;});
        await click('camera-stop');
        await q('camera-load').waitFor();
        await page.waitForFunction(()=>!document.getElementById('camera-load').disabled);
        assert.equal(await text('camera-elapsed'),'');
        const check=await page.evaluate(async()=>{
            const clips=fixture.clips;
            fixture.webm=false;
            const duration=document.getElementById('camera-video').duration;
            if (clips.length!==2) return {duration,count:clips.length};
            const [raw,fixed]=await Promise.all(clips.map(async f=>new Uint8Array(await f.arrayBuffer())));
            const field=fixed.findIndex((v,i)=>v===0x44&&fixed[i+1]===0x89&&fixed[i+2]===0x88);
            return {duration,count:clips.length,delta:fixed.length-raw.length,field,
                same:field>0 && raw.subarray(field).every((v,i)=>fixed[i+field+11]===v)};
        });
        assert(check.duration>0 && check.duration<10,JSON.stringify(check));
        if (check.count===2) assert(check.delta===11 && check.same,JSON.stringify(check));
        console.log(apple?'MP4 playback checks':'WebM header and playback checks',check);
        await allReleased();
        assert.equal(await text('name-a'),'Add original');
        await click('camera-load');
        assert.match(await text('name-a'),apple?/^camera-\d+\.mp4$/:/^camera-\d+\.webm$/);
        await page.setViewportSize({width:320,height:700});
        await click('tuner-b');
        await q('camera-source').selectOption('display');
        assert(!await q('camera-audio').isChecked());
        await q('camera-audio').check();
        await click('camera-preview');
        await q('camera-note').filter({hasText:'No audio'}).waitFor();
        await click('camera-record');
        // Some MP4 recorders buffer everything until the first keyframe or
        // stop. Zero delivered bytes is valid while that buffer is pending.
        await page.waitForFunction(()=>document.getElementById('camera-elapsed').textContent.startsWith('00:00:01'));
        await page.waitForTimeout(500);
        await endSharing();
        await partialTake('B');
        assert(await q('camera-picker').evaluate(d=>d.scrollWidth<=d.clientWidth+1));
        await click('camera-load');
        assert.match(await text('name-b'),/^screen-\d+\.mp4$/);
        assert(await q('compare').isEnabled());
        const old=await text('name-a');
        await click('tuner-a');
        await click('camera-preview');
        await click('camera-record');
        await page.keyboard.press('Escape');
        await q('camera-picker').waitFor({state:'hidden'});
        await allReleased();
        assert.equal(await text('name-a'),old);
        await page.setViewportSize({width:1280,height:920});
        await click('options-open');
        await q('auto-preview').uncheck();
        await click('options-close');
        await click('compare');
        await page.waitForFunction(()=>!document.getElementById('show-tapes').disabled,null,{timeout:35000});
        assert(Number(await text('count'))>0,await text('status'));
        console.log('Analyzed local files · '+await text('count')+' matched pairs');
        if (process.env.CAMERA_LONG==='1') {
            await page.evaluate(()=>{fixture.webm=true;});
            await click('tuner-a');
            await click('camera-preview');
            await click('camera-record');
            await page.waitForFunction(()=>document.getElementById('camera-elapsed').textContent.startsWith('00:01:02'),
                null,{timeout:70000});
            assert(await q('camera-stop').isEnabled());
            console.log('Still recording · '+await text('camera-elapsed'));
            await click('camera-stop');
            await page.waitForFunction(()=>!document.getElementById('camera-load').disabled,null,{timeout:15000});
            assert(await q('camera-video').evaluate(v=>Number.isFinite(v.duration) && v.duration>60));
            console.log('Long recording · '+await text('camera-note'));
            await click('camera-cancel');
            await allReleased();
            assert.equal(await text('name-a'),old);
        }
        await click('tuner-a');
        await click('camera-preview');
        await q('camera-record').waitFor();
        await page.evaluate(()=>window.dispatchEvent(new Event('pagehide')));
        await allReleased();
        // Simulate a portrait phone that waits for Play before loadeddata.
        // Check the visible tap targets before Playwright can scroll them.
        for (const format of (apple?['mp4']:['mp4','webm'])) {
            await page.setViewportSize({width:320,height:568});
            const webm=format==='webm';
            // A hash-only navigation would reuse the previous document and recorder.
            await page.goto(origin+'/videobench/index.html?mobile='+format);
            await page.evaluate(webm=>{
                fixture.webm=webm;
                fixture.deny=false;
                fixture.portrait=true;
                document.getElementById('camera-video').addEventListener('loadeddata',e=>{
                    if (!e.target.srcObject) e.stopImmediatePropagation();
                },true);
            },webm);
            const tapVisible=async id=>{
                const bounds=await q(id).evaluate(el=>{
                    const {left,top,right,bottom}=el.getBoundingClientRect();
                    const hit=document.elementFromPoint((left+right)/2,(top+bottom)/2);
                    return {left,top,right,bottom,visible:left>=0 && top>=0 && right<=innerWidth &&
                        bottom<=innerHeight && el.contains(hit) && !el.disabled};
                });
                assert(bounds.visible,id+' '+JSON.stringify(bounds));
            };
            await click('tuner-b');
            await q('camera-source').selectOption('environment');
            await q('camera-preview').tap();
            await q('camera-record').tap();
            await page.waitForTimeout(1450);
            await tapVisible('camera-stop');
            await q('camera-stop').tap();
            const usable=()=>page.waitForFunction(()=>!document.getElementById('camera-load').disabled);
            await usable();
            assert.equal(await text('camera-load'),'Use recording on B');
            for (const [width,height] of [[320,568],[667,320],[390,664]]) {
                await page.setViewportSize({width,height});
                await tapVisible('camera-load');
                await tapVisible('camera-save');
                await tapVisible('camera-cancel');
            }
            const clip=await page.evaluateHandle(()=>fixture.clips.at(-1));
            assert.equal(await clip.evaluate(f=>f.type),'video/'+format);
            // A finite preview alone does not mean a streaming WebM can be
            // reopened. Its header must carry a Duration (float32 or float64).
            if (webm) assert(await clip.evaluate(async f=>{
                const bytes=new Uint8Array(await f.slice(0,8192).arrayBuffer());
                return bytes.some((v,i)=>v===0x44 && bytes[i+1]===0x89 &&
                    (bytes[i+2]===0x84 || bytes[i+2]===0x88));
            }),'Recording is missing the WebM Duration field');
            assert(await q('camera-video').evaluate(v=>v.videoWidth===180 && v.videoHeight===320 &&
                Number.isFinite(v.duration) && v.duration>0 && v.duration<10));
            const before=await text('name-b');
            await q('camera-video').dispatchEvent('error');
            await tapVisible('camera-retry');
            await tapVisible('camera-save');
            await q('camera-retry').tap();
            await usable();
            assert.equal(await text('name-b'),before);
            assert(await clip.evaluate(f=>fixture.calls.length===1 && f===fixture.clips.at(-1)));
            await clip.dispose();
            await q('camera-load').tap();
            await q('camera-picker').waitFor({state:'hidden'});
            assert(await q('camera-video').evaluate(v=>!v.srcObject && !v.hasAttribute('src') &&
                !v.ondurationchange && !v.onresize && !v.onseeked));
            assert.match(await text('name-b'),webm?/^camera-\d+\.webm$/:/^camera-\d+\.mp4$/);
            assert.equal(await text('name-a'),'Add original');
            assert.match(await text('status'),/Analysis starts automatically/);
            await allReleased();
            console.log('PASS phone '+format+' take · metadata only, visible actions, retry same clip and analyze on B.');
        }
        // Mobile MediaRecorder produces fragmented AVC even when the user
        // stops the recording normally. Verify the original and encoded files
        // with an independent decoder, including each variable frame interval.
        await page.setViewportSize({width:390,height:844});
        await page.goto(origin+'/videobench/index.html?mobile=encode');
        await page.evaluate(()=>{fixture.webm=false;fixture.deny=false;fixture.portrait=true;});
        await q('tuner-a').tap();
        await q('camera-preview').tap();
        await q('camera-record').tap();
        await page.waitForTimeout(5500); // Include a second Chromium fragment.
        await q('camera-stop').tap();
        await page.waitForFunction(()=>!document.getElementById('camera-load').disabled);
        const [take]=await Promise.all([page.waitForEvent('download'),q('camera-save').tap()]);
        await q('camera-load').tap();
        await allReleased();
        const name=await text('name-a');
        assert.match(name,/^camera-\d+\.mp4$/);
        const clock=async download=>{
            const {streams,frames}=JSON.parse(execFileSync('ffprobe',['-v','error','-select_streams','v:0',
                '-show_entries','stream=codec_name,width,height,time_base:frame=pts','-of','json',await download.path()],
                {timeout:15000}));
            const [{codec_name,width,height,time_base}]=streams;
            assert.deepEqual([codec_name,width,height],['h264',180,320]);
            assert(frames.length>5);
            const [num,den]=time_base.split('/').map(Number);
            return frames.map(f=>Math.round((f.pts-frames[0].pts)*num*1e6/den));
        };
        const sourceClock=await clock(take);
        // Only a take the user actually put on A can enter the recorder
        // path. Reject other fragments and an out-of-payload sample offset.
        const rejected=await page.evaluate(async()=>{
            const {encodeBrowser}=await import('./quick-encode.js');
            const clip=fixture.clips.at(-1), bytes=new Uint8Array(await clip.arrayBuffer());
            const run=bytes.findIndex((v,i)=>v===116 && bytes[i+1]===114 && bytes[i+2]===117 && bytes[i+3]===110);
            if (run<0) return [];
            new DataView(bytes.buffer).setUint32(run+12,1);
            const changed=new File([bytes],clip.name,{type:clip.type});
            const attempt=async(file,deviceTake)=>{
                try { await encodeBrowser(file,{kbps:800,deviceTake}); return 'unexpected success'; }
                catch (e) { return e.message; }
            };
            return [await attempt(clip,false),await attempt(changed,true)];
        });
        assert.match(rejected[0],/non-fragmented/);
        assert.match(rejected[1],/Cannot verify/);
        await q('encoder-open').tap();
        await require('./encoder-panels.cjs').quick(page);
        await q('encoder-run').tap();
        await q('encoder-stop').waitFor({state:'hidden',timeout:30000});
        assert.match(await text('encoder-status'),/Copy ready in B/);
        const [output]=await Promise.all([page.waitForEvent('download'),q('encoder-editor').getByRole(
            'button',{name:'Save MP4',exact:true}).tap()]);
        assert.deepEqual(await clock(output),sourceClock);
        await q('record-handoff').filter({hasText:/Comparison ready/}).waitFor({timeout:35000}).catch(async err=>{
            throw Error(await text('record-handoff')+' '+await text('status'),{cause:err});
        });
        await click('encoder-close');
        assert.equal(await text('name-a'),name);
        assert.equal(await text('name-b'),output.suggestedFilename());
        console.log('PASS phone camera A → B · '+sourceClock.length+' picture times match, original retained, comparison ready.');
        await click('options-open');
        await q('auto-preview').uncheck();
        await click('options-close');
        await click('encoder-open');
        await click('delivery-mode');
        await q('delivery-preset').selectOption({label:'QuickTime MOV · H.264 · Source'});
        await q('encoder-preflight[data-state=ready]').waitFor();
        assert(await q('delivery-to-b').isEnabled(),await text('delivery-b-help'));
        await click('delivery-to-b');
        await q('delivery-feedback').filter({hasText:'Ready in B'}).waitFor({timeout:30000}).catch(async err=>{
            throw Error(await text('delivery-feedback'),{cause:err});
        });
        const [mov]=await Promise.all([page.waitForEvent('download'),q('encoder-editor').getByRole(
            'button',{name:'Save MOV',exact:true}).tap()]);
        assert.deepEqual(await clock(mov),sourceClock);
        assert.equal(await text('name-a'),name);
        assert.equal(await text('name-b'),mov.suggestedFilename());
        console.log('PASS Advanced camera → Replace B · MOV verified at source size and times.');
        // Compare every AAC payload and its time relative to picture zero.
        // WebKit starts sound before video. Chrome has variable packet deltas.
        const soundClock=async download=>{
            const path=await download.path();
            const {streams,packets}=JSON.parse(execFileSync('ffprobe',['-v','error','-show_entries',
                'stream=index,codec_name,time_base,start_pts,sample_rate,channels:packet=stream_index,pts,data_hash',
                '-show_data_hash','sha256','-of','json',path],{timeout:15000}));
            if (streams.length===1) return null;
            assert.equal(streams.length,2);
            const video=streams.find(s=>s.codec_name==='h264'), audio=streams.find(s=>s.codec_name==='aac');
            assert(audio && video);
            const hz=Number(audio.sample_rate), [num,den]=video.time_base.split('/').map(Number);
            assert.equal(audio.time_base,'1/'+hz);
            const origin=Math.round(video.start_pts*num*hz/den);
            const frames=packets.filter(p=>p.stream_index===audio.index).map(p=>[p.pts-origin,p.data_hash]);
            assert(frames.length>10 && frames.every(([pts,hash])=>Number.isInteger(pts) && hash.startsWith('SHA256:')));
            const pcm=execFileSync('ffmpeg',['-v','error','-xerror','-i',path,'-map','0:a:0',
                '-ac','1','-ar','8000','-f','u8','-'],{timeout:15000});
            assert(pcm.some(v=>Math.abs(v-128)>8),'Missing test tone');
            return {hz,channels:audio.channels,frames};
        };
        assert.equal(await soundClock(output),null);
        assert.equal(await soundClock(mov),null);
        async function microphoneTake(corrupt) {
            await page.goto(origin+'/videobench/index.html?microphone='+corrupt);
            await page.evaluate(()=>{fixture.webm=false;fixture.deny=false;fixture.portrait=true;});
            await q('tuner-a').tap();
            await q('camera-audio').check();
            await q('camera-preview').tap();
            try {
                await q('camera-record').tap();
                await page.waitForTimeout(corrupt?1800:5500);
                await q('camera-stop').tap();
                await page.waitForFunction(()=>!document.getElementById('camera-load').disabled);
            } catch (error) {
                const status=await page.evaluate(()=>({
                    note:document.getElementById('camera-note').textContent,
                    elapsed:document.getElementById('camera-elapsed').textContent,
                    stopHidden:document.getElementById('camera-stop').hidden,
                    tracks:fixture.streams.at(-1)?.getTracks().map(t=>({kind:t.kind,state:t.readyState,muted:t.muted})),
                    clipTypes:fixture.clips.map(clip=>clip.type)
                }));
                throw Error('microphoneTake('+corrupt+') '+JSON.stringify({...status,pageErrors:errors}),{cause:error});
            }
            if (corrupt) await page.evaluate(async()=>{
                // Keep the playable preview intact, but present an unsupported
                // sound description to the encoder when it reads this take.
                const clip=fixture.clips.at(-1), bytes=new Uint8Array(await clip.arrayBuffer());
                const entry=bytes.findIndex((b,i)=>b===109 && bytes[i+1]===112 && bytes[i+2]===52 && bytes[i+3]===97);
                if (entry<0) throw Error('AAC entry missing');
                bytes[entry]=120;
                const changed=new Blob([bytes]);
                clip.slice=changed.slice.bind(changed);
            });
            const [original]=await Promise.all([page.waitForEvent('download'),q('camera-save').tap()]);
            await q('camera-load').tap();
            await allReleased();
            await click('options-open');
            await q('auto-preview').uncheck();
            await click('options-close');
            await click('encoder-open');
            return original;
        }
        const withSound=await microphoneTake(false);
        const pictures=await clock(withSound), sound=await soundClock(withSound);
        assert(sound);
        await require('./encoder-panels.cjs').quick(page);
        await click('encoder-run');
        await q('encoder-stop').waitFor({state:'hidden',timeout:30000});
        assert.match(await text('encoder-status'),/Copy ready in B/);
        const saveCopy=async format=>{
            const [copy]=await Promise.all([page.waitForEvent('download'),q('encoder-editor').getByRole(
                'button',{name:'Save '+format,exact:true}).tap()]);
            assert.deepEqual(await clock(copy),pictures);
            assert.deepEqual(await soundClock(copy),sound);
            assert.equal(await text('name-a'),withSound.suggestedFilename());
            assert.equal(await text('name-b'),copy.suggestedFilename());
        };
        await saveCopy('MP4');
        await click('encoder-close');
        await click('encoder-open');
        await click('delivery-mode');
        await q('delivery-preset').selectOption({label:'QuickTime MOV · H.264 · Source'});
        await q('delivery-b-help').filter({hasText:'recorded AAC is compatible'}).waitFor();
        await click('delivery-to-b');
        await q('delivery-feedback').filter({hasText:'Ready in B'}).waitFor({timeout:30000});
        await saveCopy('MOV');
        console.log('PASS MP4 and MOV · '+pictures.length+' picture times and '+sound.frames.length+
            ' AAC payloads and times match, decoded tone present.');
        await microphoneTake(true);
        await click('delivery-mode');
        await q('delivery-preset').selectOption({label:'QuickTime MOV · H.264 · Source'});
        await q('delivery-b-help').filter({hasText:'Choose No audio'}).waitFor();
        assert(await q('delivery-to-b').isDisabled());
        await q('delivery-adjust').filter({hasText:'Switch to video only'}).tap();
        assert.equal(await q('out-audio').inputValue(),'none');
        assert(await q('delivery-adjust').isHidden());
        await q('encoder-preflight[data-state=ready]').waitFor();
        assert(await q('delivery-to-b').isEnabled(),await text('delivery-b-help'));
        await click('delivery-to-b');
        await q('delivery-feedback').filter({hasText:'Ready in B'}).waitFor({timeout:30000});
        const [silent]=await Promise.all([page.waitForEvent('download'),q('encoder-editor').getByRole(
            'button',{name:'Save MOV',exact:true}).tap()]);
        assert.equal(await soundClock(silent),null);
        console.log('PASS incompatible AAC blocked before encoding, explicit No audio works.');
        await page.setViewportSize({width:1280,height:920});
        // Bundled Apple shells use the same HTML. Network remains one click
        // away, even when the recorder is absent. The phone grants notes only.
        await page.addInitScript(()=>{
            const key=location.search.slice(1);
            const t=window.nativeTake={network:[],selected:[],calls:[],fail:true,discarded:0};
            window.webkit={messageHandlers:{[key]:{async postMessage(request) {
                const {op,side,token,source}=request;
                if (op==='modelAvailability') return 'unsupported';
                if (op==='openLiveInput') t.network.push(side);
                if (op==='startTake') {
                    t.calls.push(request);
                    t.bytes='';
                    return 'temporary';
                }
                if (op==='appendTake') {
                    if (token!=='temporary'||request.offset!==t.bytes.length||t.fail) return false;
                    t.bytes+=atob(request.data);
                }
                if (op==='discardTake') t.discarded++;
                if (op==='select' && source==='take') {
                    if (token!=='temporary'||t.calls.at(-1).side!==side ||
                        t.bytes.length!==t.calls.at(-1).size || t.bytes.slice(4,8)!=='ftyp') return false;
                    t.selected.push(side);
                } else if (op==='select' && request.name) throw Error('Unexpected picker grant');
                return true;
            }}}};
        });
        const desktop=origin+'/videobench/index.html?videoBenchCapture';
        await page.goto(desktop);
        // Without MP4 the Mac needs only the network buttons.
        if (!apple) {
            assert(await q('take-a').isHidden());
            await click('tuner-a');
            assert.deepEqual(await page.evaluate(()=>nativeTake.network),['a']);
            await page.goto(desktop+'#mp4');
            await page.reload();
        }
        await click('options-open');
        await q('auto-preview').uncheck();
        await click('options-close');
        await page.evaluate(()=>{fixture.deny=false;});
        for (const side of ['a','b']) {
            const tuner='tuner-'+side, take='take-'+side;
            await click(tuner);
            assert(await q('camera-picker').isHidden());
            for(const running of [true,false]) {
                await page.evaluate(({side,running})=>window.dispatchEvent(
                    new CustomEvent('studio-tuner',{detail:{side,running,packets:0}})),{side,running});
                assert.equal(await q(take).isHidden(),running);
            }
            const count=await page.evaluate(()=>fixture.calls.length);
            await click(take);
            assert.equal(await page.evaluate(()=>fixture.calls.length),count);
            assert.equal(await q('camera-audio').isChecked(),false);
            if (side==='b') await q('camera-source').selectOption('display');
            else await q('camera-audio').check();
            await click('camera-preview');
            await click('camera-record');
            if (side==='a') {
                // A live preview can fail before the input reports ended.
                await firstChunk();
                await q('camera-video').dispatchEvent('error');
            } else {
                // A video-only MP4 recorder can hold its first chunk until stop.
                await page.waitForTimeout(1500);
                await endSharing();
            }
            await partialTake(side.toUpperCase());
            if (side==='a') {
                await click('camera-load');
                await q('camera-note').filter({hasText:'unchanged'}).waitFor();
                assert.equal(await text('name-a'),'Add original');
                assert.equal(await page.evaluate(()=>nativeTake.discarded),1);
                await page.evaluate(()=>{nativeTake.fail=false;});
            }
            await click('camera-load');
            await q('camera-picker').waitFor({state:'hidden'});
            const {stamp,kind}=await page.evaluate(()=>nativeTake.calls.at(-1));
            assert.equal(kind,side==='a'?'camera':'screen');
            assert.equal(await text('name-'+side),kind+'-'+stamp+'.mp4');
        }
        assert.deepEqual(await page.evaluate(()=>nativeTake.network),['a','b']);
        assert.deepEqual(await page.evaluate(()=>nativeTake.selected),['a','b']);
        assert.equal(await page.evaluate(()=>fixture.calls.length),2);
        assert(await q('compare').isEnabled());
        const lifecycle=await page.evaluate(async()=>{
            const {importTake}=await import('./scopes.js');
            const file=new File([new Uint8Array(384*1024+7)],'camera-1700000000000.mp4',{type:'video/mp4'});
            async function attempt(mode) {
                const abort=new AbortController(), steps=[];
                const bridge={async postMessage({op,offset,data}) {
                    steps.push(op==='appendTake'?[offset,atob(data).length]:op);
                    if (op==='startTake') return 'single use';
                    if (op==='appendTake' && mode==='cancel') abort.abort();
                    return true;
                }};
                try {
                    await importTake(bridge,'a',file,abort.signal,()=>{},()=>mode!=='changed');
                    steps.push('loaded');
                } catch { steps.push('stopped'); }
                return steps;
            }
            return [await attempt('cancel'),await attempt('changed'),await attempt('ok')];
        });
        const partial=['startTake',[0,384*1024]], full=[...partial,[384*1024,7]];
        assert.deepEqual(lifecycle,[
            [...partial,'discardTake','stopped'], [...full,'discardTake','stopped'], [...full,'select','loaded']
        ]);
        await page.goto(origin+'/videobench/index.html?videoBenchNotes');
        for (const side of ['a','b']) {
            assert(await q('tuner-'+side).isHidden());
            assert(await q('take-'+side).isHidden());
        }
        assert.equal(await page.evaluate(()=>fixture.calls.length),0);
        assert.deepEqual(errors,[]);
        console.log('PASS local A/B capture, 320 px, denial, switch, interrupt, cancel, pagehide and native bridge isolation.');
    } finally { await browser.close(); }
}
run().catch(error=>{console.error(error);process.exitCode=1;});
