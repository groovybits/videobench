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
        browser=await webkit.launch({executablePath:process.env.WEBKIT_PATH});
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
            const test=window.testPhone={state:window.name || 'disabled',answer:'The recording contains 137 packets.',calls:[]};
            Object.defineProperty(window,'webkit',{value:{messageHandlers:{videoBenchNotes:{
                async postMessage(message) {
                    test.calls.push(message);
                    if (message.op==='modelAvailability') {
                        if (test.state==='error') throw Error('Model check failed');
                        if (test.state==='timeout') return new Promise(resolve=>{test.lateCheck=resolve;});
                    }
                    if(message.op==='answerReport' && test.hold) {
                        test.hold=false;
                        return new Promise(resolve=>{test.finishLate=resolve;});
                    }
                    return message.op==='modelAvailability'?test.state:test.answer;
                }
            }}}});
        });
        await page.goto(url+'#gsi');
        await q('options-view').waitFor();
        const calls=()=>page.evaluate(()=>testPhone.calls);
        assert.deepEqual(await calls(),[{op:'modelAvailability'}]);
        assert.equal(await q('gi-model').inputValue(),'standard');
        const apple=q('gi-model').locator('option[value="local"]');
        assert.match(await apple.textContent(),/Apple Intelligence.*Check setup/);
        assert(!await apple.isDisabled());
        assert.match(await q('apple-idle').textContent(),/Apple Intelligence is off/);
        await page.locator('#model-setup > summary').click();
        await q('model-status').filter({hasText:/Apple Intelligence is off/}).waitFor();
        assert(await q('ollama-setup').isHidden());
        assert(await q('model-install').isHidden());
        await page.evaluate(()=>{testPhone.state='available';});
        await q('model-check').click();
        await q('model-status').filter({hasText:/Text · ready/}).waitFor();
        assert.equal(await q('model-use').textContent(),'Use Apple Intelligence');
        assert.equal(await q('gi-model').locator('option[value="local"]').textContent(),'Apple Intelligence');
        await q('model-use').click();
        assert.equal(await q('gi-model').inputValue(),'local');
        await q('options-close').click();
        const buffer=Buffer.alloc(137*188+37,0xff);
        for(let i=0;i<buffer.length;i+=188)buffer.set([0x47,0x1f,0xff,0x10],i);
        await q('ts-scan-a').setInputFiles({name:'example.ts',mimeType:'video/mp2t',buffer});
        await q('report-mux-a').filter({hasText:/137 packets/}).waitFor({state:'attached'});
        await q('tab-report').click();
        assert.match(await q('gi-facts').innerText(),/137 packets/);
        await q('tab-gsi').click();
        if (!await q('gi-review').evaluate(el=>el.open)) await page.locator('#gi-review summary').click();
        const notes=async()=>{
            await q('gi-read').click();
            await page.locator('#gi-read:enabled').waitFor();
            return q('gi-notes').locator('li').allTextContents();
        };
        assert(!await q('gi-auto-write').isChecked());
        const advanced=page.locator('#prompt-settings > summary');
        assert(await q('gi-style').isHidden());
        await advanced.click();
        assert(await q('gi-style').isVisible());
        assert.equal(await q('gi-style').inputValue(),'plain');
        const question='How many packets were recorded?';
        await q('gsi-question').fill(question);
        await page.evaluate(()=>{testPhone.hold=true;});
        await q('gi-read').click();
        await page.waitForFunction(()=>!!testPhone.finishLate);
        await q('gi-cancel').click();
        await q('gi-status').filter({hasText:/Review canceled/}).waitFor();
        assert.equal(await q('gsi-question').inputValue(),question,'cancel keeps the draft');
        assert.match(await q('gi-notes').locator('li').first().textContent(),/137 packets/);
        const measured=await notes();
        assert.match(await q('gi-status').innerText(),/Apple Intelligence · Verify in Report/);
        await page.evaluate(()=>testPhone.finishLate('Late answer.'));
        assert.equal(await q('gi-advice').innerText(),'The recording contains 137 packets.');
        assert.match(measured[0],/137 packets/);
        assert.match(measured[1],/37 extra bytes/);
        assert.equal(await q('gsi-question').inputValue(),'','a successful reply clears the draft');
        await q('gsi-question').fill(question);
        await page.evaluate(()=>{testPhone.answer='There are 99999 packets.';});
        assert.deepEqual(await notes(),measured);
        assert.match(await q('gi-status').innerText(),/No usable answer/);
        assert.doesNotMatch(await q('gi-advice').innerText(),/99999/);
        const messages=await calls();
        const availability={op:'modelAvailability'};
        const {evidence}=messages[3];
        assert.match(evidence,/137 packets/);
        assert.doesNotMatch(evidence,/example|private|blob:|file:|https?:/);
        const answer={op:'answerReport',question,evidence};
        assert.deepEqual(messages,[availability,availability,availability,answer,{op:'cancelRank'},answer,answer]);
        await page.evaluate(()=>{testPhone.answer='Inspect the packet map to see how the stream is organized.';});
        if (!await q('gi-auto-write').isVisible()) await advanced.click();
        await q('gi-auto-write').check();
        await q('tab-report').click();
        await q('gi-written').filter({hasText:/Interpretation by Apple Intelligence.*Inspect the packet map/}).waitFor();
        assert.match(await q('gi-facts').innerText(),/137 packets/);
        assert.deepEqual((await calls()).at(-1),{
            op:'answerReport',evidence:'The transport scan includes packet counts.',
            question:'Suggest one specific check and explain why. Use no numbers. Do not predict playback, assume a fault or claim you viewed the recordings.'
        });
        await q('tab-gsi').click();
        if (!await q('gi-auto-write').isVisible()) await advanced.click();
        await q('gi-auto-write').uncheck();
        await q('tab-report').click();
        assert(await q('gi-written').isHidden());
        // Keep the selected writer, answer and draft even after a loss of availability.
        await q('tab-gsi').click();
        await q('gsi-question').fill('Keep this draft');
        const answerText=await q('gi-answer').textContent();
        const baseline=(await calls()).length;
        await page.evaluate(()=>{testPhone.state='disabled';});
        await q('model-open').click();
        await q('model-status').filter({hasText:/Apple Intelligence is off/}).waitFor();
        await q('options-close').click();
        assert.equal(await q('gi-model').inputValue(),'local');
        assert.equal(await q('gi-read').textContent(),'Model setup');
        assert(await q('apple-retry').isVisible());
        await q('gi-read').click();
        await q('options-view').waitFor();
        await q('options-close').click();
        for (const [state,pattern] of [['preparing',/preparing/],['unsupported',/iOS/],['ineligible',/not eligible/],
            ['unavailable',/unavailable/],['error',/Could not check/],['timeout',/Could not check/]]) {
            await page.evaluate(state=>{
                testPhone.state=state;
                if (state==='timeout') {
                    const later=window.setTimeout;
                    window.setTimeout=(fn,delay,...args)=>later(fn,delay===12000?40:delay,...args);
                }
            },state);
            await q('apple-retry').click();
            await page.waitForFunction(()=>!document.getElementById('apple-retry').disabled);
            assert.match(await q('apple-model-status').innerText(),pattern);
            assert.match(await apple.textContent(),/Apple Intelligence.*Check setup/);
            assert(!await apple.isDisabled());
            assert.equal(await q('gi-model').inputValue(),'local');
        }
        await page.evaluate(()=>{
            testPhone.state='available';
            document.dispatchEvent(new Event('visibilitychange'));
        });
        await q('apple-check').waitFor({state:'hidden'});
        await page.evaluate(()=>testPhone.lateCheck('disabled'));
        assert.equal(await apple.textContent(),'Apple Intelligence');
        assert.equal(await q('gsi-question').inputValue(),'Keep this draft');
        assert.equal(await q('gi-answer').textContent(),answerText);
        assert.equal(await q('gi-read').textContent(),'Send');
        assert((await calls()).slice(baseline).every(m=>m.op==='modelAvailability'));
        console.log('PASS disabled, preparing, unsupported, ineligible, unavailable, rejected and timed-out Apple checks, explicit retry, late result and foreground recovery');
        await page.evaluate(()=>{window.name='available';});
        await page.reload();
        await page.waitForFunction(()=>document.getElementById('gi-model').value==='local');
        assert.deepEqual(await calls(),[availability]);
        assert(!await q('gi-auto-write').isChecked());
        assert.deepEqual(errors,[]);
        console.log('PASS phone-only model setup, free-form answers, automatic summary, cancel, restart, late result rejection, fallback and local requests in mobile WebKit');
    } finally { server.kill(); await browser?.close(); }
}
run().catch(e=>{console.error(e);process.exitCode=1;});
