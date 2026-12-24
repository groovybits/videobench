// SPDX-License-Identifier: LGPL-2.1-or-later
// Generated packet bins and float32 reference logits shared with the native model.
import assert from 'node:assert/strict';
import {triageTransport} from '../../lab/videobench/transport-ai.js';

const input=(indices,n=4)=>({packets:96000,errors:Array.from({length:96},(_,i)=>indices.includes(i)?n:0)});
const cases=[
    [input([27,28,29]),'localized',[7.5438204,-1.8981884,-11.091634]],
    [input([5,6,45,46,78]),'recurrent',[-8.4029455,14.387438,.44510496]],
    [input(Array.from({length:48},(_,i)=>2*i)),'distributed',[-14.414604,2.6956558,15.673612]],
    [input([20,21,22,23,24,25,26],2),'uncertain',[2.5892353,1.9353242,-6.1353946]],
];
for(const [data,label,expected] of cases) {
    const result=await triageTransport(data,'wasm');
    assert.equal(result.backend,'wasm');
    assert.equal(result.label,label);
    assert.equal(result.total,data.errors.reduce((a,b)=>a+b));
    for(let i=0;i<3;i++) assert(Math.abs(result.logits[i]-expected[i])<.0001);
    assert(Math.abs(result.probabilities.reduce((a,b)=>a+b)-1)<1e-6);
    assert.equal((await triageTransport(data)).label,label);
}
assert.deepEqual(await triageTransport(input([])),{label:'clear',backend:'observed',total:0});
for(const bad of [null,{},input([0],1),input([95],3),input([2],-1),input([0],1.2),input([2],96001),
    input([3],NaN),{...input([]),packets:959},{...input([]),packets:2000000},
    {...input([]),errors:new Array(96)},{...input([]),errors:Array(95).fill(0)}])
    assert.equal(await triageTransport(bad),null);
assert.equal(await triageTransport(input([2]),'remote'),null);
console.log('PASS Wasm transport triage · four synthetic shape controls and input guards.');

const {prioritizeNotes}=await import('../../lab/videobench/transport-ai.js');
let disposed=0;
const browser=reply=>({availability:async()=>'available',create:async()=>({
    prompt:async()=>reply,destroy(){disposed++;}
})});
const two=['first','second'];
assert.equal(await prioritizeNotes(two,browser('{"id":"1"}')),1);
assert.equal(await prioritizeNotes(two,browser('{"id":"6"}')),null);
assert.equal(await prioritizeNotes(two,browser('imagined score')),null);
assert.equal(await prioritizeNotes(two,{availability:async()=>'downloadable',create:()=>assert.fail()}),null);
assert.equal(disposed,3);
const cancel=new AbortController();
let started;
const ready=new Promise(resolve=>{started=resolve;});
const delayed=prioritizeNotes(two,{availability:async()=>'available',create:async()=>({
    prompt(){started();return new Promise(()=>{});},
    destroy(){disposed++;}
})},cancel.signal);
await ready;
cancel.abort();
assert.equal(await delayed,null);
assert.equal(disposed,4);
assert.equal(await prioritizeNotes(two,browser('{"id":"0"}')),0);
assert.equal(disposed,5);
console.log('PASS review validates evidence, skips unavailable models and releases an interrupted browser session before retry.');
const {suggestedChecks}=await import('../../lab/videobench/transport-ai.js');
assert.deepEqual(suggestedChecks('check audio sync and packet errors, skip VMAF').checks,
    {mux:true,audio:true,vmaf:false,ai:false});
assert.deepEqual(suggestedChecks('check live VMAF, audio and error patterns').checks,
    {mux:true,audio:false,vmaf:false,ai:true});
assert.equal(suggestedChecks('VMAF',true).checks.vmaf,false);
assert.equal(suggestedChecks('publish video quality'),null);
assert.equal(suggestedChecks('not sure'),null);

assert.deepEqual(suggestedChecks('check everything').checks,{mux:true,audio:true,vmaf:true,ai:true});
assert.deepEqual(suggestedChecks('All but VMAF').checks,{mux:true,audio:true,vmaf:false,ai:true});
assert.deepEqual(suggestedChecks('full analysis',true).checks,{mux:true,audio:false,vmaf:false,ai:true});

assert.deepEqual(suggestedChecks('skip VMAF').checks,{mux:true,ai:true,audio:true,vmaf:false});
assert.deepEqual(suggestedChecks('turn audio off',false,{audio:true,vmaf:true,mux:false,ai:false}).checks,
    {mux:false,ai:false,audio:false,vmaf:true});
