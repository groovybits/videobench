// SPDX-License-Identifier: LGPL-2.1-or-later
// The matching worker alone reads the model files. No model download on
// startup, including when the browser has evicted the previous installation.
const cacheName='ensomnia-gsi-tinybert-v1';

// A request for the whole report has no single most relevant finding.
// Read the current numeric measurements locally, bypassing the ranker.
// Keep topic-specific questions and the default review on the usual path.
export function measuredSummary(question,{result,quality:q,mux={}}) {
    const request=question.toLowerCase().replace(/[^a-z]+/g,' ').replace(/\bplease\b/g,'').trim().replace(/ +/g,' ')
        .replace(/^(?:(?:can|could|would) you )?(?:(?:give|show) me )?(?:a |an )?(?:brief |quick |short |overall )?/,'')
        .replace(/ (?:of )?(?:the |my |this |these )?(?:results|report|findings|comparison|video|it|this)$/,'');
    if (!['summary','overview','summarize','summarise','sum up'].includes(request)) return null;
    const lines=[];
    let next='';
    const [a,b]=result?.sequences || [];
    if (a?.length && b?.length && !result.reason) {
        const n=result.pairs.length;
        const decoded=result.metadata?.[0]?.fileDecode && (result.identical || result.metadata[1]?.fileDecode);
        lines.push((decoded?'File-decoded preview':'Preview')+' · '+n+' pairs from '+a.length+' samples on A and '+b.length+' on B.');
        const missed=[];
        result.metadata?.forEach((m,i)=>{
            if (m?.callbackMisses && !m.clockCorrections && !(i && result.identical))
                missed.push(m.callbackMisses+' on '+(result.identical?'both decks':i?'B':'A'));
        });
        if (missed.length) lines.push('Browser callbacks missed '+missed.join(' and ')+'. That can create gaps even in intact files.');
        else if (result.gaps.length) lines.push('An unpaired sample can still be present in both files.');
        if (!n) next='Check that both decks cover the same scene.';
        else if (result.gaps.length) next='Use Inspect gap pictures to compare neighbors.';
        else next='Compare fine detail with Wipe.';
    }
    if (q) {
        const coverage=total=>q.count+'/'+total+' ('+(100*q.count/total).toFixed(1)+'%)';
        const same=q.referenceCount===q.candidateCount;
        const scored=same?coverage(q.referenceCount)+' per deck':
            coverage(q.referenceCount)+' on A and '+coverage(q.candidateCount)+' on B';
        lines.push('Full-file VMAF scored '+scored+'.');
        if (same && q.count<q.referenceCount) lines.push((q.referenceCount-q.count)+' unscored per deck.');
        lines.push('Scored means'+(q.scaled?' at '+q.target.join('×'):'')+' · NEG '+q.means.neg.toFixed(2)+
            ' · v1 '+q.means.v1.toFixed(2)+' · Legacy '+q.means.legacy.toFixed(2)+'.');
        if (q.hlg) lines.push('HLG signals only. No HDR viewing prediction.');
        if ((!result || (result.pairs.length && !result.gaps.length)) && !q.hlg) next='Open Worst pair to check picture detail.';
    }
    if (result) {
        const measured=['A','B'].filter((_,i)=>result.audioTracks?.[i]);
        lines.push(measured.length?'Audio measured on '+measured.join(' and ')+'.':'No audio readings.');
    }
    for (const side of ['a','b']) {
        const d=mux[side];
        if (!d?.packets) continue;
        const errors=d.errors.reduce((n,x)=>n+x,0);
        lines.push('TS '+side.toUpperCase()+' · '+d.packets+' packets · '+errors+' mux errors'+(d.tail?' · '+d.tail+' trailing bytes':'')+'.');
        if (errors || d.tail) next='Open MPEG-TS to inspect the flagged section.';
        else if (!next) next='Check PCR spacing in MPEG-TS.';
    }
    if (next) lines.push(next);
    return lines.join(' ') || null;
}

export function mountBrowserModel($,noteKey) {
    const mode=$('gi-model'), option=mode.querySelector('[value="tinybert"]');
    const install=$('gsi-install'), quick=$('gsi-quick'), remove=$('gsi-remove');
    const question=$('gsi-question'), ask=$('gsi-focus');
    const message=$('gsi-download'), report=$('gsi-quick-status'), meter=$('gsi-progress');
    let worker=null, pending=null, state='idle', backend='', stored=false, generation=0;
    function info(text) {
        message.textContent=text;
        $('gsi-about').textContent=state==='ready'?
            'Type “Summary” for the measured results. TinyBERT ranks notes for specific questions. It cannot diagnose a cause or change a score.':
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
    question.placeholder='Try “Summary” or “Why is the sound late?”';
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
        summary:data=>measuredSummary(question.value,data),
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
