import {test} from 'node:test';
import assert from 'node:assert/strict';
import {createCapture} from '../lab/videobench/scopes.js';

class Writer {
    static current;
    constructor(){Writer.current=this;this.sent=[]}
    postMessage(message){this.sent.push(message)}
    terminate(){}
    receive(data){this.onmessage({data})}
}
globalThis.Worker=Writer;
class Recorder {
    static isTypeSupported(type){return type==='video/mp4'}
    constructor(stream,{mimeType}){this.mimeType=mimeType;this.state='inactive';Recorder.current=this}
    start(){this.state='recording'}
    stop(){this.state='inactive'}
}
const id='videobench-recording-12345678-1234-1234-1234-123456789012';
async function setup(enabled=true){
    const track=Object.assign(new EventTarget(),{readyState:'live',stop(){this.readyState='ended'}});
    const stream=Object.assign(new EventTarget(),{getTracks:()=>[track],getVideoTracks:()=>[track],getAudioTracks:()=>[]});
    const devices=Object.assign(new EventTarget(),{getUserMedia:async()=>stream});
    const capture=createCapture(()=>{},{devices,Recorder,storage:{reviewSnapshot:enabled}});
    await capture.preview('camera');capture.record(true);
    const writer=Writer.current;writer.receive({kind:'start',id});
    await new Promise(resolve=>setImmediate(resolve));
    return {capture,writer,track};
}
function ack(f){
    const blob=new Blob(['generated'],{type:'video/mp4'});
    Recorder.current.ondataavailable({data:blob});
    f.writer.receive({kind:'ack',bytes:blob.size,total:blob.size,marks:1,free:1e9});
    return blob;
}
function receipt(f,blob){
    const request=f.writer.sent.at(-1);
    f.writer.receive({kind:'snapshot',id,requestId:request.requestId,blob,bytes:blob.size,marks:1});
}
function cleanup(f){f.capture.cancel();f.writer.receive({kind:'discarded'})}

test('capture snapshots acknowledged data only while this opt-in take is active',async()=>{
    const f=await setup();const blob=ack(f);
    const pending=f.capture.snapshot();receipt(f,blob);
    assert.equal(await pending,blob);assert.equal(f.track.readyState,'live');
    const stopped=f.capture.snapshot();f.capture.stop();
    await assert.rejects(stopped,{name:'AbortError'});
    await assert.rejects(f.capture.snapshot(),/unavailable/);cleanup(f);
});
test('abort, recorder error and replacement cancel requests; disabled access is refused',async()=>{
    let f=await setup();ack(f);
    const controller=new AbortController();let pending=f.capture.snapshot({signal:controller.signal});
    controller.abort();await assert.rejects(pending,{name:'AbortError'});assert.equal(f.track.readyState,'live');
    pending=f.capture.snapshot();Recorder.current.onerror({error:new Error()});
    await assert.rejects(pending,{name:'AbortError'});f.writer.receive({kind:'retained'});
    f=await setup();ack(f);pending=f.capture.snapshot();
    await f.capture.preview('camera');await assert.rejects(pending,{name:'AbortError'});
    f.writer.receive({kind:'discarded'});f.capture.cancel();
    f=await setup(false);await assert.rejects(f.capture.snapshot(),/unavailable/);cleanup(f);
});
