// Only the reviewed record. No network, report, recipe or tape access here.
import {webChoice,webBytes} from './candle-web.js';

const identity={model:webChoice.id,recordSha256:webChoice.recordSha256};
const total=webBytes.weights+webBytes.tokens;
const mb=n=>Math.floor(n/1e6)+' MB';
const fail=state=>{throw Object.assign(new Error(state),{state});};
function pinned(pair) {
    return pair?.model===identity.model && pair.recordSha256===identity.recordSha256;
}
function whole(pair) {
    return pinned(pair) && ['weights','tokens'].every(key=>
        pair[key] instanceof Blob && pair[key].size===webBytes[key]);
}

// One database, store and key for this model only. Both blobs replace the
// previous record in one transaction, after the storage worker verifies both digests.
async function local(action,signal,pair) {
    signal.throwIfAborted();
    const db=await new Promise((resolve,reject)=>{
        const r=indexedDB.open('videobench-candle-05',1);
        r.onupgradeneeded=()=>r.result.createObjectStore('model');
        r.onsuccess=()=>resolve(r.result);
        r.onerror=()=>reject(r.error);
    });
    try {
        signal.throwIfAborted();
        return await new Promise((resolve,reject)=>{
            const tx=db.transaction('model',action==='get'||action==='count'?'readonly':'readwrite');
            const store=tx.objectStore('model'),id=identity.model;
            const abort=()=>{try{tx.abort();}catch{/* Already committed. */}};
            signal.addEventListener('abort',abort,{once:true});
            let result;
            tx.onabort=()=>{
                signal.removeEventListener('abort',abort);
                reject(tx.error || signal.reason || new Error('Storage unavailable'));
            };
            tx.oncomplete=()=>{
                signal.removeEventListener('abort',abort);
                resolve(result);
            };
            if (action==='remove') return void store.delete(id);
            if (action==='put') {
                if (!whole(pair)) return abort();
                store.put(pair,id);
            }
            const read=action==='count'?store.count(id):store.get(id);
            read.onsuccess=()=>{
                result=read.result;
                if (action==='put' && !whole(result)) abort();
            };
        });
    } finally {db.close();}
}

// Snapshot bytes rather than persisting file handles. Bound each stream even
// when the provider does not know its response length in advance.
async function collect(streams,signal,progress) {
    if (!pinned(streams)) fail('untrusted');
    const pair={...identity};
    for (const key of ['tokens','weights']) {
        signal.throwIfAborted();
        let size=0;
        const limited=streams[key].pipeThrough(new TransformStream({
            transform(chunk,controller){
                if (!(chunk instanceof Uint8Array) || chunk.byteLength>webBytes[key]-size)
                    fail('untrusted');
                size+=chunk.byteLength;
                progress.value+=chunk.byteLength;
                controller.enqueue(chunk);
            }
        }),{signal});
        try {pair[key]=await new Response(limited).blob();}
        catch (error) {
            // Response.blob can collapse a stream rejection to TypeError.
            if (streams.failure) fail(streams.failure);
            throw error;
        }
        if (size!==webBytes[key]) fail('untrusted');
    }
    return pair;
}

