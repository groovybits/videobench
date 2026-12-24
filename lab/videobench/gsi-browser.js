// SPDX-License-Identifier: LGPL-2.1-or-later
// The matching worker alone reads the model files. No model download on
// startup, including when the browser has evicted the previous installation.
const cacheName='ensomnia-gsi-tinybert-v1';
export function mountBrowserModel($,noteKey) {
    const mode=$('gi-model'), option=mode.querySelector('[value="tinybert"]');
    const install=$('gsi-install'), quick=$('gsi-quick'), remove=$('gsi-remove');
    const question=$('gsi-question'), ask=$('gsi-focus');
    const message=$('gsi-download'), report=$('gsi-quick-status'), meter=$('gsi-progress');
    let worker=null, pending=null, state='idle', backend='', stored=false, generation=0;
    function info(text) {
        message.textContent=text;
        $('gsi-about').textContent=state==='ready'?
            'TinyBERT ranks existing notes by relevance. It cannot diagnose the cause or change a score.':
            'Review measured notes or install TinyBERT to find the closest match to an English question. Scores stay unchanged.';
        report.textContent=state==='ready'?'':text;
        report.hidden=!report.textContent;
    }
    function render(text) {
        const ready=state==='ready', loading=state==='loading';
        option.disabled=option.hidden=!ready;
        option.textContent='TinyBERT · '+(backend||'local');
        ask.hidden=!ready || mode.value!=='tinybert';
        quick.hidden=ready;
        install.hidden=ready && !ask.hidden;
        install.textContent=quick.textContent=loading?'Cancel':ready?'Use TinyBERT':
            state==='failed'?'Retry model install':'Install model · 6 MB';
        remove.hidden=!ready && !stored;
        remove.disabled=loading;
        meter.hidden=!loading;
        info(text);
    }
    function select() {
        mode.value='tinybert';
        mode.dispatchEvent(new Event('change'));
    }
    function close() {
        ++generation;
        worker?.terminate();
        worker=null;
        pending?.(null);
    }
    const openWorker=()=>new Worker(new URL('./engine/gsi-worker.js?v=gsi030',import.meta.url),{type:'module',credentials:'omit'});
    function request(data,ms,signal) {
        return new Promise(resolve=>{
            const finish=value=>{
                if (finish!==pending) return;
                clearTimeout(timer);
                pending=null;
                resolve(value);
            };
            const timer=setTimeout(()=>finish(null),ms);
            pending=finish;
            worker.onerror=event=>{event.preventDefault();finish(null);};
            worker.onmessage=({data:msg})=>{
                if (pending!==finish) return;
                if (signal?.aborted) {
                    if (!msg.phase) finish(null);
                    return;
                }
                if (msg.phase) {
                    if (state==='loading') {
                        meter.removeAttribute('value');
                        info(msg.phase);
                    } else if (mode.value==='tinybert') $('gi-status').textContent=msg.phase;
                } else if (typeof msg.percent==='number') {
                    meter.value=msg.percent;
                    info('Downloading TinyBERT · '+msg.percent+'%');
                } else finish(msg);
            };
            try { worker.postMessage(data); } catch { finish(null); }
        });
    }
    function status() {
        return 'TinyBERT · '+backend+(stored?' · Saved in this browser.':' · This tab only. Browser storage unavailable.')+
            (mode.value==='tinybert'?' Open Report → GSI 🇺🇸 → Explain results.':'');
    }
    async function load(action) {
        close();
        const id=generation;
        const initial=mode.value;
        state='loading';
        meter.removeAttribute('value');
        render(action==='restore'?'Opening the saved model…':'Starting the download…');
        let reply;
        try {
            worker=openWorker();
            reply=await request({action},action==='restore'?30000:120000);
        } catch { /* A blocked worker leaves the regular report available. */ }
        if (id!==generation) return;
        if (!reply?.ready) {
            close();
            state='failed';
            render(reply?.error==='verification'?'Model file did not pass verification. Retry the download.':
                action==='restore'?'Could not open the saved model. Reinstall or use measured notes.':
                'Could not install the model. Check the connection and retry. Measured notes still work.');
            return;
        }
        backend=reply.backend;
        stored=reply.stored;
        state='ready';
        render(status());
        if (mode.value===initial && (action==='install' || initial==='standard')) select();
    }
    function click(e) {
        if (!e.isTrusted) return;
        if (state==='ready') return select();
        if (state==='loading') {
            close();
            state='idle';
            render('Canceled. Measured notes are available.');
            return;
        }
        load('install');
    }
    install.onclick=quick.onclick=click;
    remove.onclick=async e=>{
        if (!e.isTrusted || remove.disabled) return;
        close();
        if (mode.value==='tinybert') {
            mode.value='standard';
            mode.dispatchEvent(new Event('change'));
        }
        state='idle';
        render('Removing the model…');
        install.disabled=quick.disabled=remove.disabled=true;
        try {
            if (stored) await new Promise((resolve,reject)=>{
                const request=indexedDB.deleteDatabase(cacheName);
                request.onsuccess=resolve;
                request.onerror=()=>reject(request.error);
                request.onblocked=()=>reject(Error('busy'));
            });
            stored=false;
            render('Model removed from this browser. Your recordings and reports are unchanged.');
        } catch {
            render('Could not remove the saved model. Retry or clear this site’s model cache.');
        } finally {install.disabled=quick.disabled=remove.disabled=false;}
    };
    mode.addEventListener('change',()=>{
        if (state==='ready') render(status());
    });
    question.onkeydown=e=>{
        if (e.key==='Enter' && !e.isComposing) { e.preventDefault(); $('gi-read').click(); }
    };
    if (!globalThis.isSecureContext || !globalThis.WebAssembly || !globalThis.Worker || !globalThis.crypto?.subtle) {
        install.hidden=quick.hidden=true;
        info('The local model needs a secure connection, WebAssembly and browser workers.');
    } else {
        // A cache lookup never fetches files. An empty or evicted cache
        // returns to the install button without using the visitor’s data.
        (async()=>{
            try {
                if ((await indexedDB.databases()).some(db=>db.name===cacheName) && !generation) {
                    stored=true;
                    load('restore');
                }
            } catch { /* Session-only installation is still possible. */ }
        })();
    }
    let draining=null;
    return {
        async rank(items,signal) {
            // A session-only model has no cached copy. Let an abandoned
            // request drain before reusing that worker, without redownloading.
            if (draining) await draining;
            if (signal?.aborted || state!=='ready' || pending) return null;
            const keys=items.map(noteKey);
            if (keys.includes(null)) return null;
            const id=generation;
            const cancel=()=>{
                // A cached worker can be interrupted even in synchronous
                // Wasm. Restore its verified weights on the next review.
                if (stored && id===generation) close();
            };
            signal?.addEventListener('abort',cancel,{once:true});
            let reply;
            try {
                if (!worker && stored) {
                    worker=openWorker();
                    const loaded=await request({action:'restore'},30000,signal);
                    if (!loaded?.ready) throw Error('restore');
                }
                if (id!==generation || signal?.aborted)return null;
                draining=request({action:'rank',keys,question:question.value.trim()},18000,signal);
                reply=await draining;
            } catch { /* Fall back to the measured report. */ }
            finally {
                signal?.removeEventListener('abort',cancel);
                draining=null;
            }
            if (id!==generation || signal?.aborted)return null;
            if (!Number.isInteger(reply?.index) || reply.index<0 || reply.index>=keys.length) {
                close();
                state='failed';
                if (mode.value==='tinybert') mode.value='standard';
                render('The model stopped. You can retry the install. Measured notes are ready.');
                return null;
            }
            backend=reply.backend;
            render(status());
            return {index:reply.index,backend};
        }
    };
}
