import assert from 'node:assert/strict';
import {canMonitorTransport,readTransportPCM,transportMonitorPCM,transportPCM} from '../../lab/videobench/engine/transport-pcm.js';

for (const codec of ['MPEG-1 audio','MPEG-2 audio','AC-3']) {
    assert.equal(canMonitorTransport('MPEG-2',codec),true);
    assert.equal(canMonitorTransport('H.264',codec),false);
}
assert.equal(canMonitorTransport('H.264','AAC'),true);
assert.equal(canMonitorTransport('MPEG-2','E-AC-3'),false);

const request={size:188,program:7,videoPID:42,audioPID:43,originUs:9000000,startUs:0,endUs:500};
function decoder(chunks,{result=0,channels=1}={}) {
    let index=-1;
    const memory=new WebAssembly.Memory({initial:1});
    return {
        memory,closed:0,
        monitor_open(...args) {
            assert.deepEqual(args,[188,7,42,43]);
            return result;
        },
        monitor_next() {
            const chunk=chunks[++index];
            if (!chunk) return 0;
            const offset=chunk.offset??16;
            if (offset===16) new Int16Array(memory.buffer,16,chunk.pcm.length).set(chunk.pcm);
            return offset;
        },
        monitor_time_us:()=>chunks[index].time,
        monitor_rate:()=>32000,
        monitor_channels:()=>chunks[index].channels??channels,
        monitor_samples:()=>chunks[index].pcm.length/channels,
        monitor_close() { this.closed++; }
    };
}
const chunk=(samples,frame)=>({pcm:samples,time:request.originUs+frame*1e6/32000});
function withSource(mock,...counts) {
    mock.monitor_source_channels=()=>counts.shift();
    return mock;
}
async function read(wave) {
    const bytes=await wave.arrayBuffer(), view=new DataView(bytes);
    assert.equal(wave.type,'audio/wav');
    assert.equal(view.getUint32(24,true),32000);
    assert.equal(view.getUint32(40,true),bytes.byteLength-44);
    return [view.getUint16(22,true),Array.from(new Int16Array(bytes,44))];
}
const mono=decoder([chunk([1,2,3,4],-2),chunk([5,6,7],4)]);
assert.deepEqual(await read(transportPCM(mono,request)),[1,[3,4,0,0,5,6,7]]);
assert.equal(mono.closed,1);

const originUs=Math.round(2**33*1e6/90000)-125;
const stereo=decoder([{time:0,pcm:[10,20,30,40,50,60]}],{channels:2});
assert.deepEqual(await read(transportPCM(stereo,{...request,originUs,startUs:156,endUs:187})),
    [2,[0,0,0,0,0,0,0,0,10,20,30,40]]);
assert.equal(stereo.closed,1);

const downmix=withSource(decoder([chunk([1,2,3,4],0),chunk([5,6],2)],{channels:2}),6,6);
const preview=transportMonitorPCM(downmix,request);
assert.equal(preview.sourceChannels,6);
assert.deepEqual(await read(preview.wave),[2,[1,2,3,4,5,6]]);
assert.equal(downmix.closed,1);

for (const [mock,error] of [
    [decoder([],{result:-1}),/Could not open/],
    [decoder([]),/no PCM/],
    [decoder([chunk([1,2],16)]),/no PCM/],
    [decoder([{...chunk([1,2],0),channels:6}]),/mono or stereo/],
    [withSource(decoder([chunk([1,2],0)]),6),/Unsupported audio source/],
    [withSource(decoder([chunk([1,2],0)],{channels:2}),4),/Unsupported audio source/],
    [withSource(decoder([chunk([1,2],0),chunk([3,4],1)],{channels:2}),6,2),/channel count changed/],
    [decoder([{...chunk([1,2],0),offset:65535}]),/decoder bounds/],
    [decoder([{...chunk([1,2],0),time:NaN}]),/presentation time/],
    [decoder([chunk([1,2,3],0),chunk([4,5],0)]),/overlap/],
    [withSource(decoder([chunk([1,2],0),{...chunk([3,4],1),offset:-1}],{channels:2}),6),/could not be decoded/]
]) {
    assert.throws(()=>transportPCM(mock,request),error);
    assert.equal(mock.closed,1);
}
assert.throws(()=>transportPCM({},request),/verified decoder lacks/);
assert.throws(()=>transportPCM({}, {...request,endUs:301e6}),/monitoring limit/);

let worker;
globalThis.Worker=class {
    constructor() { worker=this; }
    postMessage(data) { this.request=data; }
    terminate() { this.terminated=true; }
};
const program={file:new Blob(),program:7,pid:42}, info={originUs:request.originUs,duration:.0005};
const controller=new AbortController();
const pending=readTransportPCM(program,{pid:43},info,0,controller.signal);
assert.equal(worker.request.monitor.audioPID,43);
controller.abort();
await assert.rejects(pending,{name:'AbortError'});
assert.equal(worker.onmessage,null);
assert.equal(worker.terminated,true);
const wave=new Blob([new Uint8Array(46)],{type:'audio/wav'});
for (const [codec,sourceChannels] of [['MPEG-1 audio',1],['AC-3',2],['AC-3',6]]) {
    const next=readTransportPCM(program,{pid:44,codec},info,0,new AbortController().signal);
    assert.equal(worker.request.monitor.audioPID,44);
    worker.onmessage({data:{wave,sourceChannels}});
    assert.deepEqual(await next,{wave,sourceChannels});
    assert.equal(worker.terminated,true);
}
for (const [codec,sourceChannels] of [['MPEG-1 audio',6],['AC-3',4],['AC-3',undefined]]) {
    const next=readTransportPCM(program,{pid:44,codec},info,0,new AbortController().signal);
    worker.onmessage({data:{wave,sourceChannels}});
    await assert.rejects(next,/returned no PCM/);
    assert.equal(worker.terminated,true);
}
console.log('Transport monitoring PCM checks passed');
