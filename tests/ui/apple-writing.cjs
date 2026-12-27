// The web app can select text, never invoke a system model by itself.
// Run with Chromium and with VIDEOBENCH_WEBKIT=1 on an isolated origin.
const assert=require('node:assert/strict');
require('./local-player.cjs')(async p=>{
    const q=id=>p.locator('#'+id);
    await p.setViewportSize({width:390,height:844});
    await p.addInitScript(()=>{
        Object.defineProperty(navigator,'platform',{value:'iPhone'});
        Object.defineProperty(navigator,'userAgent',{value:'Mozilla/5.0 (iPhone) AppleWebKit/605.1.15 CriOS/154 Mobile'});
        Object.defineProperty(window,'LanguageModel',{value:window.name==='writer-ready'?{
            async availability(){return 'available';},
            async create(){throw Error('Unexpected writer request');}
        }:undefined});
        Object.defineProperty(navigator,'clipboard',{value:{writeText:async s=>{window.copied=s;}}});
    });
    await p.reload();
    const packets=async count=>{
        const buffer=Buffer.alloc(count*188,255);
        for(let i=0;i<buffer.length;i+=188)buffer.set([0x47,0x1f,0xff,0x10],i);
        await q('ts-scan-a').setInputFiles({name:'private-program.ts',mimeType:'video/mp2t',buffer});
        await q('report-mux-a').filter({hasText:count+' packets'}).waitFor({state:'attached'});
        await q('tab-gsi').click();
    };
    await q('tab-gsi').click();
    assert(await q('apple-idle').isVisible());
    await packets(137);
    assert(await q('apple-tools').isVisible());
    assert.equal(await q('gi-model').inputValue(),'standard');
    assert.equal(await q('gi-model').getAttribute('aria-describedby'),'answer-route');
    assert.match(await q('answer-route').innerText(),/written summary.*Writing Tools.*Select report text.*Summarize/);
    assert(await q('gsi-question').isVisible() && await q('gsi-question').isEditable());
    assert(await q('gsi-question').evaluate(el=>{
        const box=el.getBoundingClientRect();
        return box.top>=0 && box.bottom<=innerHeight && el!==document.activeElement;
    }),'The question should be on screen without taking focus');
    if(process.env.APPLE_QUESTION_PROOF)await p.screenshot({path:process.env.APPLE_QUESTION_PROOF});
    await q('gsi-question').fill('What did the scan find?');
    await q('gi-model').selectOption('writing-tools');
    assert.equal(await q('gi-model').inputValue(),'writing-tools');
    assert.equal(await q('gi-model').getAttribute('aria-describedby'),'apple-how');
    assert(await q('apple-how').isVisible());
    assert(!await q('gi-auto-write').isChecked());
    assert(!await q('report-auto-apple').isChecked());
    assert.deepEqual(await q('gi-model').locator('option').allTextContents(),
        ['Measurements','Apple Intelligence · Writing Tools']);
    assert(await q('gi-chat').isHidden());
    assert(await q('apple-select').isVisible());
    assert.equal(await q('gi-model').locator('option:disabled').count(),0);
    if(process.env.APPLE_PROOF)await q('gi-review').screenshot({path:process.env.APPLE_PROOF});
    assert.equal(await q('apple-select').textContent(),'Select report text');
    await q('apple-select').evaluate(el=>el.click());
    assert(await q('apple-copy').isHidden());
    await q('apple-select').click();
    assert.match(await q('apple-text').inputValue(), /137 packets/);
    await q('apple-done').click();
    await q('model-open').click();
    await q('model-use').filter({hasText:'Use measured notes'}).waitFor();
    await q('options-close').click();
    assert.equal(await q('gi-model').inputValue(),'writing-tools');
    await q('apple-chat').click();
    assert.equal(await q('gsi-question').inputValue(),'What did the scan find?');
    await q('gsi-question').fill('');
    assert.equal(await q('gi-model').inputValue(),'standard');
    assert.equal(await q('gi-model').getAttribute('aria-describedby'),'answer-route');
    assert.match(await q('answer-route').innerText(),/without an AI writer.*Writing Tools/);
    const switches=()=>p.locator('#options-view input[id^=auto-]').evaluateAll(els=>els.map(el=>el.checked));
    const originalChecks=await switches();
    await p.locator('#gi-ideas [data-topic=quality]').click();
    assert.match(await q('question-context').innerText(),/No VMAF score/);
    assert.equal(await q('question-links').innerText(),'Open VMAF →');
    await q('question-links').locator('button').click();
    await q('vmaf-view').waitFor();
    await q('vmaf-close').click();
    assert.match(await q('gsi-question').inputValue(),/VMAF/);
    await q('gsi-question').fill('Which MPEG-TS packets are present?');
    assert.match(await q('question-context').innerText(),/A scanned/);
    assert.equal(await q('question-links').locator('button').count(),0);
    await q('gsi-question').fill('Does audio drift?');
    assert.match(await q('question-links').innerText(),/Check audio/);
    assert.deepEqual(await switches(),originalChecks);
    await q('gsi-question').fill('An unsent private question');
    assert(await q('question-checks').isHidden());
    await q('gi-model').selectOption('writing-tools');
    assert(await q('apple-select').isVisible());
    await q('gi-model').selectOption('standard');
    assert.equal(await q('gsi-question').inputValue(),'An unsent private question');
    await p.locator('#apple-tools > summary').click();
    assert(await q('gi-chat').isVisible());
    assert(await q('apple-select').isVisible());
    assert(await q('apple-copy').isHidden());
    assert.equal(await p.evaluate(()=>window.copied),undefined);
    await p.locator('#apple-tools > summary').click();
    assert(await q('gi-chat').isVisible());
    assert.equal(await q('gsi-question').inputValue(),'An unsent private question');
    await p.locator('#apple-tools > summary').click();
    if(process.env.APPLE_SOURCE_PROOF)await q('gi-review').screenshot({path:process.env.APPLE_SOURCE_PROOF});
    await q('apple-select').click();
    const selected=()=>q('apple-text').evaluate(el=>document.activeElement===el && el.selectionStart===0 && el.selectionEnd===el.value.length);
    assert(await selected());
    const original=await q('apple-text').inputValue();
    assert.match(original,/137 packets/);
    assert.doesNotMatch(original,/private|\.ts|https?:|blob:|file:/i);
    assert.equal(await p.evaluate(()=>window.copied),undefined);
    await q('apple-text').fill('My edited description');
    await p.locator('#apple-tools > summary').click();
    await p.locator('#apple-tools > summary').click();
    assert.equal(await q('apple-text').inputValue(),'My edited description');
    assert(await q('apple-text').evaluate(el=>parseInt(getComputedStyle(el).backgroundColor.match(/\d+/)[0])<85));
    await q('apple-copy-text').click();
    assert.equal(await p.evaluate(()=>window.copied),'My edited description');
    await q('apple-done').click();
    assert.equal(await q('apple-text').inputValue(),'');
    assert.equal(await q('gsi-question').inputValue(),'An unsent private question');
    await q('apple-select').click();
    assert.equal(await q('apple-text').inputValue(),original);
    assert(await selected());
    assert(await p.evaluate(()=>document.documentElement.scrollWidth<=innerWidth));
    await packets(138);
    assert(await q('apple-copy').isHidden());
    assert.equal(await q('apple-text').inputValue(),'');
    await p.locator('#apple-tools > summary').click();
    await q('apple-select').click();
    assert.match(await q('apple-text').inputValue(),/138 packets/);
    // Keep the default for a browser with a ready writer.
    await p.evaluate(()=>{window.name='writer-ready';});
    await p.reload();
    await packets(137);
    assert.equal(await q('gi-model').inputValue(),'local');
    assert(await q('gsi-question').isVisible());
    assert(!await q('gi-auto-write').isChecked());
    await p.evaluate(()=>{window.name='';});
    console.log('PASS iPhone web Measurements default, explicit Writing Tools, preserved draft and ready browser writer');
    // The iOS bridge supplies answers directly. Search installation should
    // neither change this choice nor discard an in-progress question.
    await p.addInitScript(()=>{
        window.nativeCalls=[];
        // Only the search installation handoff matters here, not model weights.
        const Original=window.Worker;
        window.Worker=class {
            constructor(url,settings) {
                if (!String(url).includes('/gsi-worker.js')) return new Original(url,settings);
            }
            postMessage({action}) {
                if (action!=='install') throw Error('Unexpected search request');
                this.onmessage({data:{ready:true,stored:false,backend:'Test'}});
            }
            terminate() {}
        };
        Object.defineProperty(window,'webkit',{configurable:true,value:{messageHandlers:{
            videoBenchNotes:{async postMessage(request){
                window.nativeCalls.push(request);
                if (request.op==='modelAvailability')return 'available';
                if (request.op==='answerReport')return 'Check the transport timing.';
            }}
        }}});
    });
    await p.reload();
    await packets(137);
    assert(await q('apple-tools').isHidden());
    assert.equal(await q('gi-model').locator('option[value=writing-tools]').count(),0);
    assert.equal(await q('gi-model').inputValue(),'local');
    assert.equal(await q('gi-model').locator('option:checked').textContent(),'Apple Intelligence');
    const answers=()=>p.evaluate(()=>nativeCalls.filter(request=>request.op==='answerReport'));
    await q('gi-written').filter({hasText:'Check the transport timing.'}).waitFor({state:'attached'});
    const automatic=await answers();
    assert.equal(automatic.length,1);
    assert.equal(automatic[0].question,'');
    assert.match(automatic[0].evidence,/137 packets/);
    assert.doesNotMatch(JSON.stringify(automatic),/private-program/);
    assert(await q('gi-auto-write').isVisible() && await q('gi-auto-write').isChecked());
    await q('gi-auto-write').uncheck();
    await q('gsi-question').fill('What should I check first?');
    await q('options-open').click();
    await q('gsi-writer').click();
    assert(await q('model-setup').evaluate(panel=>panel.open));
    assert.deepEqual(await answers(),automatic);
    await q('gsi-install').click();
    await q('gsi-download').filter({hasText:/Saved in this browser|This tab only/}).waitFor({state:'attached',timeout:20000});
    await q('options-close').click();
    assert.equal(await q('gi-model').inputValue(),'local');
    assert.equal(await q('gsi-question').inputValue(),'What should I check first?');
    assert.deepEqual(await answers(),automatic);
    await q('gi-read').click();
    await q('gi-status').filter({hasText:/Apple Intelligence · Verify in Report/}).waitFor();
    assert.deepEqual((await answers()).map(request=>request.question),['','What should I check first?']);
    assert(await q('gi-style').isHidden() && await q('gi-auto-write').isVisible());
    assert(!await q('gi-auto-write').isChecked());
    const answer=await q('gi-advice').innerText();
    await q('gsi-question').fill('A second unsent question');
    for (const mode of ['standard','local','local']) {
        await q('gi-model').selectOption(mode);
        assert.equal(await q('gsi-question').inputValue(),'A second unsent question');
        assert.equal(await q('gi-advice').innerText(),answer);
        assert(await q('gi-answer').isVisible());
    }
    assert.deepEqual((await answers()).map(request=>request.question),['','What should I check first?']);
    console.log('PASS simulated native Apple Intelligence, preserved draft and explicit answer');
    console.log('PASS iPhone web selection, scoped report copy, draft isolation, source reset and offline controls');
},'empty');
