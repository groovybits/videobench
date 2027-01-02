import {test} from 'node:test';
import assert from 'node:assert/strict';
import {spawnSync} from 'node:child_process';
import {beginCaptureStore} from '../lab/videobench/capture-store.js';

class Writer {
    static current;
    constructor(){Writer.current=this;this.sent=[]}
    postMessage(message){this.sent.push(message)}
    terminate(){this.terminated=true}
    receive(data){this.onmessage({data})}
    last(){return this.sent.at(-1)}
}
globalThis.Worker=Writer;
const recording='videobench-recording-12345678-1234-1234-1234-123456789012';
function setup(enabled=true){
    const store=beginCaptureStore({name:'capture.mp4',type:'video/mp4',reviewSnapshot:enabled,
        onOpen(){},onReady(){},onError(){},onReserve(){}});
    const writer=Writer.current;
    writer.receive({kind:'start',id:recording});
    return {store,writer};
}
function receipt(writer,blob,marks=1,id=recording){
    const requestId=writer.last().requestId;
    writer.receive({kind:'snapshot',id,requestId,blob,bytes:blob?.size||0,marks});
}
function generated(){
    const result=spawnSync('ffmpeg',['-hide_banner','-loglevel','error','-f','lavfi','-i','testsrc2=size=64x64:rate=5',
        '-t','1','-c:v','libx264','-g','2','-movflags','empty_moov+frag_keyframe+default_base_moof+skip_trailer',
        '-f','mp4','pipe:1'],{maxBuffer:1024*1024});
    assert.equal(result.status,0,result.stderr?.toString()||String(result.error));
    return new Blob([result.stdout],{type:'video/mp4'});
}

test('opt-in returns only acknowledged generated MP4 data while writes continue',async()=>{
    const {store,writer}=setup();const media=generated();
    assert.equal(writer.sent[0].reviewSnapshot,true);
    store.append(media);
    let pending=store.snapshot();receipt(writer,null,0);assert.equal(await pending,null);
    writer.receive({kind:'ack',bytes:media.size,total:media.size,marks:1,free:1e9});
    store.append(media);
    pending=store.snapshot();receipt(writer,media);assert.equal(await pending,media);
    assert.equal(store.written,media.size);
    store.cancel();writer.receive({kind:'discarded'});
});

test('late Stop and abort invalidate pending results without interrupting recording writes',async()=>{
    const {store,writer}=setup();const media=generated();store.append(media);
    writer.receive({kind:'ack',bytes:media.size,total:media.size,marks:1,free:1e9});
    const controller=new AbortController();const first=store.snapshot({signal:controller.signal});
    const old=writer.last();controller.abort();await assert.rejects(first,{name:'AbortError'});
    const second=store.snapshot();
    writer.receive({kind:'snapshot',id:recording,requestId:old.requestId,blob:media,bytes:media.size,marks:1});
    store.stop();await assert.rejects(second,{name:'AbortError'});
    assert.equal(writer.last().op,'seal');
    writer.receive({kind:'snapshot',id:recording,requestId:old.requestId+1,blob:media,bytes:media.size,marks:1});
    await assert.rejects(store.snapshot());store.cancel();writer.receive({kind:'discarded'});
});

test('rejects malformed and wrong-session receipts, concurrent requests and disabled access',async()=>{
    const {store,writer}=setup();const media=generated();store.append(media);
    writer.receive({kind:'ack',bytes:media.size,total:media.size,marks:1,free:1e9});
    let pending=store.snapshot();await assert.rejects(store.snapshot());receipt(writer,media,1,'other');await assert.rejects(pending,/Invalid/);
    pending=store.snapshot();receipt(writer,new Blob(['bad'],{type:'video/mp4'}));await assert.rejects(pending,/Invalid/);
    pending=store.snapshot();store.cancel();await assert.rejects(pending,{name:'AbortError'});writer.receive({kind:'discarded'});
    const disabled=setup(false);assert.equal(disabled.writer.sent[0].reviewSnapshot,false);
    await assert.rejects(disabled.store.snapshot());disabled.store.cancel();disabled.writer.receive({kind:'discarded'});
});

test('preview limit applies only to the initial prefix and does not limit recording',async()=>{
    const {store,writer}=setup();
    const big=new Blob([new Uint8Array(8*1024*1024+1)],{type:'video/mp4'});
    store.append(big);writer.receive({kind:'ack',bytes:big.size,total:big.size,marks:1,free:1e9});
    assert.equal(store.written,big.size);
    let pending=store.snapshot();receipt(writer,big);await assert.rejects(pending,/Invalid/);
    pending=store.snapshot();receipt(writer,null,0);assert.equal(await pending,null);
    store.cancel();writer.receive({kind:'discarded'});
});
