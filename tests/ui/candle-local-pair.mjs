// Bridge lifecycle tests. A controlled worker supplies receipts, never weights.
import assert from 'node:assert/strict';
import {test} from 'node:test';
import {webBridge,webChoice,webReceipt} from '../../lab/videobench/candle-web.js';

const choice={model:webChoice.id,recordSha256:webChoice.recordSha256};
function pair(){
    return {...choice,weights:{size:491400032},tokens:{size:7031645}};
}
function setup(t){
    const jobs=[],events=[],controls={},selections=[];
    const $=id=>controls[id]??=( {files:[],set value(v){assert.equal(v,'');this.files=[];}} );
    class ControlledWorker {
        constructor(url){this.url=url.pathname;jobs.push(this);}
        postMessage(m){this.message=m;}
        terminate(){this.ended=true;}
        checked(receipt=webReceipt){
            assert(this.url.endsWith('/candle-check.js'));
            this.onmessage({data:{step:'checked',weightsSha256:receipt.weightsSha256,tokenizerSha256:receipt.tokenizerSha256}});
        }
        send(step,receipt){this.onmessage({data:{step,receipt}});}
    }
    const old={Worker:globalThis.Worker,window:globalThis.window};
    globalThis.window={addEventListener(k,f){events[k]=f;}};
    globalThis.Worker=ControlledWorker;
    t.after(()=>{for (const [k,v] of Object.entries(old)) {
        if (v===undefined) delete globalThis[k]; else globalThis[k]=v;
    }});
    const app={busy:false};
    const bridge=webBridge($,flag=>selections.push(flag),()=>app.busy);
    function manual(p){
        $('candle-weights').files=[p.weights];
        $('candle-tokens').files=[p.tokens];
        $('candle-tokens').onchange();
    }
    async function verifyCurrent(p){
        const {signal}=new AbortController();
        const run=bridge.inspect(choice,signal),job=jobs.at(-1);
        job.send('ready');
        assert(job.url.endsWith('/candle-worker.js'));
        assert.equal(job.message.weights,p.weights);
        assert.equal(job.message.tokens,p.tokens);
        job.send('verified',webReceipt);
        assert.deepEqual(await run,webReceipt);
        bridge.release(signal);
        assert(job.ended);
    }
    return {bridge,jobs,events,manual,verifyCurrent,selections,app,$};
}
test('a verified local pair works through the same Ask bridge without selected inputs',async t=>{
    const {bridge,jobs,manual,verifyCurrent,selections,$,events}=setup(t);
    const prior=pair(),incoming=pair();
    assert(!bridge.hasPair());
    manual(prior);await verifyCurrent(prior);
    const use=bridge.selectLocal(incoming,new AbortController().signal);
    jobs.at(-1).send('ready');
    assert.deepEqual(selections,[false,true]);
    jobs.at(-1).checked();
    assert.equal((await use).state,'ready');
    assert(bridge.hasPair() && jobs.at(-1).ended);
    assert.equal($('candle-weights').files.length+$('candle-tokens').files.length,0);
    assert.deepEqual(selections,[false,true,true]);
    await verifyCurrent(incoming);
    events.pagehide();
    assert(!bridge.hasPair());
});
test('aborts, capture, wrong tokenizer or receipt and late completion preserve the prior pair',async t=>{
    const {bridge,jobs,verifyCurrent,manual,selections,$,app}=setup(t);
    const prior=pair();manual(prior);
    for (const action of ['abort','capture','invalid','digest']) {
        const controller=new AbortController();
        const use=bridge.selectLocal(pair(),controller.signal),job=jobs.at(-1);
        job.send('ready');
        if (action==='abort') controller.abort();
        if (action==='capture') bridge.interruptSelection();
        if (action==='invalid') job.send('untrusted');
        if (action==='digest') job.checked({...webReceipt,tokenizerSha256:'wrong'});
        assert.notEqual((await use).state,'ready');
        assert(job.ended);
        job.checked();
        assert.match($('candle-note').textContent,/Previous files still selected/);
        assert.deepEqual(selections,[false,true]);
        await verifyCurrent(prior);
    }
    app.busy=true;
    assert.equal((await bridge.selectLocal(pair(),new AbortController().signal)).state,'busy');
    app.busy=false;
    await verifyCurrent(prior);
});
test('a superseded check cannot select after replacement or Clear',async t=>{
    const {bridge,jobs,manual,verifyCurrent,$}=setup(t);
    const bad={...pair(),tokens:{size:1}},signal=new AbortController().signal;
    manual(bad);assert(!bridge.hasPair());
    assert.equal((await bridge.selectLocal(bad,signal)).state,'untrusted');
    assert.equal(jobs.length,0);
    const a=bridge.selectLocal(pair(),signal),first=jobs.at(-1);
    first.send('ready');
    const b=bridge.selectLocal(pair(),signal),second=jobs.at(-1);
    first.checked();assert(!bridge.hasPair());
    const replacement=pair();
    manual(replacement);
    second.checked();
    for (const result of await Promise.all([a,b])) assert.notEqual(result.state,'ready');
    await verifyCurrent(replacement);
    const c=bridge.selectLocal(pair(),signal),third=jobs.at(-1);
    third.send('ready');
    $('candle-clear').onclick();
    third.checked();
    assert.notEqual((await c).state,'ready');
    assert(!bridge.hasPair());
});
