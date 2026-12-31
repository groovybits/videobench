// Real storage and hash modules on generated streams. The directory, quota,
// pointer, activation, worker transport and controls are software substitutes.
import assert from 'node:assert/strict';
import {test} from 'node:test';
import {readFileSync} from 'node:fs';
import {createHash} from 'node:crypto';
import vm from 'node:vm';
import {webReceipt} from '../../lab/videobench/candle-web.js';

const text=name=>readFileSync(new URL('../../lab/videobench/'+name,import.meta.url),'utf8');
const mount=text('bench.js'),base='https://ensomnia.net/lab/videobench/';
const code=text('candle-web.js').replace('weights:491400032,tokens:7031645','weights:8,tokens:3')
    .replace(webReceipt.weightsSha256,hash('12345678')).replace(webReceipt.tokenizerSha256,hash('ABC'));
// The answer module and bridge must verify the same tiny test pins.
const inline=body=>'data:text/javascript;base64,'+Buffer.from(body).toString('base64');
const readings=new URL('../../lab/videobench/gsi-browser.js?v=studio170',import.meta.url);
const {candleAnswers}=await import(inline(text('candle-answers.js')
    .replace('./candle-web.js',inline(code)).replace('./gsi-browser.js?v=studio170',readings.href)));
const store=text('candle-store.js').replace(/^import .*$/m,'');
const check=text('candle-check.js');
const turn=()=>new Promise(resolve=>setImmediate(resolve));
function hash(s){return createHash('sha256').update(s).digest('hex');}
function setup(phone,disk=new Map(),options={}){
    const controls={},workers=[],reads=[],events={};
    function listen(name,callback){(events[name]??=[]).push(callback);}
    function emit(name,data={}){for(const cb of events[name]||[])cb(data);}
    const $=key=>controls[key]??={files:[],hidden:true,value:key==='gi-model'?'standard':'',
        addEventListener(){},dispatchEvent(){},removeAttribute(){},prepend(...children){
            for(const child of children) if(child.id)controls[child.id]=child;
        }};
    const env={quota:1000,options};
    const navigator={platform:phone?'iPhone':'MacIntel',maxTouchPoints:options.desktop?0:5,
        userAgent:phone?'Mozilla/5.0 (iPhone; CPU iPhone OS 18_5 like Mac OS X) Version/18.5 Mobile/15E148 Safari/605.1.15':
            'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15) Version/18.5 Safari/605.1.15',
        locks:{request:async(name,options,fn)=>fn(env.contended?null:{})},
        storage:{estimate:async()=>env.estimate?env.estimate():({quota:env.quota,usage:0}),getDirectory:async()=>{
            if(env.refuseRoot)throw new DOMException('Private directory unavailable','UnknownError');
            return root;
        }}};
    if(options.noLocks) delete navigator.locks;
    if(options.storageBlocked) Object.defineProperty(navigator,'storage',{get(){
        throw new DOMException('No site storage','SecurityError');
    }});
    class Handle {
        constructor(key){this.key=key;}
        async getFile(){return disk.get(this.key);}
        async createWritable(){
            const parts=[];
            return new WritableStream({
                write(chunk){
                    if(env.full)throw new DOMException('Full','QuotaExceededError');
                    parts.push(chunk);
                },
                close:()=>disk.set(this.key,new Blob(parts))
            });
        }
    }
    const dir={
        async getFileHandle(name,{create}){
            if(!disk.has(name) && !create)throw new DOMException('Missing','NotFoundError');
            return new Handle(name);
        },
        async removeEntry(key){disk.delete(key);}
    };
    const root={getDirectoryHandle:async()=>dir};
    class Worker {
        constructor(url){
            this.name=url.pathname.split('/').at(-1);
            workers.push(this.name);
            const postMessage=data=>queueMicrotask(()=>{if(!this.closed)this.onmessage({data});});
            this.post=postMessage;
            if(this.name==='candle-check.js'){
                this.self={};
                vm.runInNewContext(check,{self:this.self,postMessage,Blob,atob});
            }else if(this.name==='candle-worker.js'){
                assert(options.runtime);
                env.latest=this;
                this.post({step:'ready'});
            }else assert.equal(this.name,'candle-download.js');
        }
        postMessage(message){
            if(this.self)return void this.self.onmessage({data:message});
            if(this.name==='candle-worker.js'){
                if(message.weights) {
                    env.weights=message.weights;
                    return this.post({step:'verified',receipt:env.receipt});
                }
                assert.equal(message.op,'explain');
                env.question=message;
                if(env.crash)return this.onerror();
                if(env.hold)return;
                const {request,field}=message;
                return this.post({step:'answer',reply:{request,field,recordSha256:webReceipt.recordSha256,
                    text:'Tape B contains 2 continuity errors and 3 TEI flags.',used:1}});
            }
            assert.equal(message,'qwen-05');
            if(env.hold)return;
            this.post([{chunk:new TextEncoder().encode('ABC')},{done:true},
                {chunk:new TextEncoder().encode('12345678')},{done:true}][reads.push(message)-1]);
        }
        terminate(){this.closed=true;}
    }
    const ctx=vm.createContext({$,Worker,Blob,URL,navigator,DOMException,AbortController,TransformStream,ReadableStream,
        Uint8Array,crypto,clearTimeout,setTimeout,isSecureContext:true,location:new URL(base),
        FileSystemFileHandle:options.noWrite?undefined:Handle,window:{addEventListener:listen},
        WebAssembly:options.runtime||options.simd?WebAssembly:{validate:()=>false},Event,
        localStorage:{getItem(key){
            if (options.denied) throw new DOMException('Blocked','SecurityError');
            return disk.get(key)??null;
        },setItem(key,value){
            if(env.failMarker)throw new DOMException('Full','QuotaExceededError');
            disk.set(key,value);
        },removeItem:key=>disk.delete(key)},
        document:{createElement:()=>({}),addEventListener:listen},candleBusy:()=>!!env.busy,
        modelChanged:()=>{assert(options.runtime);env.ui?.cancel();}});
    const guard=mount.slice(mount.indexOf('const appleMobile='),mount.indexOf('const appleWeb='));
    const get=name=>mount.match(new RegExp('const '+name+'=.*;'))[0];
    const calls=guard+'\nconst candleBrowser=true;\n'+get('candleBridge')+'\n'+get('candleStorage')+
        '\n;({candleBridge,candleStorage,webChoice})';
    // Only the 11-byte synthetic runtime exercises future mobile activation.
    // Production-policy cases retain the reviewed record's exact mobile decision.
    const source=options.runtime && !options.desktop ?
        code.replace('mobileInference:false','mobileInference:true') : code;
    const {candleBridge,candleStorage,webChoice}=vm.runInContext((source+'\n'+store)
        .replaceAll('import.meta.url',JSON.stringify(base+'candle-store.js')).replaceAll('export ','')+'\n'+calls,ctx);
    env.receipt=vm.runInContext('webReceipt',ctx);
    function hide(){ctx.document.hidden=true;emit('visibilitychange');}
    function files(w='12345678',t='ABC'){
        $('candle-weights').files=[new Blob([w])];$('candle-tokens').files=[new Blob([t])];
        $('candle-tokens').onchange();
    }
    const click=async id=>{await $('candle-'+id).onclick();return $('candle-storage-note').textContent;};
    assert.equal(candleBridge.storageOnly,!options.runtime);
    assert.equal($('gi-model').value,'standard');
    if(!options.runtime) assert.equal($('candle-guide').hidden,true);
    if (!options.runtime) {
        assert.match($('candle-intro').textContent,/temporarily off.*reloads.*without a download.*keep/i);
        assert.equal($('candle-import').hidden,true);
        assert.equal($('candle-weights').disabled,true);
        assert.equal($('candle-tokens').disabled,true);
        for(const name of ['save','reopen']){
            const key=$('candle-'+name);
            assert(key.hidden && key.disabled && !key.onclick);
        }
        assert(!controls['candle-download']);
    }
    assert.deepEqual(workers,[]);
    return {disk,env,$,emit,hide,workers,reads,files,click,candleBridge,candleStorage,webChoice};
}
for(const phone of [true,false]){
    const label=phone?'phone':'touch tablet with desktop UA';
    const marker='videobench-candle-05-files';
    function previousPair(){
        return new Map([[marker,'a'],['a-tokens',new Blob(['ABC'])],['a-weights',new Blob(['12345678'])]]);
    }
    test(label+' offers measured answers only on fresh, saved and manual paths',async()=>{
        const original=setup(phone,new Map(),{simd:true});
        assert.equal(original.webChoice.mobileInference,false);
        assert.equal(original.$('candle-storage').hidden,true);
        const disk=previousPair(), before=new Map(disk);
        const reopened=setup(phone,disk,{simd:true});
        assert.equal(reopened.$('candle-storage').hidden,false);
        assert.equal(reopened.$('candle-remove').hidden,false);
        const state={report:{mux:{b:{packets:297,cc:2,tei:3,errors:[5],programs:1,pids:5}}},
            revision:1,field:'transport.b',selection:webReceipt.model,busy:false};
        for(const [tab,manual] of [[original,false],[reopened,false],[reopened,true]]){
            if(manual)tab.files();
            assert(!tab.candleBridge.hasPair());
            const ui=candleAnswers({current:()=>state,bridge:tab.candleBridge});
            for(const question of ['How many continuity errors and TEI flags are in Tape B?',
                'What should I check?', '']){
                const answer=await ui.ask(question).settled;
                assert.match(answer.text,/297/);
                assert(!answer.generated);
            }
            assert.equal(tab.$('gi-model').value,'standard');
            assert.deepEqual(tab.workers,[]);
            assert.equal(tab.reads.length,0);
            assert.deepEqual(disk,before);
        }
    });
    test(label+' leaves the saved copy alone until explicit removal',async()=>{
        const disk=previousPair(), before=new Map(disk);
        const r=setup(phone,disk);
        const remove=r.$('candle-remove');
        await remove.onclick({isTrusted:false});
        assert.deepEqual(disk,before);
        r.env.busy=true;
        await remove.onclick({isTrusted:true});
        assert.deepEqual(disk,before);
        r.env.busy=false;
        r.env.contended=true;
        await remove.onclick({isTrusted:true});
        assert.deepEqual(disk,before);
        assert.equal(remove.disabled,false);
        r.env.contended=false;
        await remove.onclick({isTrusted:true});
        assert.equal(disk.size,0);
        assert(remove.hidden);
        assert.match(r.$('candle-storage-note').textContent,/removed/);
        assert.deepEqual(r.workers,[]);
    });
    test(label+' never deletes a replacement based on a stale slot',async()=>{
        const disk=previousPair(),r=setup(phone,disk);
        disk.set(marker,'b');
        const before=new Map(disk);
        await r.$('candle-remove').onclick({isTrusted:true});
        assert.deepEqual(disk,before);
        disk.clear();r.emit('storage',{key:marker});
        assert(r.$('candle-storage').hidden);
        await r.$('candle-remove').onclick({isTrusted:true});
        assert.deepEqual(r.workers,[]);
    });
    const trial=disk=>setup(phone,disk,{runtime:true});
    test(label+' synthetic pair refuses changed bytes, quota, lock contention and failed activation without losing old files',async()=>{
        const r=trial();
        r.files();await r.click('save');
        for(const [field,value,re] of [['bad',true,/verification failed/],['quota',10,/Not enough/],
            ['quota',undefined,/could not be checked/],['contended',true,/another tab/],['full',true,/Not enough/],
            ['failMarker',true,/Not enough/],['busy',true,/Finish/]]){
            r.files(field==='bad'?'abcdefgh':'12345678');
            r.env[field]=value;
            assert.match(await r.click('save'),re);
            r.env[field]=field==='quota'?1000:false;
            assert.equal(r.disk.size,3);
            assert.match(await r.click('reopen'),/Reopened and verified/);
        }
        r.files();assert.match(await r.click('save'),/Saved and verified/);
        assert.equal(r.disk.size,3);
        assert.ok(r.disk.has('b-weights')&&!r.disk.has('a-weights'));
        const blocked=setup(phone,r.disk,{noWrite:true});
        assert.equal(blocked.candleStorage,null);
        assert.equal(blocked.$('candle-save').disabled,true);
        assert(blocked.$('candle-storage').hidden);
    });
    test(label+' synthetic hosted flow needs explicit activation and cancels a pending transfer',async()=>{
        const r=trial();
        const button=r.$('candle-download');
        assert.match(button.textContent,/Download & use/);
        button.onclick({isTrusted:false});assert.deepEqual(r.workers,[]);
        const wait=async()=>{for(let i=0;i<200 && r.$('candle-save').disabled;i++)await turn();
            assert.equal(r.$('candle-save').disabled,false);};
        button.onclick({isTrusted:true});await wait();
        assert.deepEqual(r.workers,['candle-download.js','candle-check.js']);
        assert.equal(r.reads.length,4);
        assert.match(r.$('candle-storage-note').textContent,/Saved and verified/);
        r.env.hold=true;
        button.onclick({isTrusted:true});await turn();r.candleStorage.cancel();await wait();
        assert.match(r.$('candle-storage-note').textContent,/Stopped/);
        assert.equal(r.disk.size,3);
        assert.match(await r.click('reopen'),/Reopened and verified/);
    });
}

