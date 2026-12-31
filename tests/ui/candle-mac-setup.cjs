// Real player, generated B scan and simulated Mac host. No model or network provider.
const assert=require('node:assert/strict');
const {resolve}=require('node:path');
require('./local-player.cjs')(async p=>{
    await p.addInitScript(()=>{
        window.calls=[];
        window.webkit={messageHandlers:{
            videoBenchCapture:{async postMessage(m){
                if(m.op==='modelAvailability')return 'unsupported';
                if(m.op==='deliveryCapabilities')return null;
                return true;
            }},
            videoBenchCandle:{async postMessage(m){
                calls.push(m);
                if(m.op==='explain')return {id:m.id,status:'complete',suggestion:'2 and 3'};
                if(m.op==='clear')return {status:'cleared'};
                if(window.deferSetup)return new Promise(done=>window.finishSetup=done);
                return {status:'selected',model:'qwen-05'};
            }}
        }};
    });
    const q=id=>p.locator('#'+id),click=id=>q(id).click();
    const calls=()=>p.evaluate(()=>window.calls);
    const models=async()=>{
        await click('options-open');
        if(!await q('model-setup').evaluate(e=>e.open))await p.locator('#model-setup>summary').click();
    };
    await p.reload();
    await click('tab-ts');
    await q('ts-scan-b').setInputFiles(resolve(__dirname,'../../lab/videobench/candle-example-297.ts'));
    await q('report-mux-b').filter({hasText:'2 CC · 3 TEI'}).waitFor({state:'attached'});
    await click('tab-gsi');
    if(!await q('gi-review').evaluate(e=>e.open))await p.locator('#gi-review>summary').click();
    await q('gi-model').selectOption('standard');
    await q('reading-choice').selectOption('transport.b');
    const draft='How many continuity errors and TEI flags are in Tape B?';
    await q('gsi-question').fill(draft);
    await models();
    assert.deepEqual(await calls(),[]);
    assert.equal(await q('candle-mac-open').isVisible(),false);
    assert.equal(await q('candle-mac-install').innerText(),'Use Candle');
    for(const [button,op] of [['install','install'],['choose','select']]){
        if(button!=='install'){
            await click('options-close');
            await q('gi-model').selectOption('standard');
            await models();
        }
        const offset=(await calls()).length;
        await click('candle-mac-'+button);
        await q('candle-mac-note').filter({hasText:'0.5B selected'}).waitFor();
        assert.equal(await q('gi-model').inputValue(),'candle',op);
        assert.equal(await q('gi-auto-write').isChecked(),false);
        assert.equal(await q('gsi-question').inputValue(),draft);
        assert.deepEqual((await calls()).slice(offset),[{op}]);
    }
    await click('options-close');
    await click('gi-read');
    await q('gi-advice').filter({hasText:'Local model answer · 2 and 3'}).waitFor();
    assert.match(await q('gi-advice').innerText(),/2 continuity errors.*3 transport error indicators/);
    const requests=(await calls()).filter(r=>r.op==='explain');
    assert.equal(requests.length,1);
    assert.equal(requests[0].tape,'b');
    assert.equal(requests[0].question,draft);
    await q('gi-model').selectOption('standard');
    await models();
    await p.evaluate(()=>window.deferSetup=true);
    await click('candle-mac-install');
    await click('candle-mac-cancel');
    await p.evaluate(()=>window.finishSetup({status:'selected',model:'qwen-05'}));
    assert.equal(await q('gi-model').inputValue(),'standard');
    assert.match(await q('candle-mac-note').innerText(),/canceled/);
    assert.equal((await calls()).filter(r=>r.op==='explain').length,1);
    console.log('PASS Mac setup, restore, import, preserved draft, explicit Ask and cancellation');
},'empty');
