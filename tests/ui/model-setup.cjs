// No real model or network. The browser owns installation and the app may
// only create a setup session after a user clicks the disclosed download.
const assert=require('node:assert/strict');
require('./local-player.cjs')(async page=>{
    const q=id=>page.locator('#'+id);
    const scan=async()=>{
        const buffer=Buffer.alloc(137*188,255);
        for(let i=0;i<buffer.length;i+=188)buffer.set([0x47,0x1f,0xff,0x10],i);
        await q('ts-scan-a').setInputFiles({name:'setup.ts',mimeType:'video/mp2t',buffer});
        await q('report-mux-a').filter({hasText:'137 packets'}).waitFor({state:'attached'});
    };
    const status=pattern=>q('model-status').filter({hasText:pattern}).waitFor();
    const calls=()=>page.evaluate(()=>window.setupTest.calls);
    const text={type:'text',languages:['en']};
    const note={expectedInputs:[text],expectedOutputs:[text]};
    const vision={expectedInputs:[text,{type:'image'}],expectedOutputs:[text]};
    const probes=[{check:note},{check:vision}];
    const install=q('model-install'), check=q('model-check'), progress=q('model-progress');
    const reload=async()=>{
        await page.reload();
        await page.locator('#show-tapes:enabled').waitFor({state:'attached'});
    };
    await page.addInitScript(()=>{
        if (window.name==='writer-pending') Object.defineProperty(navigator,'platform',{value:'MacIntel'});
        const state=window.setupTest={calls:[],modes:window.name==='writer-ready'?
            ['available','unavailable']:['downloadable','downloadable']};
        Object.defineProperty(globalThis,'LanguageModel',{configurable:true,value:{
            async availability(options) {
                state.calls.push({check:options});
                if (window.name==='writer-pending') return new Promise(resolve=>{state.ready=resolve;});
                const value=state.modes[options.expectedInputs.length-1];
                if (value==='denied') throw Error('unsupported modality');
                return value;
            },
            async create({monitor,...options}) {
                state.calls.push({create:options});
                if (state.fail) throw Error('download failed');
                const events=new EventTarget();
                monitor(events);
                events.dispatchEvent(Object.assign(new Event('downloadprogress'),{loaded:.47}));
                await new Promise(resolve=>{state.finish=resolve;});
                state.modes=['available','available'];
                return {destroy(){state.calls.push('destroy');}};
            }
        }});
    });
    await page.evaluate(()=>{window.name='writer-ready';});
    await reload();
    assert.equal(await q('gi-model').inputValue(),'local','An installed browser writer takes priority');
    assert.deepEqual(await calls(),[{check:note}],'No image probe, download or session at startup');
    assert(!await q('gi-auto-write').isChecked());
    // A browser model can finish checking while the operator drafts a question.
    await page.evaluate(()=>{window.name='writer-pending';});
    await reload();
    await scan();
    await q('tab-gsi').click();
    assert.equal(await q('gi-model').inputValue(),'standard');
    await q('gsi-question').fill('Keep this question');
    await page.evaluate(()=>setupTest.ready('available'));
    await q('gi-model').locator('option[value="local"]').waitFor({state:'attached'});
    assert.equal(await q('gi-model').inputValue(),'standard');
    assert.equal(await q('gsi-question').inputValue(),'Keep this question');
    assert.deepEqual(await calls(),[{check:note}]);
    await page.evaluate(()=>{window.name='';});
    await reload();
    await q('options-open').click();
    assert.deepEqual(await calls(),[{check:note}]);
    assert.equal(await q('gi-model').locator('option[value="local"]').count(),0);
    await q('options-close').click();
    await scan();
    await q('tab-gsi').click();
    await page.locator('#gi-review[open] #gi-model').waitFor();
    assert.deepEqual(await calls(),[{check:note}]);
    await q('model-open').click();
    await install.waitFor();
    assert(await page.locator('#model-setup[open] > summary').evaluate(el=>document.activeElement===el));
    assert.match(await q('model-help').innerText(),/several GB/);
    await install.evaluate(button=>button.click());
    assert.deepEqual(await calls(),[{check:note},...probes],'only a trusted user action may install');
    await install.click();
    await progress.waitFor();
    assert.equal(await progress.evaluate(el=>el.value),47);
    assert(await check.isDisabled() && await install.isDisabled());
    assert.deepEqual(await calls(),[{check:note},...probes,{create:vision}]);
    await page.evaluate(()=>window.setupTest.finish());
    await status(/Text · ready.*Images · ready/);
    assert.deepEqual(await calls(),[{check:note},...probes,{create:vision},'destroy',...probes]);
    assert(await progress.isHidden() && await install.isHidden());

    await page.evaluate(()=>{window.setupTest.modes=['downloadable','denied'];window.setupTest.fail=true;});
    await check.click();
    await status(/Text · download available.*Images · could not check/);
    await install.click();
    await status(/Setup did not finish/);
    assert.deepEqual((await calls()).filter(c=>c.create),[{create:vision},{create:note}]);
    assert(await install.isEnabled() && await progress.isHidden());
    await page.evaluate(()=>{window.setupTest.modes=['downloading','unavailable'];});
    await check.click();
    await status(/Text · downloading/);
    assert(await install.isHidden());
    await page.evaluate(()=>{delete globalThis.LanguageModel;});
    await check.click();
    await status(/This browser cannot answer directly.*Use Measurements/);
    const previous=await q('model-action').innerText();
    await check.click();
    assert.notEqual(await q('model-action').innerText(),previous);
    assert.equal(await q('model-result').getAttribute('aria-busy'),'false');
    await q('model-use').click();
    assert.equal(await q('gi-model').inputValue(),'standard');
    assert.match(await q('model-action').innerText(),/Selected · Measurements/);
    assert(await install.isHidden());
    assert.match(await q('model-help').innerText(),/Measured notes/);
    await q('options-close').click();
    await q('gi-read').click();
    await page.locator('#gi-notes li').first().waitFor({state:'attached'});
    assert.equal((await calls()).filter(c=>c.create).length,2);

    // Native setup must not download browser weights. Text explanations and
    // fixed-category ranking use separate reply shapes.
    await page.addInitScript(()=>{
        const state=window.nativeTest={calls:[],status:window.name || 'disabled',choice:1};
        window.webkit={messageHandlers:{videoBenchCapture:{async postMessage(message) {
            if (message.op==='answerReport') {
                state.input=message;
                return 'Check the bitrate of both files.';
            }
            if (!['modelAvailability','rankNotes'].includes(message.op)) return false;
            state.calls.push(message);
            if (message.op==='modelAvailability' && state.status==='failed') throw Error('Check failed');
            if (message.op==='modelAvailability' && state.status==='pending')
                return new Promise(resolve=>{state.finish=resolve;});
            return message.op==='modelAvailability'?state.status:state.choice;
        }}}};
    });
    await reload();
    await q('options-open').click();
    assert.deepEqual(await page.evaluate(()=>nativeTest.calls),[{op:'modelAvailability'}]);
    assert.equal(await q('gi-model').inputValue(),'standard');
    await page.locator('#model-setup > summary').click();
    await status(/Apple Intelligence is off/);
    const apple=q('gi-model').locator('option[value="local"]');
    assert.match(await apple.textContent(),/Apple Intelligence.*Check setup/);
    assert(!await apple.isDisabled());
    assert.match(await q('apple-model-status').textContent(),/System Settings/);
    assert(await install.isHidden());
    await page.evaluate(()=>{nativeTest.status='available';});
    await check.click();
    await status(/Text · ready/);
    assert.equal(await q('model-use').textContent(),'Use Apple Intelligence');
    assert.equal(await q('gi-model').locator('option[value="local"]').textContent(),'Apple Intelligence');
    assert.equal(await q('gi-model').inputValue(),'local','Ready after a recheck on an untouched device');
    assert(await q('gi-auto-write').isChecked());
    assert.equal(await page.evaluate(()=>nativeTest.input),undefined,'No summary before measurements');
    await page.evaluate(()=>{
        nativeTest.changes=0;
        document.getElementById('gi-model').addEventListener('change',()=>++nativeTest.changes);
    });
    await q('model-use').click();
    assert.equal(await page.evaluate(()=>nativeTest.changes),0,'Reaffirming the current source must not clear the chat');
    assert.equal(await q('gi-model').inputValue(),'local');
    assert(await install.isHidden());
    const indices=await page.evaluate(async()=>{
        const {rankNativeNotes}=await import('./experiment.js');
        const lines=['Deck A · 137 packets. No mux errors counted.', 'Deck B · 120 packets. 3 mux errors.'];
        const good=await rankNativeNotes(lines);
        nativeTest.choice=2;
        return [good,await rankNativeNotes(lines),await rankNativeNotes(['unknown',lines[0]])];
    });
    assert.deepEqual(indices,[1,null,null]);
    const capability={op:'modelAvailability'}, rank={op:'rankNotes',keys:['muxClear','muxError']};
    assert.deepEqual(await page.evaluate(()=>nativeTest.calls),[capability,capability,capability,rank,rank]);
    assert.deepEqual(await calls(),[]);
    await q('options-close').click();
    const textAnswer=await page.evaluate(async()=>{
        const {appleAnswer}=await import('./report-model.js');
        const ask=q=>appleAnswer(q,'A used 20 kb/s.',new AbortController().signal);
        return [await ask('What should I compare?'),await ask('private.mov')];
    });
    assert.deepEqual(textAnswer,['Check the bitrate of both files.',null]);
    assert.deepEqual(await page.evaluate(()=>nativeTest.input),{
        op:'answerReport',question:'What should I compare?',evidence:'A used 20 kb/s.'
    });
    // No real weights. Complete a cached search restore after Apple readiness.
    await page.addInitScript(()=>{
        // WebKit may return a fresh factory wrapper after the init script.
        Object.defineProperty(IDBFactory.prototype,'databases',{
            configurable:true,value:async()=>[{name:'ensomnia-gsi-tinybert-v1'}]
        });
        const Original=window.Worker;
        window.Worker=class {
            constructor(url,settings) {
                if(!String(url).includes('/gsi-worker.js')) return new Original(url,settings);
            }
            postMessage({action}) {
                if (action!=='restore') throw Error('Only cache restore is expected');
                window.finishRestore=()=>this.onmessage({data:{ready:true,stored:true,backend:'Test'}});
            }
        };
    });
    await page.evaluate(()=>{window.name='available';});
    await reload();
    assert.deepEqual(await page.evaluate(()=>nativeTest.calls),[capability]);
    assert.equal(await q('gi-model').inputValue(),'local');
    assert(await q('gi-auto-write').isChecked());
    assert.deepEqual(await calls(),[]);
    await page.evaluate(()=>window.finishRestore());
    await q('gsi-download').filter({hasText:/Saved in this browser/}).waitFor({state:'attached'});
    assert.equal(await q('gi-model').inputValue(),'local','Cache restore must not switch to note search');
    assert(await q('gi-auto-write').isChecked());

    // Simulate a slow system reply. A question already in progress is private
    // and must survive the late reply.
    await page.evaluate(()=>{window.name='pending';});
    await reload();
    await page.evaluate(()=>{
        const field=document.getElementById('gsi-question');
        field.value='Keep my question';
        field.dispatchEvent(new Event('input'));
        nativeTest.finish('available');
    });
    await page.waitForFunction(()=>!document.getElementById('model-check').disabled);
    assert.equal(await q('gsi-question').inputValue(),'Keep my question');
    assert.equal(await q('gi-model').inputValue(),'standard');
    assert.deepEqual(await page.evaluate(()=>nativeTest.calls),[capability]);
    assert(!await q('gi-auto-write').isChecked());
    assert.equal(await page.evaluate(()=>nativeTest.input),undefined);
    // Summarize has no input event. Its answer must survive a late readiness reply.
    await reload();
    await scan();
    await q('tab-gsi').click();
    await q('gi-read').click();
    await q('gi-advice').waitFor();
    const measured=await q('gi-advice').innerText();
    await page.evaluate(()=>nativeTest.finish('available'));
    await page.waitForFunction(()=>!document.getElementById('model-check').disabled);
    assert.equal(await q('gi-model').inputValue(),'standard');
    assert(await q('gi-advice').isVisible());
    assert.equal(await q('gi-advice').innerText(),measured);
    assert.deepEqual(await page.evaluate(()=>nativeTest.calls),[capability]);
    assert(!await q('gi-auto-write').isChecked());
    assert.equal(await page.evaluate(()=>nativeTest.input),undefined);
    // Reverse the order. Explicit use of TinyBERT must survive Apple readiness.
    await reload();
    await page.evaluate(()=>window.finishRestore());
    await q('gsi-download').filter({hasText:/Saved in this browser/}).waitFor({state:'attached'});
    assert.equal(await q('gi-model').inputValue(),'standard');
    await scan();
    await q('tab-gsi').click();
    await q('gi-read').click();
    await q('gi-advice').waitFor();
    const answer=await q('gi-advice').innerText();
    const source=await q('gi-from').innerText();
    await q('options-open').click();
    await q('gsi-install').click();
    await page.evaluate(()=>nativeTest.finish('available'));
    await page.waitForFunction(()=>!document.getElementById('model-check').disabled);
    assert.equal(await q('gi-model').inputValue(),'tinybert');
    assert(!await q('gi-auto-write').isChecked());
    assert.deepEqual(await page.evaluate(()=>nativeTest.calls),[capability]);
    assert.match(await q('model-action').textContent(),/Selected · Search notes · TinyBERT/);
    await page.evaluate(()=>{nativeTest.status='failed';});
    await q('gsi-writer').click();
    await status(/Could not check Apple Intelligence/);
    assert.match(await q('model-action').innerText(),/Selected · Search notes · TinyBERT/);
    assert.deepEqual(await page.evaluate(()=>nativeTest.calls),[capability,capability]);
    await q('options-close').click();
    assert.equal(await q('gi-model').inputValue(),'tinybert');
    assert(await q('apple-check').isHidden());
    assert(await q('gi-advice').isVisible());
    assert.equal(await q('gi-advice').innerText(),answer);
    assert.equal(await q('gi-from').innerText(),source);
    assert.equal(await page.evaluate(()=>nativeTest.input),undefined);
    console.log('PASS text-only startup, browser and Apple defaults, explicit setup, cached search, draft and reply races');
},'empty');
