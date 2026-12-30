// SPDX-License-Identifier: LGPL-2.1-or-later
// Each job owns exactly one parent-allocated OPFS entry. A child may fill its
// inherited handle. No received message can designate an entry for deletion.
import {assertDecision} from './preflight.mjs';
import {MAX_STANDALONE_BYTES} from './long-hls.mjs';
const validBytes=n=>Number.isSafeInteger(n) && n>0 && n<=MAX_STANDALONE_BYTES && n%188===0;
const delay=ms=>new Promise(resolve=>setTimeout(resolve,ms));
function deferred() {
    let resolve,reject;
    const promise=new Promise((yes,no)=>{resolve=yes;reject=no;});
    promise.catch(()=>{}); // Preserve rejection for await even during early Stop.
    return {resolve,reject,promise};
}
function check(ok,message){if(!ok)throw Error(message);}

export async function reserve(directory,name){
    return navigator.locks.request('studio-ts-stage-create',async()=>{
        try{
            await directory.getFileHandle(name);
            throw Error('Refusing an existing stage.');
        }catch(e){if(e.name!=='NotFoundError')throw e;}
        return directory.getFileHandle(name,{create:true});
    });
}

// Worker.terminate() is synchronous at the JS boundary. The storage lock may
// take longer to release. Retain this job's exclusive lease through deletion.
export async function reap(directory,owned){
    for(let attempt=0;;attempt++){
        try{
            const current=await directory.getFileHandle(owned.name);
            check(await current.isSameEntry(owned),'The stage identity changed. Refusing cleanup.');
            await directory.removeEntry(owned.name);
            return attempt+1;
        }catch(error){
            if(error.name==='NotFoundError')return attempt+1;
            if(!['NoModificationAllowedError','InvalidModificationError',
                'InvalidStateError','UnknownError'].includes(error.name) || attempt>=36)throw error;
            if(attempt%5===0)console.log('Waiting for release',attempt,error.name,Math.round(performance.now()));
            await delay(Math.min(400,4*2**attempt));
        }
    }
}

export function startEncode({movie,binary,module,decision,current,withAudio,onProgress,onCheck,timeoutMs=120000}){
    check(movie instanceof File && module instanceof WebAssembly.Module &&
        typeof withAudio==='boolean','A checked module, explicit movie and audio choice are required.');
    check(Number.isSafeInteger(timeoutMs) && timeoutMs>0 && timeoutMs<=2147483647,'Invalid watchdog.');
    function verify(){
        check(current() && withAudio,'The recording or source has changed.');
        assertDecision(movie,module,decision);
    }
    verify();
    const id=crypto.randomUUID(),name='studio-stage-'+id+'.ts';
    const ready=deferred(),completion=deferred(),release=deferred(),closed=deferred();
    let state='opening',worker,failure,attempts=0,terminated=0,timer;
    function terminate(){
        if(!worker)return;
        const old=worker;worker=null;
        old.onmessage=old.onmessageerror=old.onerror=null;
        old.terminate();
        terminated++;
    }
    function end(error){
        if(state==='closing' || state==='closed')return closed.promise;
        failure=error;
        state='closing'; // synchronous invalidation before any storage work
        clearTimeout(timer);
        terminate();
        completion.resolve(null);
        release.resolve();
        return closed.promise;
    }
    function stop(){return end(new DOMException('Transport job stopped.','AbortError'));}
    function close(){return state==='ready'?end(null):stop();}

    function startWorker(handle){
        const target=new Worker(new URL('./encode.mjs',import.meta.url),{type:'module',name:id});
        worker=target;state='running';
        const current=()=>state==='running' && worker===target;
        target.onerror=event=>{if(current())end(Error(event.message||'Transport worker failed.'));};
        target.onmessageerror=()=>{if(current())end(Error('Unreadable worker response.'));};
        let checked=0,timing=0;
        target.onmessage=event=>{
            const message=event.data;
            if(!current() || message?.id!==id)return;
            try{
                verify();
                if(message.kind==='timing'){
                    check(!checked && Number.isInteger(message.percent) && message.percent>timing &&
                        message.percent<100,'Unexpected timing progress.');
                    timing=message.percent;
                    onCheck?.(timing,true);
                    return;
                }
                if(message.kind==='checking'){
                    check(Number.isInteger(message.percent) && message.percent>checked &&
                        message.percent<100,'Unexpected source progress.');
                    checked=message.percent;
                    onCheck?.(checked);
                    return;
                }
                if(message.kind==='progress'){
                    checked=100;
                    check(validBytes(message.bytes),'Bad progress.');
                    arm();
                    onProgress?.({id,bytes:message.bytes});
                    return;
                }
                if(message.kind==='failed')throw Error(message.reason||'Conversion failed.');
                check(message.kind==='finished','Unexpected worker response.');
                const r=message.receipt;
                check(r.rc===0 && r.denials===0 && validBytes(r.bytes) &&
                    Number.isSafeInteger(r.packets) && r.packets===r.bytes/188 && r.carry===0 &&
                    Number.isSafeInteger(r.videoPES) && Number.isSafeInteger(r.audioPES) &&
                    r.videoPES>0 && (withAudio?r.audioPES>0:r.audioPES===0),'Invalid receipt.');
                check(r.report?.encoded===decision.frames && r.videoPES===decision.frames &&
                    r.report.audioPackets===decision.audioPackets,'The saved tracks did not match the review.');
                state='checking';
                terminate();
                completion.resolve(r);
            }catch(error){end(error);}
        };
        target.postMessage({id,handle,binary,module,movie,withAudio,decision});
    }

    async function run(lock){
        check(lock,'A job with this identity is already active.');
        if(state!=='opening')return;
        const directory=await navigator.storage.getDirectory();
        if(state!=='opening')return;
        // A Stop while creation is pending still receives and cleans that exact handle.
        verify();
        const owned=await reserve(directory,name);
        try{
            if(state!=='opening')return;
            verify();
            startWorker(owned);
            const receipt=await completion.promise;
            if(state!=='checking')return;
            const file=await owned.getFile();
            if(state!=='checking')return;
            verify();
            check(file.size===receipt.bytes,'The staged size changed.');
            clearTimeout(timer);
            state='ready';
            ready.resolve({id,receipt,file});
            await release.promise;
        }finally{
            terminate();
            attempts=await reap(directory,owned);
        }
    }
    async function lifecycle(){
        try{
            await navigator.locks.request('studio-ts-job-'+id,{ifAvailable:true},run);
            if(failure)ready.reject(failure);
            closed.resolve({id,attempts,terminated});
        }catch(error){
            ready.reject(error);
            closed.reject(error);
        }finally{
            state='closed';
            clearTimeout(timer);
        }
    }
    function arm(){
        clearTimeout(timer);
        timer=setTimeout(()=>end(new DOMException('No encoder progress.','TimeoutError')),timeoutMs);
    }
    arm();
    lifecycle();
    return Object.freeze({id,name,ready:ready.promise,closed:closed.promise,close,stop,get state(){return state;}});
}
