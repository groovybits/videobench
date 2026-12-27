// SPDX-License-Identifier: LGPL-2.1-or-later
// Generated TS packets only. Hold native replies to inspect exactly what crossed the bridge.
'use strict';
const assert=require('node:assert/strict');
require('./local-player.cjs')(async page=>{
    const q=id=>page.locator('#'+id);
    const report=q('report-auto-apple'), guide=q('gi-auto-write'), menu=q('gi-model');
    const hint=async (id,words)=>{
        assert.equal(await menu.getAttribute('aria-describedby'),id);
        assert(await q(id).isVisible());
        assert.match(await q(id).innerText(),words);
    };
    await page.addInitScript(()=>{
        const {handler,state}=JSON.parse(window.name);
        const mock=window.appleTest={state,jobs:[],cancels:0,checks:0};
        const bridge={postMessage(message){
            if (message.op==='modelAvailability') {
                mock.checks++;
                return Promise.resolve(mock.state);
            }
            if (message.op==='answerReport')
                return new Promise(resolve=>mock.jobs.push({message,resolve}));
            if (message.op==='cancelRank') mock.cancels++;
            return Promise.resolve(false);
        }};
        Object.defineProperty(window,'webkit',{configurable:true,value:{messageHandlers:{[handler]:bridge}}});
        Object.defineProperty(window,'LanguageModel',{configurable:true,value:undefined});
    });
    const scan=async n=>{
        const buffer=Buffer.alloc(188*n,255);
        for(let i=0;i<n;i++)buffer.set([0x47,1,0,16+((i+(i>=45?2:0))&15)],188*i);
        await q('ts-scan-a').setInputFiles({name:'private-source.ts',mimeType:'video/mp2t',buffer});
        await q('report-mux-a').filter({hasText:n+' packets'}).waitFor({state:'attached'});
        await q('tab-report').click();
        await q('gi-facts').filter({hasText:n+' packets'}).waitFor();
    };
    const resume=async()=>{
        const before=await page.evaluate(()=>{
            const count=appleTest.checks;
            appleTest.state='available';
            window.dispatchEvent(new PageTransitionEvent('pageshow',{persisted:true}));
            return count;
        });
        await page.waitForFunction(n=>appleTest.checks>n && !document.getElementById('model-check').disabled,before);
    };
    const switches=async checked=>{
        assert.equal(await guide.isChecked(),checked,'LLM AI switch');
        assert.equal(await report.isChecked(),checked,'Report switch');
        assert(!await q('ollama-auto').isChecked());
    };
    const count=()=>page.evaluate(()=>appleTest.jobs.length);
    const quiet=async expected=>{
        // Allow the 500 ms summary debounce to expire before a negative assertion.
        await page.waitForTimeout(750);
        assert.equal(await count(),expected);
    };
    const request=async(index,n)=>{
        await page.waitForFunction(i=>appleTest.jobs.length>i,index);
        assert.equal(await count(),index+1);
        const message=await page.evaluate(i=>appleTest.jobs[i].message,index);
        assert.equal(message.question,'');
        assert.ok(message.evidence.includes(n+' packets'));
        assert.match(await q('gi-facts').textContent(),/Check packet section/);
        assert.match(message.evidence,/1 mux error/);
        assert.doesNotMatch(message.evidence,/packet section/);
        assert.doesNotMatch(JSON.stringify(message),/private-source|unsent question|Draft a post/i);
    };
    const reply=(index,text)=>page.evaluate(([i,value])=>appleTest.jobs[i].resolve(value),[index,text]);
    for (const [handler,state] of [['videoBenchNotes','available'],['videoBenchCapture','disabled']]) {
        await page.evaluate(config=>{window.name=JSON.stringify(config);},{handler,state});
        await page.reload();
        await page.waitForFunction(()=>appleTest.checks && !document.getElementById('model-check').disabled);
        assert.equal(await count(),0);
        await scan(137);
        if (state==='disabled') {
            assert.equal(await menu.inputValue(),'standard');
            assert(await report.isHidden());
            await switches(false);
            await q('tab-gsi').click();
            await hint('answer-route',/on this device without an AI writer/);
            await q('tab-report').click();
            await quiet(0);
            await resume();
        }
        assert.equal(await menu.inputValue(),'local');
        assert(await report.isVisible());
        await switches(true);
        await request(0,137);
        await reply(0,'Inspect the program map.');
        await q('gi-written').filter({hasText:'Inspect the program map.'}).waitFor();
        await resume();
        await quiet(1);

        await report.uncheck();
        await switches(false);
        assert(await q('gi-written').isHidden());
        await q('tab-gsi').click();
        assert(await guide.isVisible());
        assert(!await q('prompt-settings').evaluate(el=>el.open));
        assert.equal(await q('prompt-settings').locator('#gi-auto-write').count(),0);
        await q('gsi-question').fill('Keep this unsent question');
        await guide.check();
        await switches(true);
        await request(1,137);
        assert.equal(await q('gsi-question').inputValue(),'Keep this unsent question');
        await q('tab-report').click();
        await q('report-writer').filter({hasText:'Stop summary'}).click();
        await switches(false);
        assert.equal(await page.evaluate(()=>appleTest.cancels),1);
        await reply(1,'Stale summary.');
        await resume();
        await switches(false);
        assert.equal(await q('gi-written').textContent(),'');
        assert.equal(await q('gsi-question').inputValue(),'Keep this unsent question');

        await scan(139);
        await switches(false);
        await quiet(2);
        await report.check();
        await switches(true);
        await request(2,139);
        await q('tab-gsi').click();
        await guide.uncheck();
        await switches(false);
        assert.equal(await page.evaluate(()=>appleTest.cancels),2);
        await reply(2,'Another stale summary.');
        // Expose only the menu choices. No discovery, paired server or model is required.
        await menu.evaluate(el=>{
            for(const mode of ['paired-text','ollama'])
                if (!el.querySelector('option[value="'+mode+'"]')) el.add(new Option(mode,mode));
        });
        for (const mode of ['paired-text','ollama','standard','local']) {
            await menu.selectOption(mode);
            await switches(false);
            if (mode==='paired-text') {
                assert(await guide.isHidden());
                assert(await q('answer-route').isHidden());
                await hint('gi-disclosure',/shares .* with your paired computer/);
            } else if (mode==='ollama') {
                await hint('answer-route',/Local Ollama receives your question and readings.*Choose Measurements/);
            } else if (mode==='standard') {
                await hint('answer-route',/on this device without an AI writer/);
            } else {
                await hint('answer-route',/question and readings stay on this device.*Choose Measurements/);
            }
        }
        await resume();
        await q('tab-report').click();
        assert(await report.isVisible());
        await switches(false);
        await quiet(3);
        assert.equal(await q('gi-written').textContent(),'');

        // A post requires an explicit Send, even with automatic summaries enabled.
        await q('tab-gsi').click();
        await q('prompt-settings').locator('summary').first().click();
        await q('prompt-task').selectOption({label:'Draft a post'});
        await guide.check();
        await resume();
        await scan(141);
        await quiet(3);
        assert(await q('gi-written').isHidden());

        // Leaving an enabled Apple writer must never grant that setting to another writer.
        await q('tab-gsi').click();
        assert(await guide.isChecked());
        await menu.selectOption('ollama');
        await switches(false);
        await menu.selectOption('local');
        assert(await guide.isChecked());
        await menu.selectOption('paired-text');
        await switches(false);
        await q('tab-report').click();
        assert(await report.isHidden());
        await quiet(3);
        console.log('PASS',handler,'Apple-only auto-summary, opt-out, resume, cancellation and draft privacy');
    }
},'empty');
