// node tests/record-recipe.mjs. No media, server, codec process or browser.
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {runInThisContext} from 'node:vm';
import {localRecordRecipe,checkRecordingEncoder} from '../lab/videobench/quick-encode.js';

const base={from:'a',to:'b',codec:'h264',container:'mp4',bitrate_kbps:4000,copyAudio:true};
const requested=[];
const unexpected=()=>assert.fail('Planning must not open a file, start a job or make a request.');
for (const name of ['fetch','File','Worker','XMLHttpRequest','WebSocket','showSaveFilePicker'])
    globalThis[name]=unexpected;
globalThis.VideoEncoder=class {
    constructor() { unexpected(); }
    static async isConfigSupported(settings) {
        requested.push(settings);
        return {supported:settings.bitrate!==8000000};
    }
};

const input={source:'Synthetic metadata',width:640,height:360,rate:30};
const signal=new AbortController().signal;
for (const request of [base,{...base,from:'b',to:'a',width:1080,height:1920,copyAudio:false}]) {
    const plan=localRecordRecipe(Object.freeze(request));
    assert.notEqual(plan,request);
    assert(Object.isFrozen(plan));
    assert.deepEqual(plan,request);
    assert.deepEqual(localRecordRecipe(JSON.parse(JSON.stringify(plan))),plan);
    assert.equal(requested.length,0);
    const size=[plan.width??input.width,plan.height??input.height];
    const support=await checkRecordingEncoder(input,[plan],signal);
    assert(support.includes(size.join(' × ')));
    assert.equal(requested.length,1);
    const probe=requested.pop();
    assert.deepEqual([probe.width,probe.height],size);
    assert.match(probe.codec,/^avc1\./);
    assert.equal(probe.bitrate,4000000);
}
console.log('PASS A → B auto size and B → A portrait, AAC choice, immutable JSON and H.264 probes');

for (const bitrate_kbps of [1,20000]) localRecordRecipe({...base,bitrate_kbps,width:16,height:16});
for (const patch of [
    {from:'b'},{to:'a'},{from:'c'},{to:'B'},{codec:'hevc'},{codec:'av1'},{container:'mov'},
    {container:'ts'},{container:'hls'},{container:'mxf'},{copyAudio:1},{copyAudio:undefined},
    {width:16},{height:16},{width:null,height:null},{width:1920,height:1082},
    {width:15,height:64},{width:64,height:63},{width:64,height:1922},
    {url:'remote'},{file:{}},{path:'output.mp4'},{fps:60},{onProgress:unexpected},
    ...[0,1.5,20001,NaN,Infinity,'4000'].map(bitrate_kbps=>({bitrate_kbps}))
]) assert.throws(()=>localRecordRecipe({...base,...patch}),RangeError);
for (const invalid of [null,undefined,[],Object.create(base),{...base,get width(){return unexpected();}}])
    assert.throws(()=>localRecordRecipe(invalid),RangeError);
assert.equal(requested.length,0);
console.log('PASS invalid routes, unsupported formats and options, size and rate bounds rejected before device checks');

const plan=localRecordRecipe({...base,bitrate_kbps:8000});
assert.match(await checkRecordingEncoder({source:'TS'},[plan],signal),/checked during recording/);
assert.equal(requested.length,0);
await assert.rejects(checkRecordingEncoder(input,[plan],signal),/No H.264 encoder/);
assert(requested.length && requested.every(probe=>probe.bitrate===8000000));
console.log('PASS deferred size check and unsupported device capability, no alternate bitrate');

// Check the panel adapter against both the preflight rows and the simple
// sweep rows, including the export-only preset added between the two.
const source=readFileSync(new URL('../lab/videobench/bench.js',import.meta.url),'utf8');
const start=source.indexOf('function simpleCopy('),end=source.indexOf('function checkPlan(',start);
assert(start>0 && end>start);
const adapt=runInThisContext('('+source.slice(start,end)+')');
for (const [from,to,copyAudio] of [['a','b',true],['b','a',false]]) {
    const prepare=variant=>adapt({localRecordRecipe},from,to,variant,copyAudio);
    for (const v of [{bitrate_kbps:1500},{width:1920,height:1080,bitrate_kbps:4000}]) {
        const sweep=Object.freeze({...v,preset:'fast'});
        assert.deepEqual(prepare(v),prepare(sweep));
        assert.deepEqual(prepare(sweep),{...base,...v,from,to,copyAudio});
    }
    for (const patch of [{container:'ts'},{codec:'hevc'},{preset:'slow'},{audio_kbps:96}])
        assert.throws(()=>prepare({bitrate_kbps:4000,...patch}),RangeError);
}
console.log('PASS panel preflight and recording use identical local settings and reject unsupported options');
