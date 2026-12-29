// SPDX-License-Identifier: LGPL-2.1-or-later
// Run with node tests/ui/record-playback.cjs [--webkit]. Local fixtures only.
'use strict';
const assert=require('node:assert/strict');
const {quick}=require('./encoder-panels.cjs');
const {execFileSync}=require('node:child_process');
const {createHash}=require('node:crypto');
const {mkdtempSync,rmSync,readFileSync}=require('node:fs');
const {join}=require('node:path');
const {tmpdir}=require('node:os');
const {chromium,webkit}=require('playwright');
const apple=process.argv.includes('--webkit');
const ff=(...args)=>execFileSync('ffmpeg',['-nostdin','-v','error','-n','-threads','2',...args]);

async function run() {
    const folder=mkdtempSync(join(tmpdir(),'deck-b-'));
    let browser;
    try {
        const input=join(folder,'portrait.mov'),old=join(folder,'old.mp4'),hd=join(folder,'hd.mov');
        for (const [file,size] of [[input,'360x640'],[hd,'1080x1920']]) {
            ff('-f','lavfi','-i','testsrc2=s='+size+':r=30','-f','lavfi','-i','sine=sample_rate=48000',
                '-t','1','-c:v','libx264','-threads','2','-bf','0','-pix_fmt','yuv420p','-color_range','tv',
                '-colorspace','bt709','-color_primaries','bt709','-color_trc','bt709','-c:a','aac',file);
        }
        ff('-i',input,'-an','-c:v','copy',old);
        browser=apple?await webkit.launch({executablePath:process.env.WEBKIT_PATH}):
            await chromium.launch({executablePath:process.env.CHROME_PATH,args:['--disable-background-networking',
                '--disable-extensions','--host-resolver-rules=MAP * ~NOTFOUND']});
        const page=await browser.newPage({viewport:{width:390,height:844},isMobile:true,hasTouch:true,serviceWorkers:'block'});
        const issues=[];
        page.on('pageerror',e=>issues.push(e.message));
        page.setDefaultTimeout(20000);
        await page.context().route('**/*',route=>{
            const url=new URL(route.request().url());
            if (url.protocol==='blob:') return route.continue();
            if (url.origin!=='https://fixture.invalid' ||
                !/^\/videobench\/(?:engine\/)?[a-zA-Z0-9_-]+\.(?:html|css|js|wasm|webp)$/.test(url.pathname)) return route.abort();
            return route.fulfill({path:join(__dirname,'../../lab',url.pathname)});
        });
        await page.goto('https://fixture.invalid/videobench/index.html');
        const q=id=>page.locator('#'+id);
        await q('options-open').click();
        await q('auto-preview').uncheck();
        await q('options-close').click();
        await q('a').setInputFiles(input);
        await q('b').setInputFiles(old);
        await q('encoder-open').click();
        await quick(page);
        await page.getByRole('button',{name:/Smaller file/}).click();
        assert(await q('encoder-copy-audio').isChecked());
        await q('encoder-preflight[data-state=ready]').waitFor();
        await page.evaluate(()=>{
            // Exercise preload-only checks on a device without WebCodecs decoding.
            window.nativeDecoder=window.VideoDecoder;
            window.VideoDecoder=undefined;
            const play=HTMLMediaElement.prototype.play;
            window.playRequests=window.playEvents=0;
            HTMLMediaElement.prototype.play=function(...args){
                window.playRequests++;
                return play.apply(this,args);
            };
            document.addEventListener('play',()=>window.playEvents++,true);
            const create=URL.createObjectURL.bind(URL), revoke=URL.revokeObjectURL.bind(URL);
            const src=Object.getOwnPropertyDescriptor(HTMLMediaElement.prototype,'src');
            window.probes=[];
            window.failures=2;
            const files=new Map();
            window.File=new Proxy(File,{construct(target,args){
                const file=Reflect.construct(target,args);
                if (args[0].length===1 && args[0][0] instanceof ArrayBuffer) window.retryFile=file;
                else if (file.type==='video/mp4') window.writtenFile=file;
                return file;
            }});
            URL.createObjectURL=blob=>{
                if (blob===window.retryFile) window.savedRetry=true;
                if (blob===window.writtenFile) window.savedOriginal=true;
                const key=create(blob);files.set(key,blob);return key;
            };
            URL.revokeObjectURL=key=>{files.delete(key);revoke(key);};
            Object.defineProperty(HTMLMediaElement.prototype,'src',{...src,set(url){
                if (this.closest('#encoder-view')) {
                    if (!this.isConnected || !this.muted || !this.defaultMuted || !this.playsInline) throw Error('Detached or audible probe');
                    if (this.autoplay || this.preload!=='auto') throw Error('Expected preload only');
                    if (window.stopProbe) {
                        window.stopProbe=false;
                        queueMicrotask(()=>document.getElementById('encoder-stop').click());
                        return;
                    }
                    probes.push({url,file:files.get(url)});
                    if (window.failures-->0) return src.set.call(this,'blob:https://fixture.invalid/missing');
                }
                return src.set.call(this,url);
            }});
            window.probeReleased=()=>probes.every(p=>!files.has(p.url));
        });
        async function noPlayback() {
            assert.deepEqual(await page.evaluate(()=>[playRequests,playEvents]),[0,0],'Record must not start playback');
        }
        async function record(expected) {
            await q('encoder-run').click();
            await q('encoder-status').filter({hasText:expected}).waitFor({timeout:45000}).catch(async e=>{
                throw Error(await q('encoder-status').textContent()+' '+e.message);
            });
            assert.equal(await q('encoder-view').locator('video').count(),0);
            assert(await page.evaluate(()=>probeReleased()));
            await noPlayback();
        }
        const save=q('encoder-view').getByRole('button',{name:'Save MP4',exact:true});
        async function saveVerified(name,probe) {
            assert(await save.isVisible(),'Save MP4 missing for '+name);
            await page.evaluate(()=>{window.savedRetry=window.savedOriginal=false;});
            const [download]=await Promise.all([page.waitForEvent('download'),save.click()]);
            const saved=join(folder,name);
            await download.saveAs(saved);
            const digest=await page.evaluate(async i=>{
                const bytes=await (i===undefined?window.writtenFile:probes[i].file).arrayBuffer();
                return Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',bytes)));
            },probe);
            assert.deepEqual(createHash('sha256').update(readFileSync(saved)).digest(),Buffer.from(digest));
            ff('-xerror','-i',saved,'-map','0:v','-map','0:a','-f','null','-');
        }
        async function playB(width,height) {
            await q('encoder-close').click();
            await noPlayback();
            assert(await q('originals').isHidden());
            await q('play-b').click();
            await q('originals').locator('video').waitFor({state:'visible'});
            await page.waitForFunction(([w,h])=>{
                const video=document.querySelector('#originals video');
                return video?.currentTime>0 && video.videoWidth===w && video.videoHeight===h;
            },[width,height]);
            assert(await page.evaluate(()=>playRequests>0 && playEvents>0));
        }
        await record(/could not decode.*B is unchanged/);
        assert.equal(await q('name-b').textContent(),'old.mp4');
        assert.equal(await page.evaluate(()=>probes.length),2);
        await saveVerified('recovered.mp4',0);
        assert.equal(await q('name-b').textContent(),'old.mp4');
        await page.evaluate(()=>{window.stopProbe=true;});
        await record(/Encoding cancelled/);
        assert.equal(await q('name-b').textContent(),'old.mp4');
        assert(await save.isHidden(),'Cancellation must not offer a stale download');
        await page.evaluate(()=>{window.failures=1;});
        await record(/Copy ready in B/);
        assert.match(await q('name-b').textContent(),/360x640-1500k\.mp4$/);
        assert.equal(await page.evaluate(()=>probes.length),4);
        await saveVerified('retry.mp4',2);
        assert(await page.evaluate(()=>window.savedRetry),'Should save the successfully tested file');
        await playB(360,640);

        await page.evaluate(()=>{
            window.playRequests=window.playEvents=0;
            window.probes=[];
            window.writtenFile=null;
            window.firstFrames=[];
            // Observe the real decoder only after the new output has been written.
            window.VideoDecoder=new Proxy(window.nativeDecoder,{construct(target,[init]){
                if (!window.writtenFile) return new target(init);
                return new target({...init,output(frame){
                    firstFrames.push([frame.displayWidth,frame.displayHeight,frame.timestamp]);
                    init.output(frame);
                }});
            }});
        });
        await q('a').setInputFiles(hd);
        await q('encoder-open').click();
        await quick(page);
        await q('encoder-view').getByRole('button',{name:/Balanced/}).click();
        await q('encoder-preflight[data-state=ready]').waitFor();
        await record(/Copy ready in B/);
        assert.match(await q('name-b').textContent(),/1080x1920-4000k\.mp4$/);
        assert.equal(await page.evaluate(()=>probes.length),0,'Direct verification must not load a video element');
        assert.deepEqual(await page.evaluate(()=>firstFrames[0]),[1080,1920,0]);
        await saveVerified('direct.mp4');
        assert(await page.evaluate(()=>window.savedOriginal),'Should save the original directly verified file');
        await playB(1080,1920);
        assert.deepEqual(issues,[]);
        console.log('PASS',apple?'WebKit':'Chromium','MOV + AAC, failed B preserved with download, 1500k preload retry, 1080x1920 4000k direct decode, verified saves and B playback only on demand');
    } finally {
        try {await browser?.close();}
        finally {rmSync(folder,{recursive:true,force:true});}
    }
}
run().catch(error=>{console.error(error);process.exitCode=1;});