// Stream into private files when supported, including on desktop. The
// active slot changes only after both files have passed verification.
// Desktops without private file writers can still use IndexedDB.
const folder='videobench-candle-05-files';
function fileDepot(){
    try {
        // Accessing a storage API can itself fail under browser policy.
        if (!globalThis.isSecureContext || !globalThis.Worker || !globalThis.WebAssembly ||
            !globalThis.crypto?.subtle || !crypto.randomUUID || !globalThis.TransformStream ||
            !navigator.locks?.request || !navigator.storage?.getDirectory ||
            !globalThis.FileSystemFileHandle?.prototype?.createWritable) return null;
        const pointer=globalThis.localStorage;
        const current=()=>pointer.getItem(folder);
        current();
        return {current,run(action,signal,transfer,expectedSlot){
            return navigator.locks.request(folder,{ifAvailable:true},async lock=>{
                if (!lock) fail('inuse');
                signal.throwIfAborted();
                const previous=current();
                if (expectedSlot!==undefined && previous!==expectedSlot) fail('inuse');
                const writing=action==='save'||action==='download';
                let root;
                try { root=await navigator.storage.getDirectory(); }
                catch { fail('directory'); }
                signal.throwIfAborted();
                let dir;
                try {dir=await root.getDirectoryHandle(folder,{create:writing});}
                catch (e) {
                    if (e.name!=='NotFoundError') throw e;
                    if (action!=='remove') fail('missing');
                }
                const slots=['a','b'];
                async function discard(slot){
                    for(const key of ['weights','tokens']){
                        try {await dir.removeEntry(slot+'-'+key);}
                        catch (e) {if (e.name!=='NotFoundError') throw e;}
                    }
                }
                if (action==='remove') {
                    if (dir) for(const slot of slots) await discard(slot);
                    pointer.removeItem(folder);
                    return;
                }
                if (previous!==null && !slots.includes(previous)) fail('missing');
                if (!writing && !previous) fail('missing');
                const slot=writing?(previous==='a'?'b':'a'):previous;
                let committed=false;
                try {
                    const handles={};
                    for(const key of ['tokens','weights']){
                        handles[key]=await dir.getFileHandle(slot+'-'+key,{create:writing});
                        signal.throwIfAborted();
                    }
                    await transfer(handles,()=>{
                        signal.throwIfAborted();
                        if (current()!==previous) fail('inuse');
                        if (writing) pointer.setItem(folder,slot);
                        committed=true;
                    });
                } finally {
                    // Never remove the committed copy on an interrupted replacement.
                    const discardSlot=committed?previous:slot;
                    if (writing && discardSlot) await discard(discardSlot).catch(()=>{});
                }
            });
        }};
    } catch {return null;}
}

// pipeTo applies backpressure. Never construct a whole-response Blob on
// this path. Tokens and weights are written and closed one at a time.
async function streamFiles(source,handles,signal,progress) {
    if (!pinned(source)) fail('untrusted');
    for (const key of ['tokens','weights']) {
        signal.throwIfAborted();
        let n=0;
        const writer=await handles[key].createWritable();
        const limited=new TransformStream({
            transform(chunk,c) {
                if (!(chunk instanceof Uint8Array) || chunk.byteLength>webBytes[key]-n) fail('untrusted');
                n+=chunk.byteLength;
                progress.value+=chunk.byteLength;
                c.enqueue(chunk);
            }
        });
        try {await source[key].pipeThrough(limited,{signal}).pipeTo(writer,{signal});}
        catch (e) {if (source.failure) fail(source.failure);throw e;}
        if (n!==webBytes[key]) fail('untrusted');
    }
}

// Enable only on the hosted player. Neither report data nor a
// caller-supplied URL can cross the worker boundary. Pull one chunk at a time.
function hostedPair() {
    const script=new URL('./candle-download.js',import.meta.url);
    if (location.origin!=='https://ensomnia.net' || script.origin!==location.origin ||
        !script.pathname.startsWith('/lab/videobench/') ||
        identity.model!=='qwen-05' ||
        identity.recordSha256!=='3fa732a925f279ba81aed8ee01355a3b68798e6e7cee1c49f2b5143abd356a3f') return null;
    return {
        ...identity,providerName:'Hugging Face',license:'Apache-2.0',
        disclosure:'Download contacts Hugging Face and its delivery network. They can see your IP address and this site’s origin. Your tapes, reports and questions stay here.',
        open(id,signal) {
            signal.throwIfAborted();
            if (id!==identity.model) fail('untrusted');
            const worker=new Worker(script,{type:'module',credentials:'omit'});
            let pending,timer,failure,ended=false;
            function finish(state) {
                if (ended) return;
                ended=true;
                if (state==='untrusted' || state==='source') failure=state;
                clearTimeout(timer);
                signal.removeEventListener('abort',cancel);
                worker.terminate();
                if (pending) pending.reject(Object.assign(new Error(state),{state}));
                pending=null;
            }
            function cancel(){finish('cancelled');}
            signal.addEventListener('abort',cancel,{once:true});
            worker.onerror=worker.onmessageerror=()=>finish('source');
            worker.onmessage=({data})=>{
                if (!pending || data?.state) return finish(data?.state==='untrusted'?'untrusted':'source');
                const {controller,resolve,last}=pending;
                clearTimeout(timer);
                try {
                    if (data?.done===true) controller.close();
                    else if (data?.chunk instanceof Uint8Array) controller.enqueue(data.chunk);
                    else return finish('untrusted');
                } catch {return finish('source');}
                pending=null;
                resolve();
                if (data.done && last) finish('complete');
            };
            function stream(last) {
                return new ReadableStream({
                    pull(controller) {
                        if (pending || ended) fail('source');
                        return new Promise((resolve,reject)=>{
                            pending={resolve,reject,controller,last};
                            timer=setTimeout(()=>finish('source'),45000);
                            worker.postMessage(identity.model);
                        });
                    },
                    cancel
                },{highWaterMark:0});
            }
            return {...identity,tokens:stream(false),weights:stream(true),
                get failure(){return failure;}};
        }
    };
}

