// SPDX-License-Identifier: LGPL-2.1-or-later
// node tests/camera-input.mjs. In-memory fakes only. No devices or browser.
import assert from 'node:assert/strict';
import {getEventListeners} from 'node:events';
import {createCapture,withWebmDuration} from '../lab/videobench/scopes.js';

class Track extends EventTarget {
    readyState='live';
    stops=0;
    stop() { this.readyState='ended'; this.stops++; }
    end() { this.readyState='ended'; this.dispatchEvent(new Event('ended')); }
}
function fakeStream(audio=true) {
    const video=new Track(), sound=audio?[new Track()]:[];
    return Object.assign(new EventTarget(),{
        getTracks:()=>[video,...sound],getAudioTracks:()=>sound,getVideoTracks:()=>[video]
    });
}
class Recorder {
    static isTypeSupported(type) { return type==='video/mp4'; }
    constructor(stream,{mimeType}) {
        assert.equal(stream.getVideoTracks()[0].readyState,'live');
        this.mimeType=mimeType;
        this.state='inactive';
        Recorder.latest=this;
    }
    start(ms) { assert.equal(ms,1000); this.state='recording'; }
    stop() { this.state='inactive'; }
    chunk(data) { this.ondataavailable?.({data:new Blob([data])}); }
}
function fixture(ctor=Recorder) {
    const reports=[], calls=[], timers=new Map();
    const clock={
        setTimeout(fn,ms) { timers.set(ms,fn);return ms; },
        clearTimeout(id) { timers.delete(id); }
    };
    function request(source,options) {
        return new Promise((resolve,reject)=>calls.push({source,options,resolve,reject}));
    }
    const devices=Object.assign(new EventTarget(),{
        getUserMedia:opts=>request('camera',opts),
        getDisplayMedia:opts=>request('display',opts)
    });
    const controller=createCapture(r=>reports.push(r),{Recorder:ctor,devices,clock});
    assert.equal(calls.length,0);
    return {controller,calls,timers,reports,devices,latest:()=>reports.at(-1),
        async grant(source,audio=true,s=fakeStream(audio)) {
            const done=controller.preview(source,audio);
            calls.at(-1).resolve(s);
            await done;
            return s;
        },
        released(stream) {
            assert(stream.getTracks().every(t=>t.stops===1));
            for (const t of stream.getTracks()) assert.equal(getEventListeners(t,'ended').length,0);
            for (const event of ['inactive','removetrack']) assert.equal(getEventListeners(stream,event).length,0);
            assert.equal(timers.size,0);
        }
    };
}
{
    const f=fixture(), {controller:c,calls}=f;
    c.record(); c.stop();
    assert.equal(calls.length,0);
    const denied=c.preview('camera');
    assert.deepEqual(calls[0].options,{video:true,audio:false});
    calls[0].reject(new DOMException('PRIVATE DEVICE LABEL','NotAllowedError'));
    await denied;
    assert.match(f.latest().note,/declined/);
    assert(!f.latest().note.includes('PRIVATE'));
    const stale=c.preview('user',true);
    assert.deepEqual(calls[1].options,{video:{facingMode:{exact:'user'}},audio:true});
    c.cancel();
    const rear=await f.grant('environment',false);
    assert.deepEqual(calls[2].options,{video:{facingMode:{exact:'environment'}},audio:false});
    const front=fakeStream();
    calls[1].resolve(front);
    await stale;
    f.released(front);
    assert.equal(f.latest().stream,rear);
    const shared=await f.grant('display',true,fakeStream(false));
    f.released(rear);
    assert.deepEqual(calls[3].options,{video:true,audio:true});
    assert.equal(calls[3].source,'display');
    assert.match(f.latest().note,/No audio/);
    shared.getVideoTracks()[0].end();
    f.released(shared);
    assert.equal(f.latest().state,'error');
}
{
    const f=fixture(), stream=await f.grant('display'), c=f.controller;
    c.record();
    const r=Recorder.latest;
    r.chunk('start');
    stream.getVideoTracks()[0].end();
    assert.equal(f.latest().state,'stopping');
    assert(stream.getTracks().every(t=>t.readyState==='ended'));
    r.chunk(' plus final bytes');
    r.onstop();
    f.released(stream);
    const {state,note,file}=f.latest();
    assert.equal(state,'ready');
    assert.match(note,/partial/);
    assert.match(file.name,/^screen-\d+\.mp4$/);
    assert.equal(file.type,'video/mp4');
    assert.equal(await file.text(),'start plus final bytes');
}
{
    const f=fixture(), original=new Track(), replacement=new Track();
    let tracks=[original];
    const stream=Object.assign(new EventTarget(),{
        getTracks:()=>tracks,getVideoTracks:()=>tracks,getAudioTracks:()=>[]
    });
    await f.grant('display',false,stream);
    f.controller.record();
    const first=Recorder.latest;
    first.chunk('generated display');
    tracks=[replacement];
    stream.dispatchEvent(new Event('removetrack'));
    assert.equal(f.latest().state,'stopping');
    first.chunk(' final');
    first.onstop();
    const take=f.latest().file;
    assert.match(take.name,/^screen-\d+\.mp4$/);
    assert.equal(await take.text(),'generated display final');
    await f.grant('camera',false);
    f.controller.record();
    const second=Recorder.latest;
    second.chunk('generated camera');
    f.controller.stop();
    second.onstop();
    assert.match(f.latest().file.name,/^camera-\d+\.mp4$/);
    assert.equal(await take.text(),'generated display final');
    assert.match(take.name,/^screen-\d+\.mp4$/);
}
{
    const f=fixture(), s=await f.grant('camera');
    s.getVideoTracks()[0].readyState='ended'; // Some inputs do not fire track.ended.
    f.devices.dispatchEvent(new Event('devicechange'));
    assert.equal(f.latest().state,'error');
    assert.match(f.latest().note,/preview/);
    f.released(s);
    assert.equal(getEventListeners(f.devices,'devicechange').length,0);
    const next=await f.grant('environment',false);
    s.dispatchEvent(new Event('inactive'));
    assert.equal(f.latest().stream,next);
    f.controller.cancel();
    f.released(next);
    assert.equal(getEventListeners(f.devices,'devicechange').length,0);
}
{
    const f=fixture(), s=await f.grant('camera');
    s.getVideoTracks()[0].readyState='ended';
    f.controller.record();
    assert.equal(f.latest().state,'error');
    f.released(s);
}
for (const scenario of ['devicechange','removetrack','inactive','recorder-first','revoked']) {
    const f=fixture(), s=await f.grant('camera'), microphone=s.getAudioTracks()[0];
    f.controller.record();
    const r=Recorder.latest;
    f.devices.dispatchEvent(new Event('devicechange')); // Unrelated hotplug.
    assert.equal(f.latest().state,'recording');
    r.chunk('first');
    if (scenario==='devicechange') {
        microphone.readyState='ended';
        f.devices.dispatchEvent(new Event('devicechange'));
    } else if (scenario==='inactive' || scenario==='revoked') {
        s.dispatchEvent(new Event('inactive'));
    } else {
        s.getAudioTracks().pop();
        // The recorder may report the track change before the stream does.
        if (scenario==='recorder-first') {
            r.state='inactive';
            r.onerror({error:{name:'InvalidModificationError'}});
        }
        s.dispatchEvent(new Event('removetrack'));
    }
    assert.equal(f.latest().state,'stopping',scenario);
    assert.equal(microphone.stops,1);
    assert.equal(getEventListeners(microphone,'ended').length,0);
    assert.equal(getEventListeners(f.devices,'devicechange').length,0);
    if (scenario==='revoked') {
        r.onerror({error:{name:'SecurityError'}});
        assert.equal(f.latest().state,'error');
        assert.equal(f.controller.bytes,0);
        assert(!f.reports.some(report=>report.file));
        f.released(s);
        continue;
    }
    r.chunk(' final');
    r.onstop();
    assert.equal(await f.latest().file.text(),'first final');
    assert.match(f.latest().note,/partial/);
    f.released(s);
}
for (const scenario of ['long','timeout','oversize','cancel','error','empty','restart','early','near-limit','oversized-final']) {
    const f=fixture(), s=await f.grant('camera'), c=f.controller;
    c.record();
    const r=Recorder.latest, lateStop=r.onstop;
    if (scenario!=='empty') r.chunk('ok');
    switch(scenario) {
        case 'long':
            assert.equal(f.timers.size,0,'Recording must not have a wall-clock deadline');
            assert.equal(c.bytes,2);
            for (let i=0;i<3601;i++) r.chunk('x');
            assert.equal(c.bytes,3603);
            assert.equal(r.state,'recording');
            c.stop();
            r.onstop();
            assert.equal(f.latest().file.size,3603);
            break;
        case 'oversized-final':
        case 'near-limit':
            for(let i=0;i<254;i++) r.ondataavailable({data:{size:1024*1024}});
            assert.equal(r.state,'recording');
            r.ondataavailable({data:{size:1024*1024}});
            assert.equal(f.latest().state,'stopping');
            assert.equal(c.bytes,255*1024*1024+2);
            assert(s.getTracks().every(t=>t.readyState==='ended'));
            if (scenario==='oversized-final') {
                r.ondataavailable({data:{size:1024*1024}});
                assert.equal(f.latest().state,'error');
                assert.match(f.latest().note,/256 MiB/);
            } else c.cancel();
            assert.equal(c.bytes,0);
            break;
        case 'timeout': c.stop();f.timers.get(10000)();break;
        case 'oversize': r.ondataavailable({data:{size:256*1024*1024}});break;
        case 'cancel': c.stop();c.cancel();break;
        case 'error': r.onerror();break;
        case 'empty': c.stop();r.onstop();break;
        case 'restart': {
            const next=await f.grant('camera');
            lateStop();
            assert.equal(f.latest().stream,next);
            c.cancel();
            f.released(next);
            break;
        }
        case 'early': r.state='inactive';r.onstop();assert.match(f.latest().note,/early/);break;
    }
    lateStop();
    f.released(s);
    const wanted=['early','long'].includes(scenario)?1:0;
    assert.equal(f.reports.filter(r=>r.file).length,wanted,scenario);
    assert.equal(r.state,'inactive',scenario);
}
for (const Broken of [class extends Recorder {static isTypeSupported(){return false;}},
    class extends Recorder {start(){throw Error();}},class extends Recorder {stop(){throw Error();}}]) {
    const f=fixture(Broken), s=await f.grant('camera');
    f.controller.record();
    f.controller.stop();
    f.released(s);
    assert.equal(f.latest().state,'error');
}
// A non-default 2 ms tick. Only the Info size and missing Duration
// change. Bytes following Info must be identical, even across a Blob slice.
{
    const bytes=Uint8Array.from([
        0x1a,0x45,0xdf,0xa3,0x87,0x42,0x82,0x84,0x77,0x65,0x62,0x6d,
        0x18,0x53,0x80,0x67,0xff,0x15,0x49,0xa9,0x66,0x87,
        0x2a,0xd7,0xb1,0x83,0x1e,0x84,0x80,0x16,0x54,0xae,0x6b,0x80,
        0x1f,0x43,0xb6,0x75,0x80]);
    const make=src=>new File([src],'clip.webm',{type:'video/webm',lastModified:34});
    const fixed=await withWebmDuration(make(bytes),1.235);
    const data=new Uint8Array(await fixed.arrayBuffer());
    assert.equal(fixed.lastModified,34);
    assert.equal(data[21],0x92);
    assert.deepEqual(data.slice(29,32),Uint8Array.of(0x44,0x89,0x88));
    assert.equal(new DataView(data.buffer).getFloat64(32),617.5);
    assert.deepEqual(data.slice(40),bytes.slice(29));
    assert.equal(await withWebmDuration(fixed,3),null);
    assert.equal(await withWebmDuration({type:'video/webm',size:256*1024*1024},1),null);
    for(const x of [NaN,0,Infinity,-1]) assert.equal(await withWebmDuration(make(bytes),x),null);
    for (const n of [0,5,16,24,28,29,30,31,32])
        assert.equal(await withWebmDuration(make(bytes.slice(0,n)),1),null);
    for (const [offset,value] of [[16,0xc3],[21,0xff],[22,0xbf],[25,0x87],[29,0x11]]) {
        const damaged=bytes.slice();
        damaged[offset]=value;
        assert.equal(await withWebmDuration(make(damaged),1),null);
    }
}
console.log('PASS permission gating, stale grants, front/rear, audio opt-in, device changes, interrupted sharing, late chunks, bounded clips and cleanup.');
