import {test} from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {webcrypto} from 'node:crypto';
import vm from 'node:vm';

// Exercise the shipped controls and folder worker with an in-memory generated folder.
test('folder review uses acknowledged bytes and a late write cannot replace a selected take',async()=>{
    let release, blocked;
    const files=new Map();
    const dir={async getFileHandle(name,{create}={}){
        if(!files.has(name)){
            if(!create)throw new DOMException('missing','NotFoundError');
            let bytes=new Uint8Array();
            files.set(name,{
                async getFile(){return Object.assign(new Blob([bytes]),{name})},
                async createWritable(){let next=bytes.slice();return {
                    async write({position,data}){
                        if(name==='part0' && position>0){blocked=true;await new Promise(r=>{release=r})}
                        const out=new Uint8Array(Math.max(next.length,position+data.length));out.set(next);out.set(data,position);next=out;
                    },async close(){bytes=next},async abort(){}
                }}
            });
        }
        return files.get(name);
    }};
    const folder={kind:'directory',name:'Generated',async queryPermission(){return 'granted'},
        async getDirectoryHandle(_name,{create}={}){if(!create)throw new DOMException('missing','NotFoundError');return dir}};
    const messages=[];
    const self={postMessage:m=>messages.push(m)};
    const workerSource=readFileSync(new URL('../lab/videobench/capture-store-worker.js',import.meta.url),'utf8')
        .replace(/^import .*\n/,"const digest=async()=> 'a'.repeat(64), checkpointRows=()=>{}, prefix='index', slotSize=4096, pieceName=n=>'part'+n, joinParts=()=>{}, defaultPartBytes=1024*1024, partLength=n=>n, readSeal=()=>{}, stopReasons=[], knownStopReason=()=>true, sealState=()=>{}, serializeSeal=()=>'';\n");
    vm.runInNewContext(workerSource,{self,Blob,DOMException,Uint8Array,TextEncoder,crypto:webcrypto,performance});
    const send=data=>self.onmessage({data});
    const wait=async predicate=>{for(let i=0;i<200;i++){if(predicate())return;await new Promise(r=>setTimeout(r,1))}throw Error('worker did not respond')};
    const source=readFileSync(new URL('./camera-review-actions.test.mjs',import.meta.url),'utf8');
    const harness=source.slice(source.indexOf('function setup('),source.indexOf('\ntest('))
        .replace("async showDirectoryPicker(){return {kind:'directory',name:'Generated folder',async queryPermission(){return 'granted'}}}",
            'async showDirectoryPicker(){return selectedFolder}');
    const context={vm,readFileSync,URL,AbortController,Uint8Array,performance,setInterval,clearInterval,assert,
        selectedFolder:folder,testURL:new URL('../lab/videobench/scopes.js',import.meta.url)};
    vm.runInNewContext(harness.replace("new URL('../lab/videobench/scopes.js',import.meta.url)",'testURL')+'\nthis.setup=setup;',context);
    let report, id, selected, reopen, request=0;
    const capture=(fn)=>{report=fn;return {
        preview(){report({state:'preview',stream:{}})},record(){report({state:'recording',stream:{}})},
        snapshot(){const requestId=++request;send({op:'snapshot',id,requestId});return Promise.resolve(messages.findLast(m=>m.kind==='snapshot'&&m.requestId===requestId).blob)},
        cancel(){},stop(){},get bytes(){return 0},get pendingMs(){return null}
    }};
    const h=context.setup(undefined,true,capture,file=>{selected=file},(_dialog,_preview,open)=>{reopen=open;return ()=>{}}),e=h.element;
    await e('destination').onclick({isTrusted:true});
    send({op:'open',name:'camera-1234567890123.mp4',directory:folder,reviewSnapshot:true});
    await wait(()=>messages.some(m=>m.kind==='start'));id=messages.find(m=>m.kind==='start').id;
    send({op:'append',part:new Blob(['first']),start:0,seq:0});await wait(()=>messages.some(m=>m.kind==='ack'));
    send({op:'append',part:new Blob(['second']),start:5,seq:1});await wait(()=>blocked);
    e('review-opt').checked=true;e('preview').onclick({isTrusted:true});e('record').onclick({isTrusted:true});
    await e('review').onclick();assert.equal(await [...h.urlFiles.values()][0].text(),'first');
    e('return').onclick();e('cancel').onclick();h.open();
    const take=Object.assign(new Blob(['selected take'],{type:'video/mp4'}),{name:'selected.mp4'});
    reopen(take,1,'Stopped manually.');e('video').duration=2;e('video').onloadedmetadata();await e('load').onclick({isTrusted:true});
    assert.equal(selected,take);release();await wait(()=>messages.filter(m=>m.kind==='ack').length===2);
    assert.equal(selected,take);assert.equal(await selected.text(),'selected take');assert.equal(h.urls.size,0);
});
