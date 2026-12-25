// Local model, real browser worker. No phone, account or recording required.
const assert=require('node:assert/strict');
const {spawn}=require('node:child_process');
const {once}=require('node:events');
const {createInterface}=require('node:readline');
const {join}=require('node:path');
const {chromium,webkit}=require('playwright');
const out=process.env.GSI_PROOF;
async function test(url,type) {
    const browser=await type.launch(type===webkit?{}:{
        executablePath:process.env.CHROME_PATH,args:['--disable-background-networking','--mute-audio']});
    try {
        const context=await browser.newContext({viewport:{width:390,height:844},isMobile:true,hasTouch:true});
        const requests=[], issues=[];
        const files=/\/engine\/gsi(?:-v1\.bin|\.wasm)$/;
        let corrupt=false,hold=false,loseGPU=false;
        await context.route('**/*',async route=>{
            const r=route.request();
            if (r.url().startsWith('blob:')) return route.continue();
            if (new URL(r.url()).origin!==new URL(url).origin || r.method()!=='GET' || r.postData()) {
                issues.push(r.url()); return route.abort();
            }
            // Simulate a browser losing its WebGPU adapter after installation.
            if (loseGPU && new URL(r.url()).pathname.endsWith('/engine/gsi-gpu.js')) {
                return route.fulfill({contentType:'text/javascript',body:
                    'export async function createAccelerator(){throw Error("GPU unavailable")}'});
            }
            if (files.test(r.url())) {
                requests.push(r.url());
                if (hold) return route.abort();
                if (corrupt) {
                    const response=await route.fetch(), bytes=await response.body();
                    bytes[23]^=1;
                    return route.fulfill({response,body:bytes});
                }
            }
            return route.continue();
        });
        const page=await context.newPage();
        page.setDefaultTimeout(16000);
        const q=id=>page.locator('#'+id);
        page.on('pageerror',e=>issues.push(e.message));
        page.on('console',e=>{if(e.type()==='error')console.error(type.name(),e.text().slice(0,160));});
        // Keep one request pending to test cancellation deterministically.
        // The next request uses the unmodified cached worker and real weights.
        await page.addInitScript(()=>{
            const send=Worker.prototype.postMessage;
            Worker.prototype.postMessage=function(...args){
                if (args[0]?.action==='rank' && window.holdRank) {
                    window.holdRank=false;
                    window.rankPaused=true;
                    return;
                }
                return send.apply(this,args);
            };
        });
        await page.goto(url+'#gsi');
        const options=async()=>{
            const btn=q('options-open');
            if (!await btn.isVisible()) await page.locator('[aria-controls="options-view"]:visible').first().click();
            else await btn.click();
        };
        const wait=async re=>{
            try {await q('gsi-download').filter({hasText:re}).waitFor({state:'attached'});}
            catch(e){console.error('Actual state:',await q('gsi-download').textContent()); throw e;}
        };
        await q('options-view').waitFor();
        const install=q('gsi-install');
        if(out) await page.screenshot({path:join(out,type.name()+'-install.png')});
        await install.evaluate(el=>el.click());
        assert.deepEqual(requests,[],'a synthetic click must not install');
        if(type===chromium) {
            hold=true;
            await install.click();
            await wait(/Could not install/);
            hold=false;
            corrupt=true;
            await install.click();
            await wait(/verification/);
            corrupt=false;
            assert.equal(await page.evaluate(async()=>(await indexedDB.databases()).some(d=>d.name==='ensomnia-gsi-tinybert-v1')),false);
            requests.length=0;
        }
        const initialSource=await q('gi-model').inputValue();
        assert(['standard','writing-tools'].includes(initialSource));
        await install.click();
        await wait(/Saved in this browser/);
        console.log(type.name(),await q('gsi-download').textContent());
        assert.equal(requests.length,2);
        assert.equal(await q('gi-model').inputValue(),initialSource,'Installing note search must not switch sources');
        assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),true);
        if(out) await page.screenshot({path:join(out,type.name()+'-setup.png')});
        loseGPU=type===chromium;
        await page.reload();
        await wait(/Saved in this browser/);
        assert.equal(await q('gi-model').inputValue(),initialSource,'A cached search model is not a writer preference');
        if (!await q('options-view').isVisible()) await options();
        await install.click();
        assert.equal(await q('gi-model').inputValue(),'tinybert');
        await q('options-close').click();
        assert.equal(requests.length,2,'reload must not download the model again');
        const buffer=Buffer.alloc(137*188+37,0xff);
        for(let i=0;i<buffer.length;i+=188)buffer.set([0x47,0x1f,0xff,0x10],i);
        await q('ts-scan-a').setInputFiles({name:'synthetic.ts',mimeType:'video/mp2t',buffer});
        await q('report-mux-a').filter({hasText:/137 packets/}).waitFor({state:'attached'});
        await q('tab-gsi').click();
        if(!await q('gi-review').evaluate(el=>el.open)) await page.locator('#gi-review summary').click();
        const explain=async (question,single=false)=>{
            await q('gsi-question').fill(question);
            if (single) await q('gsi-question').press('Enter');
            else await q('gi-read').tap();
            await page.locator('#gi-read:enabled').waitFor();
            assert(await q('gi-advice').isVisible());
            assert(await q('gi-response').evaluate(el=>{
                const r=el.getBoundingClientRect();
                return document.activeElement===el && r.top>=0 && r.bottom<=innerHeight;
            }),'the answer should receive focus and be readable on a small screen');
            assert(await q('gi-notes').locator('button').first().evaluate(el=>{
                const r=el.getBoundingClientRect();
                return r.top>=0 && r.bottom<=innerHeight;
            }),'the first measurement should be available to tap');
            const notes=await q('gi-notes').locator('li').allTextContents();
            const status=await q('gi-status').textContent();
            console.log(type.name(),question || 'Default',status,notes.map(t=>t.slice(0,32)));
            assert.match(status,single?/One finding\. TinyBERT was not needed/:loseGPU?/TinyBERT · WebAssembly/:/TinyBERT · Web(GPU|Assembly)/);
            return notes;
        };
        // A whole-report summary reads measurements directly, even when the
        // model is ready. The following topic request still reaches TinyBERT.
        await page.evaluate(()=>window.holdRank=true);
        await q('gsi-question').fill('Summary please');
        await q('gi-read').tap();
        await q('gi-status').filter({hasText:/Summary from measurements/}).waitFor();
        assert.match(await q('gi-advice').innerText(),/137 packets · 0 mux errors, 0 programs, 1 PID · 37 trailing bytes/);
        assert.match(await q('gi-advice').innerText(),/Open MPEG-TS/);
        assert.equal(await q('gi-notes').locator('li').count(),2);
        assert.equal(await page.evaluate(()=>window.holdRank),true,'summary needs no inference');
        await q('gsi-question').fill('');
        await q('gi-read').tap();
        await page.waitForFunction(()=>window.rankPaused);
        await q('gi-cancel').tap();
        await q('gi-status').filter({hasText:/Review canceled.*measured notes/}).waitFor();
        assert.match(await q('gi-notes').locator('li').first().innerText(),/137 packets/);
        assert(await q('gi-cancel').isHidden());
        const notes=await explain('');
        assert.equal(requests.length,2,'restart uses cached weights');
        assert.match(notes[0],/37 extra bytes/);
        assert.match(notes[1],/137 packets/);
        assert.match(await q('gi-advice').innerText(),/last complete packet/);
        await q('gi-plan-toggle').tap();
        assert.equal(await q('gi-measured').textContent(),notes[0]);
        assert.match(await q('gi-question').innerText(),/incomplete packet/);
        assert(await q('gi-plan').evaluate(e=>e.scrollWidth<=e.clientWidth+1));
        assert(await q('gi-rates').isHidden(),'TS counters alone cannot justify an encoding trial');
        await q('gi-pick').selectOption('1');
        assert.equal(await q('gi-measured').textContent(),notes[1]);
        assert.match(await q('gi-question').innerText(),/PCR spacing/);
        const before=await q('auto-mux').isChecked();
        await q('gi-settings').tap();
        await q('options-view').waitFor();
        assert.match(await q('setup-proposal').textContent(),/TS on/);
        assert.match(await q('setup-request').inputValue(),/TS packets/);
        assert(!/137|37|synthetic/.test(await q('setup-request').inputValue()));
        await q('setup-request').fill('Audio only');
        assert.match(await q('setup-proposal').textContent(),/TS off/);
        await q('options-close').tap();
        assert.equal(await q('auto-mux').isChecked(),before,'review must not apply switches');
        assert.equal(await q('gi-measured').textContent(),notes[1]);
        await q('gi-plan-toggle').tap();
        assert(await q('gi-plan').isHidden());
        const clocks=await explain('What was the PCR timing and clock spacing?');
        assert.deepEqual(clocks,[notes[1],notes[0]]);
        assert.match(await q('gi-advice').innerText(),/PCR spacing/);
        assert.deepEqual(await explain('What was the PCR timing and clock spacing?'),clocks);
        assert.deepEqual(await explain('Did the file end with an incomplete packet?'),notes);
        if(out) {await q('gi-review').scrollIntoViewIfNeeded();await page.screenshot({path:join(out,type.name()+'-report.png')});}
        await q('gsi-question').fill('Tell me about the transport clock');
        assert.match(await q('gi-prompt').innerText(),/incomplete packet/);
        assert.match(await q('gi-advice').innerText(),/last complete packet/);
        assert.equal(await q('gi-history').locator('article').count(),5);
        assert.equal(await q('gi-notes').locator('li').count(),2);
        await q('ts-scan-a').setInputFiles({name:'whole.ts',mimeType:'video/mp2t',buffer:buffer.subarray(0,136*188)});
        await q('report-mux-a').filter({hasText:/136 packets/}).waitFor({state:'attached'});
        await q('tab-gsi').click();
        if(!await q('gi-review').evaluate(el=>el.open)) await page.locator('#gi-review summary').click();
        const one=await explain('What was the PCR timing?',true);
        assert.equal(one.length,1);
        assert.match(one[0],/136 packets/);
        assert.match(await q('gi-advice').innerText(),/PCR spacing/);
        await q('gi-model').selectOption('standard');
        assert(await q('gi-answer').isVisible());
        assert.match(await q('gi-advice').innerText(),/PCR spacing/);
        assert.equal(await q('gi-notes').locator('li').count(),1);
        await q('gi-model').selectOption('tinybert');
        await options();
        await q('gsi-remove').click();
        await wait(/Model removed/);
        await page.reload();
        await options();
        assert.equal(await q('gi-model').inputValue(),'standard');
        assert.equal(await page.evaluate(async()=>(await indexedDB.databases()).some(d=>d.name==='ensomnia-gsi-tinybert-v1')),false);
        assert.equal(requests.length,2);
        assert.deepEqual(issues,[]);
        console.log('PASS',type.name(),'install, cache reuse, cancel and restart, editable experiment, measured evidence, removal and privacy');
    } finally { await browser.close(); }
}
(async()=>{
    const server=spawn('python3',['-B','tools/serve.py','--port','0'],{cwd:join(__dirname,'../..'),stdio:['ignore','pipe','inherit']});
    let failure=false;
    try {
        const [url]=await once(createInterface({input:server.stdout}),'line',{signal:AbortSignal.timeout(8000)});
        for (const type of [chromium,webkit]) {
            try {await test(url,type);}
            catch(err) {console.error(type.name(),err);failure=true;}
        }
    } finally {server.kill();}
    if(failure)process.exitCode=1;
})().catch(e=>{console.error(e);process.exitCode=1;});