// The inference worker here is a strict software substitute. Only the
// storage verifier runs Wasm. No model files or network are needed.
for (const phone of [true,false]){
    const label=phone?'synthetic small-model iPhone':'synthetic small-model touch iPad';
    const fixture=disk=>setup(phone,disk,{runtime:true});
    const question='How many continuity errors and TEI flags are in Tape B?';
    const state={report:{mux:{b:{packets:297,cc:2,tei:3,errors:[5],programs:1,pids:5}}},
        revision:1,field:'transport.b',selection:webReceipt.model,busy:false};
    const wait=async r=>{
        for(let i=0;i<200 && r.$('candle-save').disabled;i++)await turn();
        assert.equal(r.$('candle-save').disabled,false);
    };
    test(label+' an advertised but inaccessible directory offers verified tab use without downloading',async()=>{
        const r=fixture();
        r.env.refuseRoot=true;
        r.$('candle-download').onclick({isTrusted:true});
        await wait(r);
        assert.match(r.$('candle-storage-note').textContent,/open site storage/i);
        assert.equal(r.$('candle-download').hidden,true);
        assert.match(r.$('candle-save').textContent,/this tab/);
        assert.equal(r.$('gi-model').value,'standard');
        r.files();
        await r.$('candle-save').onclick({isTrusted:false});
        assert.deepEqual(r.workers,[]);
        await r.$('candle-save').onclick({isTrusted:true});
        assert(r.candleBridge.hasPair());
        assert.equal(r.$('gi-model').value,'candle');
        assert.equal(r.disk.size,0);
        assert.equal(r.reads.length,0);
    });
    test(label+' temporary directory failure preserves a previous pair and allows retry',async()=>{
        const r=fixture();
        r.files();
        await r.click('save');
        const old=new Map(r.disk);
        r.env.refuseRoot=true;
        assert.match(await r.click('reopen'),/open site storage/i);
        assert.deepEqual(r.disk,old);
        assert(r.candleBridge.hasPair());
        assert.equal(r.$('candle-reopen').hidden,false);
        r.env.refuseRoot=false;
        assert.match(await r.click('reopen'),/Reopened and verified/);
        assert.equal(r.reads.length,0);
    });
    for(const action of ['hide','cancel']) test(label+' '+action+' during a pending space check keeps the old pair usable',async()=>{
        const r=fixture();
        r.files();
        assert.match(await r.click('save'),/Saved and verified/);
        const previous=new Map(r.disk);
        let release;
        r.env.estimate=()=>new Promise(resolve=>{release=resolve;});
        r.$('candle-download').onclick({isTrusted:true});
        await turn();
        assert.equal(typeof release,'function');
        assert.equal(r.$('candle-save').disabled,true);
        r.env.estimate=null;
        if(action==='hide')r.hide();
        else r.$('candle-cancel').onclick();
        await wait(r);
        assert.match(r.$('candle-storage-note').textContent,/Stopped/);
        assert(r.candleBridge.hasPair());
        assert.deepEqual(r.disk,previous);
        const space=r.$('candle-space').textContent;
        release({quota:9000000,usage:0});
        await turn();
        assert.equal(r.$('candle-space').textContent,space);
        assert.deepEqual(r.workers,['candle-check.js']);
        assert.deepEqual(r.disk,previous);
        assert.equal(r.reads.length,0);
        assert.match(await setup(phone,r.disk,{runtime:true}).click('reopen'),/Reopened and verified/);
    });
    for (const capability of ['denied','noLocks','storageBlocked']) test(label+' verified manual pair with '+capability,async()=>{
        const disk=new Map([['protected','untouched']]);
        const r=setup(phone,disk,{runtime:true,[capability]:true});
        assert.ok(r.candleStorage);
        assert.equal(r.$('candle-download').onclick,undefined);
        assert.ok(r.$('candle-remove').hidden && r.$('candle-reopen').hidden);
        assert.match(r.$('candle-save').textContent,/this tab/);
        r.files();
        r.$('candle-save').onclick({isTrusted:false});
        assert.deepEqual(r.workers,[]);
        await r.$('candle-save').onclick({isTrusted:true});
        assert.deepEqual(r.workers,['candle-check.js']);
        assert.equal(r.$('gi-model').value,'candle');
        assert.equal(r.reads.length,0);
        assert.deepEqual([...r.disk],[['protected','untouched']]);
        const ui=r.env.ui=candleAnswers({current:()=>state,bridge:r.candleBridge});
        const ask=ui.ask(question);
        assert.match(ask.initial.text,/2 continuity errors.*3 transport error indicators.*297 packets/);
        assert.equal((await ask.settled).state,'ready');
        r.emit('pagehide');
        assert.equal(r.candleBridge.hasPair(),false);
        const blocked=setup(phone,disk,{[capability]:true});
        assert.equal(blocked.candleStorage,null);
        assert.equal(blocked.$('candle-save').disabled,true);
    });
    test(label+' verifies a local pair for this tab when the browser cannot write files',async()=>{
        const fresh=()=>setup(phone,new Map(),{runtime:true,noWrite:true});
        const r=fresh();
        assert.ok(r.candleStorage);
        assert.match(r.$('candle-save').textContent,/this tab/);
        assert.equal(r.$('candle-download').onclick,undefined);
        assert.ok(r.$('candle-reopen').hidden && r.$('candle-remove').hidden);
        const use=()=>r.$('candle-save').onclick({isTrusted:true});
        r.files();
        r.$('candle-save').onclick({isTrusted:false});
        assert.deepEqual(r.workers,[]);
        r.env.busy=true;
        await use();r.env.busy=false;
        assert.deepEqual(r.workers,[]);
        const interrupted=fresh();
        interrupted.files();
        const pending=interrupted.$('candle-save').onclick({isTrusted:true});
        interrupted.hide();
        await pending;
        assert.equal(interrupted.candleBridge.hasPair(),false);
        assert.equal(interrupted.$('gi-model').value,'standard');
        assert.deepEqual(interrupted.workers,['candle-check.js']);
        assert.equal(interrupted.disk.size,0);
        r.files('87654321');
        await use();
        assert.equal(r.candleBridge.hasPair(),false);
        assert.match(r.$('candle-storage-note').textContent,/failed/);
        r.files();await use();
        assert.match(r.$('candle-storage-note').textContent,/this tab/);
        assert.equal(r.$('gi-model').value,'candle');
        assert.deepEqual(r.workers,['candle-check.js','candle-check.js']);
        const ui=r.env.ui=candleAnswers({current:()=>state,bridge:r.candleBridge});
        const ask=ui.ask(question);
        assert.match(ask.initial.text,/2 continuity errors.*3 transport error indicators.*297 packets/);
        assert.equal((await ask.settled).state,'ready');
        assert.equal(r.disk.size,0);
        assert.equal(r.reads.length,0);
        r.emit('pagehide');
        assert.equal(r.candleBridge.hasPair(),false);
        assert.equal(fresh().candleBridge.hasPair(),false);
    });
    test(label+' explicit install, separate reopen, then measured Ask and simulated runtime failure',async()=>{
        const r=fixture();
        const download=r.$('candle-download');
        assert.match(download.textContent,/Download & use/);
        download.onclick({isTrusted:false});assert.deepEqual(r.workers,[]);
        download.onclick({isTrusted:true});await wait(r);
        assert.deepEqual(r.workers,['candle-download.js','candle-check.js']);
        assert.equal(r.$('gi-model').value,'candle');
        assert(r.candleBridge.hasPair());
        const next=fixture(r.disk);
        assert(!next.candleBridge.hasPair());
        assert.match(await next.click('reopen'),/Reopened and verified/);
        assert.equal(next.$('gi-model').value,'candle');
        assert.deepEqual(next.workers,['candle-check.js']);
        const ui=next.env.ui=candleAnswers({current:()=>state,bridge:next.candleBridge});
        const ask=ui.ask(question);
        assert.match(ask.initial.text,/2 continuity errors.*3 transport error indicators.*297 packets/);
        assert.equal((await ask.settled).state,'ready');
        assert.equal(next.env.weights,r.disk.get('a-weights'));
        assert.equal(next.env.question.question,question);
        assert.equal(next.reads.length,0);
        next.env.crash=true;
        const failed=await ui.ask(question).settled;
        assert.equal(failed.state,'unavailable');
        assert.equal(failed.text,ask.initial.text);
        assert(!failed.generated);
        assert.match(failed.message,/measurements/);
        assert(next.env.latest.closed);
        await next.click('remove');
        assert.equal(next.disk.size,0);
        assert(!next.candleBridge.hasPair());
        assert.equal((await ui.ask(question).settled).state,'absent');
    });
    test(label+' activation failure preserves previous selection, cancellation rejects late answers',async()=>{
        const r=fixture();
        r.files();
        assert(!r.candleBridge.hasPair());
        await r.click('save');
        const first=r.disk.get('a-weights');
        assert(r.candleBridge.hasPair());
        r.env.failMarker=true;
        r.$('candle-download').onclick({isTrusted:true});await wait(r);
        assert.match(r.$('candle-storage-note').textContent,/Not enough/);
        assert.equal(r.disk.get('a-weights'),first);
        assert(!r.disk.has('b-weights'));
        assert(r.candleBridge.hasPair());
        r.env.hold=true;
        const view={...state};
        const ui=r.env.ui=candleAnswers({current:()=>view,bridge:r.candleBridge});
        for(const kind of ['canceled','busy','stale','hidden']){
            const job=ui.ask(question);
            await turn();
            const worker=r.env.latest;
            assert.equal(r.env.weights,first);
            assert(worker&&!worker.closed);
            if(kind==='hidden')r.hide();
            if(kind==='canceled')ui.cancel();
            if(kind==='busy'){view.busy=true;ui.refresh();}
            if(kind==='stale'){view.revision++;ui.refresh();}
            assert(worker.closed);
            worker.onmessage({data:{step:'answer',reply:{...r.env.question,text:'late',used:1}}});
            const reply=await job.settled;
            assert.equal(reply.state,kind==='hidden'?'canceled':kind);
            assert.equal(reply.text,kind==='stale'?'':job.initial.text);
            assert(!reply.generated);
            view.busy=false;
        }
        r.emit('pagehide');
        assert(!r.candleBridge.hasPair());
        assert.equal(r.disk.get('a-weights'),first);
    });
}

