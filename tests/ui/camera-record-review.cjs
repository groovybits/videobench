// Device-free test of review during an MP4 recording in isolated browser storage.
// Run: node tests/ui/camera-record-review.cjs (CHROME_PATH may select Chromium).
// Audio variant: VIDEOBENCH_WEBKIT=1 VIDEOBENCH_REVIEW_AUDIO=1 node tests/ui/camera-record-review.cjs
const assert=require('node:assert/strict');
const {join,resolve,sep}=require('node:path');
const {chromium,webkit}=require('playwright');
const {spawnSync}=require('node:child_process');
const {readFileSync,statSync}=require('node:fs');
const wk=process.env.VIDEOBENCH_WEBKIT==='1';
const withAudio=process.env.VIDEOBENCH_REVIEW_AUDIO==='1';

async function run(){
    const {mkdtempSync,rmSync}=require('node:fs');
    const profile=wk?mkdtempSync(join(require('node:os').tmpdir(),'vb-review-')):null;
    const browser=wk?await webkit.launchPersistentContext(profile,{serviceWorkers:'block'}):await chromium.launch({executablePath:process.env.CHROME_PATH,
        args:['--disable-background-networking','--mute-audio','--disable-extensions','--host-resolver-rules=MAP * ~NOTFOUND']});
    try{
        const page=wk?await browser.newPage():await browser.newPage({viewport:{width:1280,height:920},serviceWorkers:'block'});
        const root=join(__dirname,'../../lab'),origin='https://fixture.invalid',errors=[];
        page.on('pageerror',e=>errors.push(e.message));
        await page.context().route('**/*',route=>{
            const req=route.request(),u=new URL(req.url()),path=resolve(root,'.'+u.pathname);
            if(u.protocol==='blob:'&&u.origin===origin)return route.continue();
            if(req.method()!=='GET'||u.origin!==origin||!path.startsWith(root+sep)){
                errors.push('Unexpected request');return route.abort();
            }
            if(u.pathname==='/videobench/bench.js')return route.fulfill({
                contentType:'text/javascript',body:readFileSync(path,'utf8').replace(
                    'select(side,[file]);\n                queueMicrotask(previewOnLoad);',
                    'select(side,[file]);\n                window.testClearedPrevious = result === null;\n                queueMicrotask(previewOnLoad);')+
                    '\nwindow.testSelectedB=()=>{const file=localFiles.b;return file && {name:file.name,size:file.size,active:!variants.length || variants[activeVariant]?.file===file};};'+
                    '\nwindow.testAnalysis=()=>({busy:!!task, a:result?.sequences[0].length||0, b:result?.sequences[1].length||0, previous:result===window.testPreviousResult});'+
                    '\nwindow.testRememberResult=()=>{window.testPreviousResult=result;};'
            });
            return route.fulfill({path});
        });
        await page.addInitScript(({withAudio})=>{
            // Observe the Blob supplied to the real player without a network read.
            // The player deliberately keeps connect-src 'none'.
            const blobs=new Map(),create=URL.createObjectURL.bind(URL),revoke=URL.revokeObjectURL.bind(URL);
            URL.createObjectURL=value=>{
                const url=create(value);
                if(value instanceof Blob)blobs.set(url,value);
                return url;
            };
            URL.revokeObjectURL=url=>{blobs.delete(url);revoke(url);};
            window.reviewSource=url=>blobs.get(url);
            const devices=Object.assign(new EventTarget(),{async getUserMedia(constraints){
                const canvas=document.createElement('canvas');canvas.width=320;canvas.height=180;
                const ctx=canvas.getContext('2d'),stream=canvas.captureStream(24),start=performance.now();
                if(withAudio){
                    if(!constraints.audio)throw new Error('Generated audio was not requested');
                    const audio=new AudioContext(),osc=audio.createOscillator(),gain=audio.createGain(),dest=audio.createMediaStreamDestination();
                    osc.frequency.value=440;gain.gain.value=0.2;osc.connect(gain).connect(dest);osc.start();
                    await audio.resume();stream.addTrack(dest.stream.getAudioTracks()[0]);
                    window.testTone=osc;window.testAudio=audio;
                }
                window.testPhase=0;
                const draw=()=>{
                    ctx.fillStyle=window.testPhase?'#e02020':'#2020e0';ctx.fillRect(0,0,320,180);
                    ctx.fillStyle='white';ctx.font='24px monospace';ctx.fillText(((performance.now()-start)/1000).toFixed(1)+' s',20,40);
                    if(stream.active)requestAnimationFrame(draw);
                };
                draw();
                window.testStream=stream;return stream;
            }});
            Object.defineProperty(navigator,'mediaDevices',{value:devices});
        },{withAudio});
        await page.setViewportSize({width:320,height:640});
        await page.goto(origin+'/videobench/index.html');
        page.setDefaultTimeout(15000);
        const q=id=>page.locator('#'+id);
        // Establish a real B-only report from generated media before replacing it.
        const prior=await page.evaluate(async()=>{
            const canvas=document.createElement('canvas');canvas.width=320;canvas.height=180;
            const ctx=canvas.getContext('2d'),stream=canvas.captureStream(24),chunks=[];
            const recorder=new MediaRecorder(stream,{mimeType:'video/mp4'});
            recorder.ondataavailable=e=>chunks.push(e.data);
            const finished=new Promise(resolve=>recorder.onstop=resolve);
            recorder.start();
            for(let i=0;i<30;i++){
                ctx.fillStyle=`rgb(${i*8},40,100)`;ctx.fillRect(0,0,320,180);
                await new Promise(resolve=>setTimeout(resolve,50));
            }
            recorder.stop();await finished;stream.getTracks().forEach(t=>t.stop());
            return Array.from(new Uint8Array(await new Blob(chunks,{type:'video/mp4'}).arrayBuffer()));
        });
        await q('b').setInputFiles({name:'generated-prior.mp4',mimeType:'video/mp4',buffer:Buffer.from(prior)});
        await page.waitForFunction(()=>{const x=window.testAnalysis();return !x.busy && !x.a && x.b>0});
        await page.evaluate(()=>window.testRememberResult());
        await q('tuner-b').click();
        await q('camera-store').check();
        await q('camera-review-opt').check();
        if(withAudio)await q('camera-audio').check();
        await q('camera-preview').click();
        if(withAudio){
            await page.waitForFunction(()=>window.testStream?.getAudioTracks().length===1);
            // Exercise the actual encoder, including asynchronous start errors. A refusal is a failure, never a skip.
            const refusal=await page.evaluate(async()=>{
                try{
                    const recorder=new MediaRecorder(window.testStream,{mimeType:'video/mp4'});
                    return await new Promise(resolve=>{
                        recorder.onerror=e=>resolve(e.error?.name+': '+e.error?.message);
                        recorder.onstart=()=>recorder.stop();recorder.onstop=()=>resolve(null);
                        recorder.start();
                    });
                }catch(e){return e.name+': '+e.message;}
            });
            assert.equal(refusal,null,'MP4 audio encoding refused: '+refusal);
        }
        await q('camera-record').click();
        await q('camera-review').waitFor({state:'visible'});
        const counters=()=>page.evaluate(()=>{
            const m=document.getElementById('camera-elapsed').textContent.match(/^(\d+):(\d+):(\d+) · ([\d,]+) bytes confirmed/);
            return m?{seconds:+m[1]*3600 + +m[2]*60 + +m[3],bytes:+m[4].replaceAll(',','')}:null;
        });
        await page.waitForFunction(()=>{
            const m=document.getElementById('camera-elapsed').textContent.match(/· ([\d,]+) bytes confirmed/);
            return m&&Number(m[1].replaceAll(',',''))>0;
        },null,{timeout:10000});
        await page.waitForFunction(()=>{
            const m=document.getElementById('camera-elapsed').textContent.match(/^(\d+):(\d+):(\d+)/);
            return window.testStream.active && m && (+m[1]*3600 + +m[2]*60 + +m[3])>=3;
        });
        let reviewDuration, reviewBytes;
        for(let open=0;open<3;open++){
            const before=await counters();
            assert(before&&before.bytes>0);
            await q('camera-review').click();
            await page.waitForFunction(()=>/Recording continues|Try again/.test(document.getElementById('camera-review-note').textContent));
            const status=await q('camera-review-note').textContent();
            assert.match(status,/playback is muted/,status);
            await q('camera-review-video').waitFor({state:'visible'});
            if(open===0)await page.setViewportSize({width:640,height:320});
            assert(await q('camera-stop').isVisible());
            assert.match(await q('camera-elapsed').textContent(),/bytes confirmed · Browser storage/);
            assert(await q('camera-elapsed').evaluate(el=>el.scrollWidth<=el.clientWidth));
            if(open===0){
                for(const id of ['camera-return','camera-stop']){
                    const box=await q(id).boundingBox();
                    assert(box && box.x>=0 && box.y>=0 && box.x+box.width<=640 && box.y+box.height<=320,`${id} outside landscape viewport`);
                }
            }
            await page.waitForFunction(()=>{
                const v=document.getElementById('camera-review-video');return v.readyState>=2 && v.videoWidth>0 && v.duration>1.5;
            },null,{timeout:10000});
            if(open===0){
                reviewDuration=await q('camera-review-video').evaluate(v=>v.duration);
                reviewBytes=Buffer.from(await q('camera-review-video').evaluate(async v=>
                    Array.from(new Uint8Array(await window.reviewSource(v.currentSrc).arrayBuffer()))));
                assert(reviewBytes.length>0,'Committed review must contain media');
            }
            // Measure media time against a separate monotonic clock, not playbackRate.
            await q('camera-review-video').evaluate(v=>{v.pause();v.currentTime=0});
            await page.waitForFunction(()=>{
                const v=document.getElementById('camera-review-video');return !v.seeking && v.currentTime<0.1;
            },null,{timeout:5000});
            await q('camera-review-video').evaluate(v=>v.play());
            const speed=await q('camera-review-video').evaluate(v=>({start:v.currentTime,clock:performance.now()}));
            await page.waitForFunction(({start,clock})=>{
                const v=document.getElementById('camera-review-video');
                return performance.now()-clock>=800 || v.ended;
            },speed,{timeout:5000});
            const measured=await q('camera-review-video').evaluate((v,point)=>({
                elapsed:(performance.now()-point.clock)/1000,advanced:v.currentTime-point.start,ended:v.ended
            }),speed);
            assert(!measured.ended && measured.advanced/measured.elapsed>0.5 && measured.advanced/measured.elapsed<1.6,JSON.stringify(measured));
            await q('camera-review-video').evaluate(v=>{v.pause();v.currentTime=0});
            await page.waitForFunction(()=>{
                const v=document.getElementById('camera-review-video');return !v.seeking && v.currentTime<0.1;
            },null,{timeout:5000});
            assert(await page.evaluate(()=>window.testStream.active));
            await page.waitForFunction(previous=>{
                const m=document.getElementById('camera-elapsed').textContent.match(/^(\d+):(\d+):(\d+) · ([\d,]+) bytes confirmed/);
                return m && (+m[1]*3600 + +m[2]*60 + +m[3])>previous.seconds && Number(m[4].replaceAll(',',''))>previous.bytes;
            },before,{timeout:10000});
            if(open===2){
                // Issue Stop in the same task as the seek, before seeked can fire.
                const pending=await q('camera-review-video').evaluate(v=>{
                    v.currentTime=v.duration*0.75;
                    const seeking=v.seeking;
                    document.getElementById('camera-stop').click();
                    return seeking;
                });
                assert(pending,'Stop must occur while the preview seek is pending');
                break;
            }
            const liveBefore=await counters();
            await q('camera-return').click();
            if(open===0)await page.setViewportSize({width:320,height:640});
            if(open===0)await page.evaluate(()=>{window.testPhase=1;if(window.testTone)window.testTone.frequency.value=880});
            assert(await q('camera-video').isVisible());
            assert(await q('camera-review-video').isHidden());
            assert.match(await q('camera-elapsed').textContent(),/bytes confirmed · Browser storage/);
            assert((await counters()).bytes>=liveBefore.bytes);
            assert(await q('camera-elapsed').evaluate(el=>el.scrollWidth<=el.clientWidth));
            await page.waitForFunction(previous=>{
                const m=document.getElementById('camera-elapsed').textContent.match(/^(\d+):(\d+):(\d+) · ([\d,]+) bytes confirmed/);
                return m && (+m[1]*3600 + +m[2]*60 + +m[3])>previous.seconds && Number(m[4].replaceAll(',',''))>previous.bytes;
            },liveBefore,{timeout:10000});
        }
        await page.waitForFunction(()=>!document.getElementById('camera-load').hidden&&!document.getElementById('camera-load').disabled,null,{timeout:10000});
        const output=await q('camera-video').evaluate(v=>({duration:v.duration,src:v.currentSrc,live:!!v.srcObject}));
        assert(Number.isFinite(output.duration)&&output.duration>0,JSON.stringify(output));
        assert.match(output.src,/^blob:/);assert.equal(output.live,false);
        assert(await q('camera-save').isVisible());
        // Inspect the actual downloaded file independently. Keep it on any failure.
        const dir=mkdtempSync(join(require('node:os').tmpdir(),'vb-final-clock-'));
        const saved=join(dir,'final.mp4');let verified=false;
        try{
            const downloadPromise=page.waitForEvent('download');
            await q('camera-save').click();
            const download=await downloadPromise;
            await download.saveAs(saved);
            const probe=spawnSync('ffprobe',['-v','error','-show_entries','format=duration','-of','default=nw=1:nk=1',saved],{encoding:'utf8'});
            assert.equal(probe.status,0,probe.stderr||String(probe.error));
            const finalBytes=readFileSync(saved);
            assert(finalBytes.length>reviewBytes.length,'Final take must extend the committed review');
            assert(finalBytes.subarray(0,reviewBytes.length).equals(reviewBytes),
                'Final take must start with the exact committed review');
            const duration=Number(probe.stdout.trim());
            assert(Number.isFinite(duration)&&duration>reviewDuration+1,JSON.stringify({duration,reviewDuration}));
            // Sample a background pixel every half second: blue before review, red after return.
            const frames=spawnSync('ffmpeg',['-v','error','-i',saved,'-vf','fps=2,crop=2:2:300:160,scale=1:1','-f','rawvideo','-pix_fmt','rgb24','pipe:1']);
            assert.equal(frames.status,0,frames.stderr?.toString()||String(frames.error));
            const pixels=frames.stdout;
            assert(pixels.length>=6 && pixels.length%3===0);
            const colors=[];for(let i=0;i<pixels.length;i+=3)colors.push([pixels[i],pixels[i+2]]);
            assert(colors[0][1]>colors[0][0]+60,'missing initial blue clock');
            assert(colors.at(-1)[0]>colors.at(-1)[1]+60,'missing later red clock');
            let redSeen=false;
            for(const [i,[red,blue]] of colors.entries()){
                assert(Math.abs(red-blue)>60,`missing clock picture at sample ${i}: ${red}, ${blue}`);
                if(red>blue)redSeen=true;
                else assert(!redSeen,`clock reverted to blue at sample ${i}`);
            }
            if(withAudio){
                const decoded=spawnSync('ffmpeg',['-v','error','-i',saved,'-map','0:a:0','-ac','1','-ar','8000','-f','f32le','pipe:1'],{maxBuffer:16*1024*1024});
                assert.equal(decoded.status,0,decoded.stderr?.toString()||String(decoded.error));
                const pcm=decoded.stdout, count=pcm.length/4, size=4000;
                assert(Number.isInteger(count)&&count>=size*4,'missing decoded audio');
                assert(count/8000>=duration-1,`audio ended early: ${count/8000}s of ${duration}s`);
                const power=(offset,hz)=>{
                    let re=0,im=0;
                    for(let i=0;i<size;i++){const x=pcm.readFloatLE((offset+i)*4),angle=2*Math.PI*hz*i/8000;re+=x*Math.cos(angle);im+=x*Math.sin(angle);}
                    return Math.hypot(re,im)/size;
                };
                // Check each complete half-second window, allowing either tone at the transition.
                for(let offset=4000;offset+size<=count-4000;offset+=size){
                    const level=Math.max(power(offset,440),power(offset,880));
                    assert(level>0.01,`missing tone at ${offset/8000}s: ${level}`);
                }
                for(const [offset,want,other] of [[4000,440,880],[count-8000,880,440]]){
                    const target=power(offset,want),wrong=power(offset,other);
                    assert(target>0.01&&target>wrong*4,`missing ${want} Hz tone: ${target} vs ${wrong}`);
                }
            }
            assert.equal(await q('camera-load').textContent(),'Use recording on B');
            await q('camera-load').click();
            await q('camera-picker').waitFor({state:'hidden'});
            assert.equal(await page.evaluate(()=>window.testClearedPrevious),true,'Replacing B clears its previous report');
            await page.waitForFunction(()=>window.testSelectedB?.()?.active);
            const selected=await page.evaluate(()=>window.testSelectedB());
            assert.deepEqual(selected,{name:download.suggestedFilename(),size:statSync(saved).size,active:true});
            assert(selected.size>0,'Selected B must contain the recorded media');
            assert.equal(await q('name-b').textContent(),selected.name);
            await page.waitForFunction(()=>{const x=window.testAnalysis();return !x.busy && !x.previous && !x.a && x.b>0});
            const checkStreamInfo=async(name,bytes,path)=>{
                await q('format-b').click();
                await q('format-view[open]').waitFor();
                await q('stream-download-note').filter({hasText:'Complete clip · All tracks.'}).waitFor();
                const [copy]=await Promise.all([page.waitForEvent('download'),q('stream-download').click()]);
                assert.equal(copy.suggestedFilename(),name);
                await copy.saveAs(path);
                assert(readFileSync(path).equals(bytes),`Stream info returned different bytes for ${name}`);
                await q('format-close').click();
            };
            await checkStreamInfo(selected.name,readFileSync(saved),join(dir,'returned.mp4'));
            const position=await q('timeline').inputValue();
            await q('play-b').click();
            await page.waitForFunction(start=>document.getElementById('timeline').value!==start,position,{timeout:10000});
            assert.deepEqual(await page.evaluate(()=>window.testSelectedB()),selected,'Playback must retain the finished B');
            await q('play-b').click();
            const priorOption=q('tape-take-b').locator('option').filter({hasText:'generated-prior.mp4'});
            assert.equal(await priorOption.count(),1,'Earlier B must remain available');
            await q('tape-take-b').selectOption(await priorOption.getAttribute('value'));
            await q('name-b').filter({hasText:'generated-prior.mp4'}).waitFor();
            await page.waitForFunction(()=>{const x=window.testAnalysis();return !x.busy && !x.a && x.b>0});
            await checkStreamInfo('generated-prior.mp4',Buffer.from(prior),join(dir,'prior.mp4'));
            verified=true;
        }finally{
            if(verified)rmSync(dir,{recursive:true,force:true});
            else console.error('Retained generated recording, if downloaded:',saved);
        }
        assert(await page.evaluate(()=>testStream.getTracks().every(t=>t.readyState==='ended')));
        assert.deepEqual(errors,[]);
        if(withAudio)await page.evaluate(()=>window.testAudio.close());
        console.log('PASS stored camera recording, review, return live and final output');
    }finally{await browser.close();if(profile)rmSync(profile,{recursive:true,force:true});}
}
run().catch(error=>{console.error(error);process.exitCode=1;});
