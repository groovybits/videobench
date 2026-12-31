// No external requests. The VM provides the only fetch implementation.
import {test} from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import vm from 'node:vm';
import {webBytes,webChoice,webReceipt} from '../../lab/videobench/candle-web.js';

const text=name=>readFileSync(new URL('../../lab/videobench/'+name,import.meta.url),'utf8');
const source=text('candle-download.js');
const site='https://ensomnia.net';
const hub='https://huggingface.co';
const tokenizer=hub+'/Qwen/Qwen2.5-0.5B-Instruct/resolve/7ae557604adf67be50417f59c2c2f167def9a775/tokenizer.json';
const weights=hub+'/Qwen/Qwen2.5-0.5B-Instruct-GGUF/resolve/9217f5db79a29953eb74d5343926648285ec7e67/qwen2.5-0.5b-instruct-q4_k_m.gguf';
function run({origin=site,body=['ABC','12345678'],fault={}}={}) {
    const calls=[],messages=[],self={};
    let closed=false;
    const ctx={
        self,location:{origin},URL,Uint8Array,
        async fetch(url,options){
            calls.push({url,options});
            const bytes=new TextEncoder().encode(body[calls.length-1]);
            return {
                url,status:200,type:'cors',redirected:false,headers:{get:()=>null},
                body:new ReadableStream({start(c){c.enqueue(bytes);c.close();}}),...(typeof fault==='function'?fault(url):fault)
            };
        },
        postMessage:m=>messages.push(m),
        close:()=>closed=true
    };
    vm.runInNewContext(source.replace('7031645','3').replace('491400032','8'),ctx);
    return {calls,messages,get closed(){return closed;},pull:(data=webChoice.id)=>self.onmessage({data})};
}
test('reviewed browser pair, record, lengths and existing verifier remain pinned',()=>{
    assert.equal(webChoice.id,'qwen-05');
    assert.equal(webChoice.recordSha256,'3fa732a925f279ba81aed8ee01355a3b68798e6e7cee1c49f2b5143abd356a3f');
    assert.equal(webReceipt.weightsSha256,'74a4da8c9fdbcd15bd1f6d01d621410d31c6fc00986f5eb687824e7b93d7a9db');
    assert.equal(webReceipt.tokenizerSha256,'c0382117ea329cdf097041132f6d735924b697924d6f6fc3945713e96ce87539');
    assert.equal(webBytes.weights+webBytes.tokens,498431677);
    for(const n of Object.values(webBytes)) assert.ok(source.includes('size:'+n));
    assert.ok(text('candle-store.js').includes('if(event.isTrusted)'));
    assert.ok(text('index.html').includes("connect-src 'none'"));
});
test('no startup request, injected URL, unrecognized ID or third-party origin',async()=>{
    for (const [origin,id] of [[site,'other'],[site,{url:weights}],['https://example.org',webChoice.id]]){
        const r=run({origin});assert.equal(r.calls.length,0);
        await r.pull(id);assert.equal(r.calls.length,0);
        assert.equal(r.messages[0].state,'untrusted');assert.ok(r.closed);
    }
});
test('sequential pull reads only the two fixed revisions, without credentials or referrer',async()=>{
    const r=run();
    await r.pull();await r.pull();assert.equal(r.calls.length,1);
    await r.pull();await r.pull();assert.ok(r.closed);
    assert.deepEqual(r.calls.map(c=>c.url),[tokenizer,weights]);
    for(const c of r.calls) assert.deepEqual({...c.options},{
        method:'GET',mode:'cors',credentials:'omit',referrerPolicy:'no-referrer',
        cache:'no-store',redirect:'follow'
    });
    assert.deepEqual(r.messages.map(m=>m.done?'end':new TextDecoder().decode(m.chunk)),['ABC','end','12345678','end']);
});
test('reject opaque, partial, wrong final origin, wrong revision and wrong byte counts',async()=>{
    for (const fault of [{type:'opaque'},{status:206},{url:tokenizer+'?wrong'},
        {url:'https://example.org/weights',redirected:true},
        {url:hub+'/api/resolve-cache/models/Qwen/wrong',redirected:true},
        {headers:{get:()=> '99'}}]) {
        const r=run({fault});await r.pull();
        assert.ok(r.closed);assert.ok(['untrusted','source'].includes(r.messages[0].state));
    }
    for(const body of [['A'],['ABCD']]){
        const r=run({body});await r.pull();if(!r.closed)await r.pull();
        assert.ok(r.closed);assert.equal(r.messages.at(-1).state,'untrusted');
    }
});
test('accept only the expected resolver paths for local redirect fixtures',async()=>{
    for(const url of [
        tokenizer.replace(hub+'/',hub+'/api/resolve-cache/models/').replace('/resolve/','/'),
        'https://cas-bridge.xethub.hf.co/xet-bridge-us/'+'a'.repeat(24)+'/'+'0'.repeat(64)+'?signed=test'
    ]) {
        const r=run({fault:{url,redirected:true}});await r.pull();
        assert.equal(new TextDecoder().decode(r.messages[0].chunk),'ABC');
    }
});
test('US model CDN matches exactly on the weights route, never the tokenizer',async()=>{
    const base='https://us.aws.cdn.hf.co/xet-bridge-us/';
    const suffix='a'.repeat(24)+'/'+'1'.repeat(64);
    const valid=base+suffix+'?signature=fixture';
    const token=run({fault:{url:valid,redirected:true}});
    await token.pull();
    assert.equal(token.messages.at(-1).state,'source');
    for(const url of [valid,valid.replace('us.aws','uk.aws'),base+suffix.slice(1),
        base+suffix.slice(0,-1),base+suffix.toUpperCase(),base+suffix+'/other']) {
        const r=run({fault:source=>source===weights?{url,redirected:true}:{}});
        await r.pull();await r.pull();await r.pull();
        if (url===valid) assert.equal(new TextDecoder().decode(r.messages[2].chunk),'12345678');
        else assert.equal(r.messages[2].state,'source');
    }
});
