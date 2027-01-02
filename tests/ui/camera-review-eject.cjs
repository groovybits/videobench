// Device-free deck eject during committed review in isolated browser storage.
// Run: node tests/ui/camera-review-eject.cjs (CHROME_PATH may select Chromium).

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
                    '\nwindow.testRememberResult=()=>{window.testPreviousResult=result;window.testOriginal=localFiles.b;};'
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
        await q('camera-review').click();
        await q('camera-review-video').waitFor({state:'visible'});
        await page.waitForFunction(()=>{
            const v=document.getElementById('camera-review-video');return v.readyState>=2 && v.videoWidth>0;
        });
        const original=Buffer.from(prior);
        const before=await counters();
        const previewBefore=Buffer.from(await q('camera-review-video').evaluate(async v=>
            Array.from(new Uint8Array(await window.reviewSource(v.currentSrc).arrayBuffer()))));
        // The modal prevents a physical click; dispatch the deck action to exercise
        // a reset arriving while the committed preview is open.
        await q('eject-b').evaluate(button=>button.click());
        assert.equal(await page.evaluate(()=>window.testSelectedB()),null);
        assert(await page.evaluate(()=>window.testStream.active));
        assert(await q('camera-review-video').isVisible());
        const previewAfter=Buffer.from(await q('camera-review-video').evaluate(async v=>
            Array.from(new Uint8Array(await window.reviewSource(v.currentSrc).arrayBuffer()))));
        assert(previewAfter.equals(previewBefore),'Deck eject must preserve the committed preview');
        await page.waitForFunction(previous=>{
            const m=document.getElementById('camera-elapsed').textContent.match(/· ([\d,]+) bytes confirmed/);
            return m && Number(m[1].replaceAll(',',''))>previous.bytes;
        },before,{timeout:10000});
        const originalAfter=Buffer.from(await page.evaluate(async()=>Array.from(new Uint8Array(await window.testOriginal.arrayBuffer()))));
        assert(originalAfter.equals(original),'Eject must not alter the generated original');
        assert.deepEqual(errors,[]);
        console.log('PASS deck eject during committed review; recording continued');

    }finally{await browser.close();if(profile)rmSync(profile,{recursive:true,force:true});}
}
run().catch(error=>{console.error(error);process.exitCode=1;});
