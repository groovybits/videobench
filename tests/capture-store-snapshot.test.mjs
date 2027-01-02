import {test} from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import vm from 'node:vm';
import {webcrypto} from 'node:crypto';

const source=(await readFile(new URL('../lab/videobench/capture-store-worker.js',import.meta.url),'utf8')).replace(/^import .*\n/,`const digest=async()=> 'a'.repeat(64), checkpointRows=()=>{}, prefix='index', slotSize=4096,
    pieceName=n=>'part'+n, joinParts=()=>{}, defaultPartBytes=1024*1024, partLength=n=>n,
    readSeal=()=>{}, stopReasons=[], knownStopReason=()=>true, sealState=()=>{}, serializeSeal=()=>'';\n`);
function harness(){
    const messages=[];
    const files=new Map();
    const dir={async getFileHandle(name,{create}={}){
        if(!files.has(name)){
            if(!create)throw new DOMException('missing','NotFoundError');
            let bytes=new Uint8Array();
            files.set(name,{async createSyncAccessHandle(){return {
                getSize:()=>bytes.length, flush(){}, close(){},
                write(data,{at}){const next=new Uint8Array(Math.max(bytes.length,at+data.length));next.set(bytes);next.set(data,at);bytes=next;return data.length},
                read(out,{at}){out.set(bytes.subarray(at,at+out.length));return out.length}
            }},async getFile(){return {size:bytes.length,name,text:async()=>new TextDecoder().decode(bytes)}}});
        }
        return files.get(name);
    },async removeEntry(name){files.delete(name)}};
    const root={async getDirectoryHandle(name,{create}={}){if(!create)throw new DOMException('missing','NotFoundError');return dir},async removeEntry(){}};
    let estimate=async()=>({quota:1e9,usage:0});
    const self={postMessage:m=>messages.push(m)};
    const context={self,Blob,DOMException,Uint8Array,TextEncoder,crypto:webcrypto,performance,
        navigator:{storage:{getDirectory:async()=>root,estimate:()=>estimate()}}};
    vm.runInNewContext(source,context);
    const send=data=>self.onmessage({data});
    const wait=async kind=>{for(let i=0;i<200;i++){const found=messages.findLast(m=>m.kind===kind);if(found)return found;await new Promise(r=>setTimeout(r,1))}throw Error('missing '+kind)};
    return {send,wait,messages,files,setEstimate:f=>estimate=f};
}
const name='camera-1234567890123.webm';
const snap=(h,id,requestId=1)=>{h.send({op:'snapshot',id,requestId});return h.messages.at(-1)};

test('only acknowledged prefix is visible, without waiting for an in-flight append',async()=>{
    const h=harness();h.send({op:'open',name,reviewSnapshot:true});const {id}=await h.wait('start');
    assert.equal(snap(h,id).blob,null);
    let release;h.setEstimate(()=>new Promise(r=>{release=r}));
    h.send({op:'append',part:new Blob(['first']),start:0,seq:0});
    for(let i=0;i<200&&!release;i++)await new Promise(r=>setTimeout(r,1));
    assert.ok(release);assert.equal(snap(h,id).blob,null);
    release({quota:1e9,usage:0});await h.wait('ack');
    const result=snap(h,id,7);assert.equal(result.requestId,7);assert.equal(result.bytes,5);
    assert.equal(result.marks,1);assert.equal(result.blob.type,'video/webm');assert.equal(await result.blob.text(),'first');
    assert.equal(snap(h,'other').blob,null);
    h.send({op:'retain'});await h.wait('retained');assert.equal(snap(h,id).blob,null);
});

test('prefix stops at eight blobs and cannot be reused after discard',async()=>{
    const h=harness();h.send({op:'open',name,reviewSnapshot:true});const {id}=await h.wait('start');
    for(let i=0;i<9;i++){
        h.send({op:'append',part:new Blob([String(i)]),start:i,seq:i});
        while(h.messages.filter(m=>m.kind==='ack').length<=i)await new Promise(r=>setTimeout(r,1));
    }
    const result=snap(h,id);assert.equal(result.bytes,8);assert.equal(result.marks,8);assert.equal(await result.blob.text(),'01234567');
    h.send({op:'discard'});await h.wait('discarded');assert.equal(snap(h,id).blob,null);
});

