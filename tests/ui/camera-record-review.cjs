// Device-free test of review during an MP4 recording in isolated browser storage.
// Run: node tests/ui/camera-record-review.cjs (CHROME_PATH may select Chromium).
const assert=require('node:assert/strict');
const {join,resolve,sep}=require('node:path');
const {chromium,webkit}=require('playwright');
const wk=process.env.VIDEOBENCH_WEBKIT==='1';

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
            return route.fulfill({path});
        });
        await page.addInitScript(()=>{
            const devices=Object.assign(new EventTarget(),{async getUserMedia(){
                const canvas=document.createElement('canvas');canvas.width=320;canvas.height=180;
                const ctx=canvas.getContext('2d'),stream=canvas.captureStream(24);let frame=0;
                const timer=setInterval(()=>{
                    ctx.fillStyle=`hsl(${frame++%360},70%,45%)`;ctx.fillRect(0,0,320,180);
                    ctx.fillStyle='white';ctx.fillText(String(frame),20,40);
                    if(!stream.active)clearInterval(timer);
                },40);
                window.testStream=stream;return stream;
            }});
            Object.defineProperty(navigator,'mediaDevices',{value:devices});
        });
        await page.goto(origin+'/videobench/index.html');
        page.setDefaultTimeout(15000);
        const q=id=>page.locator('#'+id);
        await q('tuner-a').click();
        await q('camera-store').check();
        await q('camera-review-opt').check();
        await q('camera-preview').click();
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
        await page.waitForFunction(()=>window.testStream.active&&document.getElementById('camera-elapsed').textContent.match(/^00:00:0[3-9]/));
        await q('camera-review').click();
        await page.waitForFunction(()=>/Recording continues|Try again/.test(document.getElementById('camera-review-note').textContent));
        const status=await q('camera-review-note').textContent();
        assert.match(status,/playback is muted/,status);
        await q('camera-review-video').waitFor({state:'visible'});
        assert(await q('camera-stop').isVisible());
        await page.waitForFunction(()=>{
            const v=document.getElementById('camera-review-video');return v.readyState>=1 && v.videoWidth>0;
        },null,{timeout:10000});
        await q('camera-review-video').evaluate(v=>v.play());
        await page.waitForFunction(()=>document.getElementById('camera-review-video').currentTime>0.1);
        assert(await page.evaluate(()=>window.testStream.active));
        const before=await counters();
        assert(before&&before.bytes>0);
        await q('camera-return').click();
        assert(await q('camera-video').isVisible());
        assert(await q('camera-review-video').isHidden());
        await page.waitForFunction(previous=>{
            const m=document.getElementById('camera-elapsed').textContent.match(/^(\d+):(\d+):(\d+) · ([\d,]+) bytes confirmed/);
            return m && (+m[1]*3600 + +m[2]*60 + +m[3])>previous.seconds && Number(m[4].replaceAll(',',''))>previous.bytes;
        },before,{timeout:10000});
        await q('camera-stop').click();
        await page.waitForFunction(()=>!document.getElementById('camera-load').hidden&&!document.getElementById('camera-load').disabled,null,{timeout:10000});
        const output=await q('camera-video').evaluate(v=>({duration:v.duration,src:v.currentSrc,live:!!v.srcObject}));
        assert(Number.isFinite(output.duration)&&output.duration>0,JSON.stringify(output));
        assert.match(output.src,/^blob:/);assert.equal(output.live,false);
        assert(await q('camera-save').isVisible());
        assert(await page.evaluate(()=>testStream.getTracks().every(t=>t.readyState==='ended')));
        assert.deepEqual(errors,[]);
        console.log('PASS stored camera recording, review, return live and final output');
    }finally{await browser.close();if(profile)rmSync(profile,{recursive:true,force:true});}
}
run().catch(error=>{console.error(error);process.exitCode=1;});