export function mountCandleStorage($,bridge,busy,provider=hostedPair()) {
    const panel=$('candle-storage'),save=$('candle-save'),open=$('candle-reopen');
    const remove=$('candle-remove'),note=$('candle-storage-note');
    const cancelButton=$('candle-cancel'),progress=$('candle-progress');
    const mobile=bridge.mobile;
    const depot=fileDepot();
    // An earlier mobile build could save this pair. Read only its small
    // pointer. Do not fetch, open or verify a model that cannot answer.
    if (bridge.storageOnly) {
        save.hidden=save.disabled=open.hidden=open.disabled=true;
        $('candle-destination').hidden=$('candle-space').hidden=true;
        if (!depot) return null;
        let slot;
        function refresh(){
            try { slot=depot.current(); } catch { slot=null; }
            panel.hidden=remove.hidden=slot!=='a' && slot!=='b';
        }
        refresh();
        window.addEventListener('storage',event=>{
            if (event.key===folder || event.key===null) {
                note.textContent='';
                refresh();
            }
        });
        remove.textContent='Remove saved Candle files';
        remove.onclick=async event=>{
            if (!event?.isTrusted || remove.hidden || remove.disabled || document.hidden) return;
            if (busy()) {
                note.textContent='Finish recording or encoding before removing the saved files.';
                return;
            }
            remove.disabled=true;
            try {
                await depot.run('remove',new AbortController().signal,null,slot);
                remove.hidden=true;
                note.textContent='Saved model removed. Original files are unchanged.';
            } catch {
                refresh();
                note.textContent='Could not remove the saved files. Check site storage and try again.';
            } finally {remove.disabled=false;}
        };
        return null;
    }
    // Manual files still work when the browser blocks site storage or lacks locks.
    // Never collect a whole model in memory to emulate persistent storage.
    const canUseTab=mobile && globalThis.isSecureContext &&
        globalThis.Worker && globalThis.crypto?.subtle && typeof crypto.randomUUID==='function';
    let tabOnly=false;
    function offerTab() {
        tabOnly=true;
        $('candle-destination').textContent='This browser cannot save the pair. Choose both local files below to verify them for this tab. Nothing will be saved.';
        save.textContent='Verify and use in this tab';
        provider=null;
    }
    if (mobile) {
        panel.hidden=false;
        $('candle-destination').textContent='Keep Qwen2.5 0.5B Instruct in this site’s private browser storage. Safari can evict it. Keep your originals.';
        if (!depot && canUseTab) {
            offerTab();
        } else if (!depot) {
            save.disabled=true;
            note.textContent='This browser lacks the private storage or verification features needed to save these files.';
            return null;
        }
    } else {
        try {if(!depot && !globalThis.indexedDB) return null;} catch { return null; }
        if (!globalThis.isSecureContext || !globalThis.TransformStream ||
            !globalThis.Worker || navigator.userAgentData?.mobile ||
            /Android|iPhone|iPad|iPod/.test(navigator.userAgent) ||
            (navigator.platform==='MacIntel' && navigator.maxTouchPoints>1)) return null;
    }

    let active,stored=false,download;
    panel.hidden=false;
    progress.max=total;
    function render() {
        open.hidden=remove.hidden=!stored;
        save.disabled=open.disabled=remove.disabled=!!active;
        if (download) download.disabled=!!active;
        cancelButton.hidden=!active || active.action==='remove';
        progress.hidden=!active;
    }
    function cancel(){if (active && !active.done) active.controller.abort();}
    cancelButton.onclick=cancel;
    window.addEventListener('pagehide',cancel);
    if (mobile) document.addEventListener('visibilitychange',()=>{if(document.hidden) cancel();});
    if (depot) {
        window.addEventListener('storage',e=>{
            if (tabOnly || (e.key!==folder && e.key!==null)) return;
            cancel();
            bridge.forgetLocal();
            stored=!!depot.current();
            render();
            note.textContent='Saved files changed in another tab. Select the model again.';
        });
    }
    $('gi-model').addEventListener('change',cancel);
    for (const id of ['candle-weights','candle-tokens','candle-clear'])
        $(id).addEventListener(id==='candle-clear'?'click':'change',()=>{
            cancel();
            note.textContent=stored?'A saved copy is available in this browser.':'';
        });
    async function capacity(signal) {
        if (tabOnly) return;
        let space;
        try {
            const estimate=()=>navigator.storage?.estimate?.();
            space=signal?await interruptible(signal,estimate):await estimate();
        } catch { /* Quota estimate unavailable. */ }
        signal?.throwIfAborted();
        const free=space?.quota-space?.usage;
        $('candle-space').textContent=mb(total)+' for both files. '+
            (Number.isFinite(free)?mb(Math.max(0,free))+' estimated site quota remaining.':'Site quota unavailable.');
        return free;
    }
    // Give up waiting for quota or the provider on Cancel. Never race a file
    // write or commit against cancellation while releasing the storage lock.
    async function interruptible(signal,start) {
        signal.throwIfAborted();
        let abort;
        const stopped=new Promise((_,reject)=>{
            abort=()=>reject(signal.reason);
            signal.addEventListener('abort',abort,{once:true});
        });
        try {return await Promise.race([start(),stopped]);}
        finally {signal.removeEventListener('abort',abort);}
    }
    const receive=signal=>interruptible(signal,()=>provider.open(identity.model,signal));
    async function run(action) {
        if (active || (mobile && document.hidden)) return;
        if (busy()){note.textContent='Finish the current recording or encode before setting up a model.';return;}
        const job=active={action,controller:new AbortController()};
        const signal=job.controller.signal;
        const check=()=>{signal.throwIfAborted();if(busy()) fail('busy');};
        progress.removeAttribute('value');
        render();
        try {
            if (tabOnly) {
                const weights=$('candle-weights').files[0],tokens=$('candle-tokens').files[0];
                const pair={...identity,weights,tokens};
                if (action!=='save' || !whole(pair)) fail('choose');
                note.textContent='Verifying both local files…';
                const receipt=await bridge.selectLocal(pair,signal,null,()=>{
                    check();
                    if (document.hidden || weights!==$('candle-weights').files[0] ||
                        tokens!==$('candle-tokens').files[0]) fail('inuse');
                    job.done=true;
                });
                if (receipt.state!=='ready' || !bridge.hasPair()) fail(receipt.state);
                note.textContent='Verified for this tab only. Choose both files again after closing it.';
                select();
                return;
            }
            if (depot) {
                if (action==='remove') note.textContent='Removing saved files…';
                await depot.run(action,signal,async(handles,commit)=>{
                    check();
                    if (action!=='get') {
                        const weights=$('candle-weights').files[0],tokens=$('candle-tokens').files[0];
                        if (action==='save' && !whole({...identity,weights,tokens})) fail('choose');
                        const free=await capacity(signal);
                        if (!Number.isFinite(free)) fail('unknown');
                        if (free<total) fail('quota');
                        check();
                        progress.value=0;
                        note.textContent=action==='save'?'Saving selected files…':'Receiving both files…';
                        const source=action==='save'?{...identity,weights:weights.stream(),tokens:tokens.stream()}:
                            await receive(signal);
                        await streamFiles(source,handles,signal,progress);
                    }
                    check();
                    progress.removeAttribute('value');
                    note.textContent='Checking both saved files…';
                    const pair={...identity,weights:await handles.weights.getFile(),tokens:await handles.tokens.getFile()};
                    if (!whole(pair)) fail('missing');
                    check();
                    const receipt=await bridge.selectLocal(pair,signal,null,()=>{
                        check();
                        commit();
                        job.done=true;
                    });
                    if (receipt.state!=='ready') fail(receipt.state);
                });
                stored=action!=='remove';
                if (!stored) bridge.forgetLocal();
                if (stored) {
                    if (!bridge.hasPair()) return;
                    note.textContent=!mobile?'Verified and selected the saved files. Ask checks them again before loading Candle.':
                        action==='get'?'Reopened and verified both files. Send a question to try Candle.':
                        'Saved and verified both files. Send a question to try Candle.';
                    select();
                    return;
                }
                note.textContent='Saved model removed. Original files are unchanged.';
                return;
            }
            if (action==='remove') {
                note.textContent='Removing the saved copy…';
                await local('remove',signal);
                stored=false;
                bridge.forgetLocal();
                note.textContent='Saved model removed. Original files are unchanged.';
                return;
            }
            let pair;
            if (action==='get') {
                note.textContent='Opening the saved model…';
                pair=await local('get',signal);
                if (!pair) stored=false;
                if (!whole(pair)) fail('missing');
            } else {
                const weights=$('candle-weights').files[0],tokens=$('candle-tokens').files[0];
                if (action==='save' && !whole({...identity,weights,tokens})) fail('choose');
                note.textContent='Checking space…';
                if (await capacity(signal)<total) fail('quota');
                check();
                progress.value=0;
                note.textContent=action==='save'?'Reading selected files…':'Receiving both model files…';
                const source=action==='save'?{...identity,weights:weights.stream(),tokens:tokens.stream()}:
                    await receive(signal);
                pair=await collect(source,signal,progress);
            }
            check();
            progress.removeAttribute('value');
            note.textContent='Verifying both local files…';
            const receipt=await bridge.selectLocal(pair,signal,action==='get'?null:async writeSignal=>{
                check();
                note.textContent='Saving both files in this browser…';
                await local('put',writeSignal,pair);
            });
            check();
            if (receipt.state!=='ready') fail(receipt.state);
            job.done=true;
            stored=true;
            note.textContent='Verified and selected the saved files. Ask checks them again before loading Candle.';
            select();
        } catch (e) {
            // Some private sessions expose the filesystem API but cannot
            // open its root. Keep an existing saved pair available for retry.
            if (e?.state==='directory' && !signal.aborted && !stored && canUseTab) {
                offerTab();
                if (download) download.hidden=true;
            }
            const reasons={
                directory:'Could not open site storage. '+(tabOnly?
                    'Choose both local files for this tab or reload to retry.':
                    'Retry in a regular window with site storage enabled.'),
                inuse:'The saved model is changing in another tab. Try again.',
                unknown:'Site storage space could not be checked. No model was saved.',
                source:'The download is unavailable. Retry or import the two files manually.',
                choose:'Choose the matching weights and tokenizer first.',
                quota:mobile?'Not enough site storage for both files. Keep your originals.':
                    'Not enough site storage for both files. Keep using your local files.',
                untrusted:'Model verification failed. Check the exact pair and retry.',
                missing:'The saved pair is missing or incomplete. Choose both files again.',
                busy:'Recording or encoding has priority.',
                incompatible:'The browser could not prepare the local model.'
            };
            const state=depot && e?.name==='QuotaExceededError'?'quota':
                depot && e?.name==='NotFoundError'?'missing':e?.state;
            note.textContent=signal.aborted?'Stopped. No new model was selected.':
                reasons[state] || 'Could not use this pair. Retry or use the original files.';
            cancel();
        } finally {
            active=null;
            render();
            void capacity();
        }
    }
    function select(){
        const mode=$('gi-model');
        mode.value='candle';
        mode.dispatchEvent(new Event('change'));
    }
    save.onclick=event=>{if (!tabOnly || event?.isTrusted) return run('save');};
    open.onclick=()=>run('get');
    remove.onclick=()=>run('remove');
    // Display the provider and consent details before any transfer.
    if (provider && pinned(provider) && provider.providerName && provider.license) {
        const label=document.createElement('p');
        label.textContent='Qwen2.5 0.5B Instruct · '+provider.providerName+' · '+provider.license;
        if (provider.disclosure) label.textContent+='. '+provider.disclosure;
        download=document.createElement('button');
        download.type='button';
        download.className='console-key';
        download.id='candle-download';
        download.textContent='Download & use · '+mb(total);
        download.onclick=event=>{if(event.isTrusted) void run('download');};
        panel.prepend(label,download);
    }
    void capacity();
    if (depot || tabOnly) {
        stored=!!depot && !!depot.current();
        render();
        return {cancel};
    }
    local('count',new AbortController().signal).then(n=>{
        if (!active) {stored=!!n;render();}
    }).catch(()=>{if(!active)note.textContent='Saved models unavailable. Use the local file pickers.';});
    return {cancel};
}
