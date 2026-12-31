// Execute the shipped storage worker (real Wasm) on small generated blobs.
// No model files. The inference worker is represented by a controlled message.
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {readFileSync} from 'node:fs';
import {test} from 'node:test';
import {runInNewContext} from 'node:vm';
import {webChoice,webReceipt} from '../../lab/videobench/candle-web.js';

const bridgeURL=new URL('../../lab/videobench/candle-web.js',import.meta.url);
const worker=readFileSync(new URL('candle-check.js',bridgeURL),'utf8');
const sum=value=>createHash('sha256').update(value).digest('hex');
const chunk=262144;
const bytes=n=>Buffer.from(Array.from({length:n},(_,i)=>i%251));
const program=Buffer.from(worker.match(/const binary='([^']+)'/)[1],'base64');
const weights=bytes(2*chunk+11),tokens=Buffer.from('ABC');

function run(postMessage){
    const self={};
    runInNewContext(worker,{atob,Blob,self,postMessage});
    return data=>self.onmessage({data});
}

test('Wasm uses private bounded memory and has no host imports',async()=>{
    const {instance,module}=await WebAssembly.instantiate(program);
    assert.deepEqual(WebAssembly.Module.imports(module),[]);
    const {memory,capacity}=instance.exports;
    assert.equal(capacity(),chunk);
    assert(memory.buffer.byteLength<=24*65536);
    assert.throws(()=>memory.grow(25-memory.buffer.byteLength/65536),RangeError);
});

test('each complete digest matches Node across block and slice boundaries',async()=>{
    for(const n of [1,55,56,63,64,65,chunk-1,chunk,chunk+1,weights.length]){
        const replies=[],data=weights.subarray(0,n);
        let cursor=0;
        class Slices extends Blob {
            arrayBuffer(){throw Error('unexpected whole-file read');}
            slice(start,end){
                assert.equal(start,cursor);
                assert(end>start && end-start<=chunk);
                cursor=end;
                return super.slice(start,end);
            }
        }
        await run(m=>replies.push(m))({tokens:new Blob([tokens]),weights:new Slices([data]),
            expected:{tokens:tokens.length,weights:n}});
        assert.equal(cursor,n);
        assert.deepEqual(replies.map(m=>m.step),['ready','checked']);
        assert.equal(replies[1].weightsSha256,sum(data));
        assert.equal(replies[1].tokenizerSha256,sum(tokens));
    }
});

test('no digest receipt for a short read or incorrect length',async()=>{
    class Broken extends Blob {slice(){return new Blob([]);}}
    for(const file of [new Broken([weights]),new Blob([tokens]),new Blob([])]){
        const out=[];
        await run(m=>out.push(m.step))({tokens:new Blob([tokens]),weights:file,
            expected:{weights:weights.length,tokens:tokens.length}});
        assert.deepEqual(out,['ready',file instanceof Broken?'missing':'untrusted']);
    }
});

test('Save and Reopen require both pins. Ask independently requires its own verified receipt',async t=>{
    // Only test data pins, lengths and the module base URL change in this import.
    const source=readFileSync(bridgeURL,'utf8')
        .replace('weights:491400032,tokens:7031645','weights:'+weights.length+',tokens:'+tokens.length)
        .replace(webReceipt.weightsSha256,sum(weights)).replace(webReceipt.tokenizerSha256,sum(tokens))
        .replaceAll('import.meta.url',JSON.stringify(bridgeURL.href));
    const {webBridge,webReceipt:receipt}=await import('data:text/javascript;base64,'+Buffer.from(source).toString('base64'));
    const jobs=[],original={window:globalThis.window,Worker:globalThis.Worker};
    globalThis.window={addEventListener(){}};
    globalThis.Worker=class {
        constructor(url){
            this.path=url.pathname.split('/').at(-1);
            jobs.push(this);
            if(this.path==='candle-check.js')this.send=run(data=>queueMicrotask(()=>this.onmessage({data})));
            else queueMicrotask(()=>this.onmessage({data:{step:'ready'}}));
        }
        postMessage(data){if(this.send)this.send(data);else this.input=data;}
        terminate(){this.closed=true;}
    };
    t.after(()=>{for(const [key,v] of Object.entries(original)){
        if(v===undefined) delete globalThis[key]; else globalThis[key]=v;
    }});
    const form={},bridge=webBridge(id=>form[id]??={files:[]},()=>{});
    const choice={model:webChoice.id,recordSha256:webChoice.recordSha256};
    const signal=new AbortController().signal;
    const selected={...choice,weights:new Blob([weights]),tokens:new Blob([tokens])};
    let writes=0;
    const save=pair=>bridge.selectLocal(pair,signal,()=>{writes++;});
    assert.equal((await save(selected)).state,'ready');
    assert.equal((await bridge.selectLocal(selected,signal)).state,'ready');
    for(const index of [0,chunk,weights.length-1]){
        const changed=Buffer.from(weights);changed[index]^=1;
        assert.equal((await save({...selected,weights:new Blob([changed])})).state,'untrusted');
    }
    assert.equal((await save({...selected,tokens:new Blob(['ABD'])})).state,'untrusted');
    assert.equal((await save({...selected,weights:new Blob([weights, 'x'])})).state,'untrusted');
    assert.equal(writes,1);
    assert(jobs.every(job=>job.path==='candle-check.js' && job.closed));
    for(const step of ['checked','verified']){
        const request=bridge.inspect(choice,signal);
        await Promise.resolve();
        const job=jobs.at(-1);
        assert.equal(job.path,'candle-worker.js');
        assert.equal(job.input.weights,selected.weights);
        assert.equal(job.input.tokens,selected.tokens);
        job.onmessage({data:{step,receipt}});
        assert.equal((await request).state==='ready',step==='verified');
        bridge.release(signal);
        assert(job.closed);
    }
});
