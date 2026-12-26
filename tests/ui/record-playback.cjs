// SPDX-License-Identifier: LGPL-2.1-or-later
// Run with node tests/ui/record-playback.cjs [--webkit]. Local fixtures only.
'use strict';
const assert=require('node:assert/strict');
const {execFileSync}=require('node:child_process');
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
        const input=join(folder,'portrait.mov'),old=join(folder,'old.mp4');
        ff('-f','lavfi','-i','testsrc2=s=360x640:r=30','-f','lavfi','-i','sine=sample_rate=48000',
            '-t','1','-c:v','libx264','-bf','0','-pix_fmt','yuv420p','-color_range','tv',
            '-colorspace','bt709','-color_primaries','bt709','-color_trc','bt709','-c:a','aac',input);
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
        await page.getByRole('button',{name:/Smaller file/}).click();
        assert(await q('encoder-copy-audio').isChecked());
        await q('encoder-preflight[data-state=ready]').waitFor();
        await page.evaluate(()=>{
            // Fail playback, not the encoder or the MP4/AAC verification.
            const create=URL.createObjectURL.bind(URL), revoke=URL.revokeObjectURL.bind(URL);
            const src=Object.getOwnPropertyDescriptor(HTMLMediaElement.prototype,'src');
            window.probes=[];
            window.failures=2;
            const files=new Map();
            window.File=new Proxy(File,{construct(target,args){
                const file=Reflect.construct(target,args);
                if (args[0].length===1 && args[0][0] instanceof ArrayBuffer) window.retryFile=file;
                return file;
            }});
            URL.createObjectURL=blob=>{
                if (blob===window.retryFile) window.savedRetry=true;
                const key=create(blob);files.set(key,blob);return key;
            };
            URL.revokeObjectURL=key=>{files.delete(key);revoke(key);};
            Object.defineProperty(HTMLMediaElement.prototype,'src',{...src,set(url){
                if (this.closest('#encoder-view')) {
                    if (!this.isConnected || !this.muted || !this.defaultMuted || !this.playsInline) throw Error('Detached or audible probe');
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
        async function record(expected) {
            await q('encoder-run').click();
            await q('encoder-status').filter({hasText:expected}).waitFor({timeout:45000}).catch(async e=>{
                throw Error(await q('encoder-status').textContent()+' '+e.message);
            });
            assert.equal(await q('encoder-view').locator('video').count(),0);
            assert(await page.evaluate(()=>probeReleased()));
        }
        await record(/could not decode.*B is unchanged/);
        assert.equal(await q('name-b').textContent(),'old.mp4');
        assert.equal(await page.evaluate(()=>probes.length),2);
        await page.evaluate(()=>{window.stopProbe=true;});
        await record(/Encoding cancelled/);
        assert.equal(await q('name-b').textContent(),'old.mp4');
        await page.evaluate(()=>{window.failures=1;});
        await record(/Copy ready in B/);
        assert.match(await q('name-b').textContent(),/360x640-1500k\.mp4$/);
        assert.equal(await page.evaluate(()=>probes.length),4);
        const [download]=await Promise.all([page.waitForEvent('download'),
            q('encoder-view').getByRole('button',{name:'Save MP4',exact:true}).click()]);
        const saved=join(folder,'saved.mp4');
        await download.saveAs(saved);
        assert(await page.evaluate(()=>window.savedRetry),'Should save the successfully tested file');
        const original=await page.evaluate(async()=>Array.from(new Uint8Array(await probes[2].file.arrayBuffer())));
        assert.deepEqual(readFileSync(saved),Buffer.from(original));
        ff('-xerror','-i',saved,'-map','0:v','-map','0:a','-f','null','-');
        await q('encoder-close').click();
        await q('play-b').click();
        await page.waitForFunction(()=>document.querySelector('#originals video')?.currentTime>0);
        assert.deepEqual(issues,[]);
        console.log('PASS',apple?'WebKit':'Chromium','MOV + AAC, 1500 kb/s, failed B preserved, byte-identical retry, independent B playback');
    } finally {
        try {await browser?.close();}
        finally {rmSync(folder,{recursive:true,force:true});}
    }
}
run().catch(error=>{console.error(error);process.exitCode=1;});
