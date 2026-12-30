// Synthetic packet counters and a controlled bridge. No weights or network.
import assert from 'node:assert/strict';
import {test} from 'node:test';
import {candleAnswers} from '../../lab/videobench/candle-answers.js';

import {webChoice,webReceipt as attestation} from '../../lab/videobench/candle-web.js';
function fixture() {
    const a={packets:297,programs:1,pids:5,errors:[1,1],cc:1,tei:1};
    const b={...a,cc:0,tei:0,errors:[0,0]};
    const view={report:{mux:{a,b}},revision:5,field:'transport.a',selection:webChoice.id,busy:false};
    const sent=[];
    const bridge={
        release(){},
        inspect(data){sent.push(data);return attestation;},
        suggest(data){
            sent.push(data);
            return {request:data.request,recordSha256:data.recordSha256,field:data.reading.field,check:'continuity'};
        }
    };
    return {a,b,view,sent,bridge,ui:candleAnswers({current:()=>view,bridge})};
}
const counts='How many continuity errors and TEI flags?';
const first='Tape A · 1 continuity error · 1 transport error indicator · 297 packets scanned.';
const second='Tape B · 0 continuity errors · 0 transport error indicators · 297 packets scanned.';
test('direct answer stays authoritative and only aggregate evidence enters the bridge',async()=>{
    const {ui,sent,view}=fixture();
    const {initial,settled}=ui.ask(counts);
    assert.equal(initial.text,first);
    const answer=await settled;
    assert.equal(answer.text,first);
    assert.equal(answer.state,'ready');
    assert.match(answer.suggestion,/continuity counters/);
    assert.deepEqual(Object.keys(sent[0]).sort(),['model','recordSha256']);
    assert.deepEqual(Object.keys(sent[1]).sort(),['checks','model','reading','recordSha256','request']);
    assert.deepEqual(sent[1].reading,{field:'transport.a',values:[2],packets:297});
    assert.deepEqual(sent[1].checks,['programs','continuity']);
    view.field='transport.b';ui.refresh();
    const fresh=ui.ask(counts);
    assert.equal(fresh.initial.text,second);
    assert.equal((await fresh.settled).text,second);
    assert.deepEqual(sent[3].reading,{...sent[1].reading,field:'transport.b',values:[0]});
});
test('whole report can resolve one explicitly named tape, never guess either',async()=>{
    const {ui,sent,view}=fixture();
    view.field='';
    assert.match((await ui.ask(counts).settled).text,/Specify Tape/);
    assert.equal(sent.length,0);
    const answer=await ui.ask('How many continuity errors are in Tape A?').settled;
    assert.equal(answer.text,'Tape A · 1 continuity error · 297 packets scanned.');
    assert.equal(sent[1].reading.field,'transport.a');
});
test('unknown count or conflicting selection cannot trigger a suggestion',async()=>{
    const {ui,sent,a}=fixture();
    assert.match((await ui.ask('TEI on Tape B?').settled).text,/requested deck/);
    for (const val of [null,-1,NaN,undefined,999]) {
        a.cc=val;
        const r=await ui.ask(counts).settled;
        assert.match(r.text,/continuity error count unavailable · 1 transport error indicator/);
        assert.equal(r.suggestion,null);
    }
    assert.equal(sent.length,0);
});
test('discard a suggestion if the CC/TEI split changes without changing the total',async()=>{
    const {ui,a,bridge}=fixture();
    const suggest=bridge.suggest;
    bridge.suggest=data=>{a.cc=0;a.tei=2;return suggest(data);};
    const answer=await ui.ask(counts).settled;
    assert.equal(answer.state,'stale');assert.equal(answer.text,'');assert.equal(answer.suggestion,null);
});
test('late A cannot displace B, even if the old bridge ignores abort',async()=>{
    const {ui,view,bridge}=fixture();
    const suggest=bridge.suggest;
    let release;
    bridge.suggest=data=>new Promise(resolve=>{release=()=>resolve(suggest(data));});
    const old=ui.ask(counts);
    await new Promise(resolve=>setImmediate(resolve));
    view.field='transport.b';ui.refresh();
    bridge.suggest=suggest;
    const fresh=await ui.ask(counts).settled;
    release();
    assert.equal((await old.settled).state,'stale');
    assert.equal((await old.settled).text,'');
    assert.equal(fresh.text,second);
});
test('busy or untrusted local model leaves the measured answer untouched',async()=>{
    const {ui,view,sent,bridge}=fixture();
    view.busy=true;
    const held=await ui.ask(counts).settled;
    assert.equal(held.state,'busy');assert.equal(held.text,first);assert.equal(sent.length,0);
    view.busy=false;
    bridge.inspect=()=>({...attestation,platform:'unsupported'});
    const rejected=await ui.ask(counts).settled;
    assert.equal(rejected.state,'untrusted');assert.equal(rejected.text,first);assert.equal(rejected.suggestion,null);
});