test('oversized first blob is not retained and opt-in is required',async()=>{
    const h=harness();h.send({op:'open',name,reviewSnapshot:true,partBytes:32*1024*1024});const {id}=await h.wait('start');
    h.send({op:'append',part:new Blob([new Uint8Array(8*1024*1024+1)]),start:0,seq:0});await h.wait('ack');
    assert.equal(snap(h,id).blob,null);
    const disabled=harness();disabled.send({op:'open',name});const opened=await disabled.wait('start');
    disabled.send({op:'append',part:new Blob(['x']),start:0,seq:0});await disabled.wait('ack');assert.equal(snap(disabled,opened.id).blob,null);
});


test('sealing still completes and clears the review prefix',async()=>{
    const h=harness();h.send({op:'open',name,reviewSnapshot:true});const {id}=await h.wait('start');
    h.send({op:'append',part:new Blob(['x']),start:0,seq:0});await h.wait('ack');
    h.send({op:'seal',size:1,count:1,type:'video/webm',stopReason:'manual'});
    const sealed=await h.wait('sealed');assert.equal(sealed.total,1);assert.equal(snap(h,id).blob,null);
});


test('repeated review preserves committed data through delayed low-space stop',async()=>{
    const h=harness();h.send({op:'open',name,reviewSnapshot:true});const {id}=await h.wait('start');
    h.send({op:'append',part:new Blob(['first']),start:0,seq:0});await h.wait('ack');
    assert.equal(await snap(h,id,1).blob.text(),'first');
    let release;h.setEstimate(()=>new Promise(r=>{release=r}));
    h.send({op:'append',part:new Blob(['second']),start:5,seq:1});
    for(let i=0;i<200&&!release;i++)await new Promise(r=>setTimeout(r,1));
    assert.ok(release);
    assert.equal(await snap(h,id,2).blob.text(),'first');
    assert.equal(await snap(h,id,3).blob.text(),'first');
    assert.equal(h.messages.filter(m=>m.kind==='ack').length,1);
    release({quota:1024,usage:1024});
    for(let i=0;i<200&&h.messages.filter(m=>m.kind==='ack').length<2;i++)await new Promise(r=>setTimeout(r,1));
    const acks=h.messages.filter(m=>m.kind==='ack');
    assert.equal(acks.length,2);assert.equal(acks[1].free,0);
    assert.equal(await snap(h,id,4).blob.text(),'firstsecond');
    h.send({op:'seal',size:11,count:2,type:'video/webm',stopReason:'reserve'});
    const sealed=await h.wait('sealed');
    assert.equal(sealed.stopReason,'reserve');assert.equal(sealed.total,11);
    assert.equal(await (await h.files.get('part0').getFile()).text(),'firstsecond');
    assert.equal(snap(h,id,5).blob,null);
    assert.equal(h.messages.filter(m=>m.kind==='ack').length,2);
});

test('denied selected-folder read does not interrupt a valid writer or its later stop',async()=>{
    const h=harness();h.send({op:'open',name});const {id}=await h.wait('start');
    h.send({op:'append',part:new Blob(['first']),start:0,seq:0});await h.wait('ack');
    const selection={kind:'directory',name:id,async queryPermission({mode}){
        assert.equal(mode,'read');return 'denied';
    }};
    h.send({op:'folder',selection:{handle:selection}});
    const refused=await h.wait('refused');assert.match(refused.note,/Read permission is required/);
    assert.equal(h.messages.some(m=>['failure','discarded','retained'].includes(m.kind)),false);
    h.send({op:'append',part:new Blob(['second']),start:5,seq:1});
    for(let i=0;i<200&&h.messages.filter(m=>m.kind==='ack').length<2;i++)await new Promise(r=>setTimeout(r,1));
    assert.equal(h.messages.filter(m=>m.kind==='ack').length,2);
    h.send({op:'seal',size:11,count:2,type:'video/webm',stopReason:'manual'});
    const sealed=await h.wait('sealed');
    assert.equal(sealed.id,id);assert.equal(sealed.total,11);assert.equal(sealed.stopReason,'manual');
    assert.equal(await (await h.files.get('part0').getFile()).text(),'firstsecond');
    assert.equal(h.messages.some(m=>['failure','discarded','retained'].includes(m.kind)),false);
});
