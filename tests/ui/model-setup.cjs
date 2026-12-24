// No real model or network. The browser owns installation and the app may
// only create a setup session after a user clicks the disclosed download.
const assert=require('node:assert/strict');
require('./local-player.cjs')(async page=>{
    const q=id=>page.locator('#'+id);
    const status=pattern=>q('model-status').filter({hasText:pattern}).waitFor();
    const calls=()=>page.evaluate(()=>window.setupTest.calls);
    const install=q('model-install'), check=q('model-check'), progress=q('model-progress');
    const reload=async()=>{
        await page.reload();
        await page.locator('#demo:enabled').waitFor({state:'attached'});
    };
    await page.addInitScript(()=>{
        const state=window.setupTest={calls:[],modes:['downloadable','downloadable']};
        Object.defineProperty(globalThis,'LanguageModel',{configurable:true,value:{
            async availability(options) {
                state.calls.push({check:options});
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
    await reload();
    await q('options-open').click();
    assert.deepEqual(await calls(),[]);
    await q('options-close').click();
    await require('./test-card.cjs')(page);
    await q('results').waitFor({timeout:30000});
    await q('tab-gsi').click();
    await page.locator('#gi-review[open] #gi-model').waitFor();
    assert.deepEqual(await calls(),[]);
    await q('model-open').click();
    await install.waitFor();
    assert(await page.locator('#model-setup[open] > summary').evaluate(el=>document.activeElement===el));
    assert.match(await q('model-help').innerText(),/several GB/);
    const text={type:'text',languages:['en']};
    const note={expectedInputs:[text],expectedOutputs:[text]};
    const vision={expectedInputs:[text,{type:'image'}],expectedOutputs:[text]};
    const probes=[{check:note},{check:vision}];
    await install.evaluate(button=>button.click());
    assert.deepEqual(await calls(),probes,'only a trusted user action may install');
    await install.click();
    await progress.waitFor();
    assert.equal(await progress.evaluate(el=>el.value),47);
    assert(await check.isDisabled() && await install.isDisabled());
    assert.deepEqual(await calls(),[...probes,{create:vision}]);
    await page.evaluate(()=>window.setupTest.finish());
    await status(/Text · ready.*Images · ready/);
    assert.deepEqual(await calls(),[...probes,{create:vision},'destroy',...probes]);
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
    await status(/browser model API is unavailable/);
    const previous=await q('model-action').innerText();
    await check.click();
    assert.notEqual(await q('model-action').innerText(),previous);
    assert.equal(await q('model-result').getAttribute('aria-busy'),'false');
    await q('model-use').click();
    assert.equal(await q('gi-model').inputValue(),'standard');
    assert.match(await q('model-action').innerText(),/Measured notes selected/);
    assert(await install.isHidden());
    assert.match(await q('model-help').innerText(),/Measured notes/);
    await q('options-close').click();
    await q('gi-read').click();
    await page.locator('#gi-notes li').first().waitFor();
    assert.equal((await calls()).filter(c=>c.create).length,2);

    // Native setup must not download browser weights. Text explanations and
    // fixed-category ranking use separate reply shapes.
    await page.addInitScript(()=>{
        const state=window.nativeTest={calls:[],status:'disabled',choice:1};
        window.webkit={messageHandlers:{videoBenchCapture:{async postMessage(message) {
            if (message.op==='answerReport') {
                state.input=message;
                return 'Check the bitrate of both files.';
            }
            if (!['modelAvailability','rankNotes'].includes(message.op)) return false;
            state.calls.push(message);
            return message.op==='modelAvailability'?state.status:state.choice;
        }}}};
    });
    await reload();
    await q('options-open').click();
    assert.deepEqual(await page.evaluate(()=>nativeTest.calls),[]);
    await page.locator('#model-setup > summary').click();
    await status(/Apple Intelligence is off/);
    assert(await install.isHidden());
    await page.evaluate(()=>{nativeTest.status='available';});
    await check.click();
    await status(/Text · ready/);
    assert.equal(await q('model-use').textContent(),'Use Apple Intelligence');
    assert.equal(await q('gi-model').locator('option[value="local"]').textContent(),'Apple Intelligence');
    await q('model-use').click();
    assert.equal(await q('gi-model').inputValue(),'local');
    assert(await install.isHidden());
    const indices=await page.evaluate(async()=>{
        const {rankNativeNotes}=await import('./experiment.js');
        const lines=['23 preview pairs · 1 unpaired range.', 'Deck B · 120 packets. 3 mux errors.'];
        const good=await rankNativeNotes(lines);
        nativeTest.choice=2;
        return [good,await rankNativeNotes(lines),await rankNativeNotes(['unknown',lines[0]])];
    });
    assert.deepEqual(indices,[1,null,null]);
    const capability={op:'modelAvailability'}, rank={op:'rankNotes',keys:['gap','muxError']};
    assert.deepEqual(await page.evaluate(()=>nativeTest.calls),[capability,capability,rank,rank]);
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
    console.log('PASS opt-in setup, progress, refresh, failure, measured fallback and native text answers');
});