for(const phone of [true,false]){
    const label=phone?'synthetic small-model iPhone':'synthetic small-model touch iPad';
    test(label+' hidden setup abort and cross-tab removal discard only the active handles',async()=>{
        const options={runtime:true},r=setup(phone,new Map(),options);
        r.files();
        assert.match(await r.click('save'),/Saved and verified/);
        const previous=new Map(r.disk);
        r.env.hold=true;
        r.$('candle-download').onclick({isTrusted:true});
        await turn();
        r.hide();
        for(let i=0;i<200 && r.$('candle-save').disabled;i++)await turn();
        assert.match(r.$('candle-storage-note').textContent,/Stopped/);
        assert.deepEqual(r.disk,previous);
        assert(r.candleBridge.hasPair());
        r.emit('pagehide');
        assert(!r.candleBridge.hasPair());
        const b=setup(phone,r.disk,options);
        await b.click('reopen');
        b.emit('storage',{key:'unrelated'});
        assert(b.candleBridge.hasPair());
        await setup(phone,b.disk,options).click('remove');
        b.emit('storage',{key:'videobench-candle-05-files'});
        assert(!b.candleBridge.hasPair());
        assert.equal(b.$('candle-reopen').hidden,true);
        assert.match(b.$('candle-storage-note').textContent,/another tab/);
    });
}

test('desktop streams to private files and retains the verified slot if replacement fails',async()=>{
    const disk=new Map();
    const profile=()=>setup(false,disk,{runtime:true,desktop:true});
    const r=profile();
    assert(!r.candleBridge.mobile);
    r.files();
    assert.match(await r.click('save'),/Verified and selected/);
    const original=disk.get('a-weights');
    assert(original && r.candleBridge.hasPair());
    const reopened=profile();
    assert(!reopened.candleBridge.hasPair());
    assert.match(await reopened.click('reopen'),/Verified and selected/);
    assert(reopened.candleBridge.hasPair());
    reopened.env.failMarker=true;
    reopened.files();
    assert.match(await reopened.click('save'),/Not enough/);
    assert.equal(disk.get('a-weights'),original);
    assert(!disk.has('b-weights'));
    const next=profile();
    assert.match(await next.click('reopen'),/Verified and selected/);
    assert.match(await next.click('remove'),/removed/);
    assert(!next.candleBridge.hasPair());
    assert(!disk.has('a-weights'));
});
