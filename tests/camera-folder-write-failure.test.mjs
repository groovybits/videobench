import {test} from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import vm from 'node:vm';
import {beginCaptureStore} from '../lab/videobench/capture-store.js';

test('failed chosen-folder write returns the UI to recovery and preserves the committed take', async()=>{
    const source=readFileSync(new URL('./camera-review-actions.test.mjs',import.meta.url),'utf8');
    const harness=source.slice(source.indexOf('function setup('),source.indexOf('\ntest('));
    const context={vm,readFileSync,URL,AbortController,Uint8Array,performance,setInterval,clearInterval,assert,
        testURL:new URL('../lab/videobench/scopes.js',import.meta.url)};
    vm.runInNewContext(harness.replace("new URL('../lab/videobench/scopes.js',import.meta.url)",'testURL')+'\nthis.setup=setup;',context);
    const id='videobench-recording-00000000-0000-4000-8000-000000000000';
    const committed=[];let worker,store;
    const previousWorker=globalThis.Worker;
    globalThis.Worker=class {
        constructor(){worker=this}
        postMessage(data){
            if(data.op==='open')queueMicrotask(()=>this.onmessage({data:{kind:'start',id}}));
            if(data.op==='append'){
                if(data.seq===0){committed.push(data.part);queueMicrotask(()=>this.onmessage({data:{kind:'ack',bytes:data.part.size,total:data.part.size,marks:1,free:null}}))}
                else queueMicrotask(()=>this.onmessage({data:{kind:'failure',cause:'QuotaExceededError'}}));
            }
        }
        terminate(){}
    };
    try{
        let selected='previous generated tape', report;
        const capture=(fn,options)=>{report=fn;return {
            preview(){report({state:'preview',stream:{}})},
            record(){store=beginCaptureStore({...options.storage,name:'camera-1234567890123.mp4',type:'video/mp4',
                onOpen(){report({state:'recording',stream:{}})},onError(note){report({state:'error',note,interrupted:true})}})},
            cancel(){},stop(){},get bytes(){return 0},get pendingMs(){return null}
        }};
        const h=context.setup(undefined,true,capture,file=>{selected=file}),e=h.element;
        await e('destination').onclick({isTrusted:true});
        e('preview').onclick({isTrusted:true});e('record').onclick({isTrusted:true});
        await new Promise(r=>setImmediate(r));
        store.append(new Blob(['committed generated media']));
        await new Promise(r=>setImmediate(r));
        store.append(new Blob(['failed write']));
        await new Promise(r=>setImmediate(r));
        assert.match(e('note').textContent,/Recording stopped.*Storage could not finish the write/);
        assert.ok(e('note').textContent.includes('In Generated folder, choose Open recording folder and select '+id));
        assert.match(e('note').textContent,/saved partial recording/);
        assert.equal(e('record').hidden,true);assert.equal(e('stop').hidden,true);
        assert.equal(e('preview').disabled,true);assert.equal(e('destination').hidden,false);
        assert.equal(selected,'previous generated tape');
        assert.equal(await committed[0].text(),'committed generated media');
        assert.equal(committed.length,1);
        e('cancel').onclick();
    }finally{globalThis.Worker=previousWorker}
});
