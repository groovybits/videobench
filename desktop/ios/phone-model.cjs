// SPDX-License-Identifier: LGPL-2.1-or-later
// Mobile WebKit with only the phone's notes handler. No Apple model is called.
const assert = require('node:assert/strict');
const {spawn} = require('node:child_process');
const {once} = require('node:events');
const {createInterface} = require('node:readline');
const {join} = require('node:path');
const {webkit} = require('playwright');

async function run() {
    const server=spawn('python3',['-B','tools/serve.py','--port','0'],{
        cwd:join(__dirname,'../..'),stdio:['ignore','pipe','inherit']});
    let browser;
    try {
        const [url]=await Promise.race([
            once(createInterface({input:server.stdout}),'line',{signal:AbortSignal.timeout(8000)}),
            once(server,'exit').then(()=>{throw Error('Local server failed to start');})
        ]);
        assert.match(url,/^http:\/\/127\.0\.0\.1:\d+\/videobench\/$/);
        browser=await webkit.launch();
        const page=await browser.newPage({viewport:{width:390,height:844},isMobile:true,hasTouch:true});
        const errors=[];
        page.setDefaultTimeout(10000);
        const q=id=>page.locator('#'+id);
        page.on('pageerror',e=>errors.push(e.message));
        await page.route('**/*',route=>{
            const r=route.request();
            if (r.url().startsWith('blob:') || new URL(r.url()).origin===new URL(url).origin && r.method()==='GET') return route.continue();
            errors.push(r.url());
            return route.abort();
        });
        await page.addInitScript(()=>{
            const test=window.testPhone={state:'disabled',index:1,calls:[]};
            Object.defineProperty(window,'webkit',{value:{messageHandlers:{videoBenchNotes:{
                async postMessage(message) {
                    test.calls.push(message);
                    if(message.op==='rankNotes' && test.hold) {
                        test.hold=false;
                        return new Promise(resolve=>{test.finishLate=resolve;});
                    }
                    return message.op==='modelAvailability'?test.state:test.index;
                }
            }}}});
        });
        await page.goto(url+'#gsi');
        await q('options-view').waitFor();
        const calls=()=>page.evaluate(()=>testPhone.calls);
        assert.deepEqual(await calls(),[]);
        await page.locator('#model-setup summary').click();
        await q('model-status').filter({hasText:/Apple Intelligence is off/}).waitFor();
        assert(await q('ollama-setup').isHidden());
        assert(await q('model-install').isHidden());
        await page.evaluate(()=>{testPhone.state='available';});
        await q('model-check').click();
        await q('model-status').filter({hasText:/Text · ready/}).waitFor();
        await q('model-use').click();
        assert.equal(await q('gi-model').inputValue(),'local');
        await q('options-close').click();
        const buffer=Buffer.alloc(137*188+37,0xff);
        for(let i=0;i<buffer.length;i+=188)buffer.set([0x47,0x1f,0xff,0x10],i);
        await q('ts-scan-a').setInputFiles({name:'example.ts',mimeType:'video/mp2t',buffer});
        await q('report-mux-a').filter({hasText:/137 packets/}).waitFor({state:'attached'});
        await q('tab-report').click();
        if (!await q('gi-review').evaluate(el=>el.open)) await page.locator('#gi-review summary').click();
        const notes=async()=>{
            await q('gi-read').click();
            await q('gi-read').filter({hasText:'Explain results'}).waitFor();
            return q('gi-notes').locator('li').allTextContents();
        };
        await page.evaluate(()=>{testPhone.hold=true;});
        await q('gi-read').click();
        await page.waitForFunction(()=>!!testPhone.finishLate);
        await q('gi-cancel').click();
        await q('gi-status').filter({hasText:/Review canceled/}).waitFor();
        assert.match(await q('gi-notes').locator('li').first().textContent(),/137 packets/);
        const sorted=await notes();
        assert.match(await q('gi-status').innerText(),/Apple Intelligence/);
        await page.evaluate(()=>testPhone.finishLate(0));
        assert.deepEqual(await q('gi-notes').locator('li').allTextContents(),sorted);
        assert.match(sorted[0],/37 extra bytes/);
        assert.match(sorted[1],/137 packets/);
        await page.evaluate(()=>{testPhone.index=42;});
        assert.deepEqual(await notes(),[sorted[1],sorted[0]]);
        const availability={op:'modelAvailability'}, rank={op:'rankNotes',keys:['muxClear','tail']};
        assert.deepEqual(await calls(),[availability,availability,rank,{op:'cancelRank'},rank,rank]);
        assert.deepEqual(errors,[]);
        console.log('PASS phone-only model setup, category routing, cancel, restart, late result rejection, fallback and local requests in mobile WebKit');
    } finally { server.kill(); await browser?.close(); }
}
run().catch(e=>{console.error(e);process.exitCode=1;});
