// SPDX-License-Identifier: LGPL-2.1-or-later
// The matching worker alone reads the model files. No model download on
// startup, including when the browser has evicted the previous installation.
const cacheName='ensomnia-gsi-tinybert-v1';

// Aggregate counts only. Do not include service names, addresses or any
// information identifying a recording in a model request.
function transportCounts(d) {
    const parts=[];
    for (const [n,label] of [[d.programs,'program'],[d.pids,'PID']]) {
        if (Number.isSafeInteger(n) && n>=0) parts.push(n+' '+label+(n===1?'':'s'));
    }
    return parts.length?', '+parts.join(', '):'';
}

const muxErrors=n=>n+(n===1?' mux error':' mux errors');
const trailingBytes=n=>n+(n===1?' trailing byte':' trailing bytes');
const packetTail=d=>Number.isSafeInteger(d?.tail) && d.tail>0 && d.tail<188?d.tail:0;

// Keep the first peak on ties, as packetFinding does when the reader
// opens the graph. Sections count packets in file order, never seconds.
export function packetScan(d) {
    if (!Number.isSafeInteger(d?.packets) || d.packets<=0) return null;
    const bins=d.errors;
    const tail=packetTail(d),unknown={errors:null,check:'',tail};
    if (!Array.isArray(bins) || !bins.length) return unknown;
    let errors=0,peak=0,section=0;
    for (const [i,n] of bins.entries()) {
        if (!Number.isSafeInteger(n) || n<0 || !Number.isSafeInteger(errors+n)) return unknown;
        errors+=n;
        if (n>peak) {peak=n;section=i+1;}
    }
    const check=peak?' Check packet section '+section+' of '+bins.length+
        (errors===1?'.':' ('+peak+' of '+muxErrors(errors)+').'):'';
    return {errors,check,tail};
}

// The meter stores the measured interval, not the exact peak sample time.
function audioPeak(track) {
    const silent=track?.peakDb===-Infinity && track.rmsDb===-Infinity &&
        Number.isSafeInteger(track.frames) && track.frames>0;
    if (!silent && !Number.isFinite(track?.peakDb)) return null;
    const {start,duration}=track;
    let interval='';
    if (Number.isFinite(start) && start>=0 && Number.isFinite(duration) && duration>0) {
        const from=Math.round(start*1e6),to=Math.round((start+duration)*1e6);
        if (Number.isSafeInteger(to) && to>from) interval=' over '+from/1e6+'–'+to/1e6+' s';
    }
    return {samplePeakDb:silent?null:Number(track.peakDb.toFixed(2)),interval};
}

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
        for (const [i,deck] of ['A','B'].entries()) {
            const track=result.audioTracks?.[i];
            if (!track) continue;
            const peak=audioPeak(track);
            if (!peak) lines.push('Sample peak '+deck+' unavailable.');
            else if (peak.samplePeakDb===null) lines.push('Audio '+deck+' · Digital silence'+peak.interval+'.');
            else lines.push('Sample peak '+deck+' '+peak.samplePeakDb+' dBFS'+peak.interval+'.');
        }
    }
    let inspectPids=false;
    for (const side of ['a','b']) {
        const d=mux[side],scan=packetScan(d);
        if (!scan) continue;
        const {errors,check,tail}=scan;
        lines.push('TS '+side.toUpperCase()+' · '+d.packets+' packets'+
            (errors===null?'':' · '+muxErrors(errors))+transportCounts(d)+
            (tail?' · '+trailingBytes(tail):'')+'.'+check);
        if (errors) inspectPids=true;
        else if (tail) next='Open MPEG-TS to check where the recording ended.';
        else if (!next && errors===0) next='Check PCR spacing in MPEG-TS.';
    }
    if (inspectPids) next='Inspect the affected PIDs in MPEG-TS. These counts alone cannot establish network loss.';
    if (next) lines.push(next);
    return lines.join(' ') || null;
}

export function mountBrowserModel($,noteKey) {
    const mode=$('gi-model'), option=mode.querySelector('[value="tinybert"]');
    const install=$('gsi-install'), remove=$('gsi-remove');
    const question=$('gsi-question');
    const message=$('gsi-download'), meter=$('gsi-progress');
    let worker=null, pending=null, state='idle', backend='', stored=false, generation=0;
    function info(text) {
        message.textContent=text;
    }
    function render(text) {
        const ready=state==='ready', loading=state==='loading';
        option.disabled=option.hidden=!ready;
        option.textContent='Search notes · TinyBERT';
        if (!ready) option.remove();
        else if (!option.isConnected) mode.add(option);
        install.hidden=ready && mode.value==='tinybert';
        install.textContent=loading?'Cancel':ready?'Search notes with TinyBERT':
            state==='failed'?'Retry note search install':'Install note search · 6 MB';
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
            (mode.value==='tinybert'?' Open LLM AI 🧠.':'');
    }
    async function load(action) {
        close();
        const id=generation;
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
        // Installing a search index must never change a writer or clear a draft.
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
    option.remove();
    install.onclick=click;
    remove.onclick=async e=>{
        if (!e.isTrusted || remove.disabled) return;
        close();
        if (mode.value==='tinybert') {
            mode.value='standard';
            mode.dispatchEvent(new Event('change'));
        }
        state='idle';
        render('Removing the model…');
        install.disabled=remove.disabled=true;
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
        } finally {install.disabled=remove.disabled=false;}
    };
    mode.addEventListener('change',()=>{
        if (state==='ready') render(status());
    });
    if (!globalThis.isSecureContext || !globalThis.WebAssembly || !globalThis.Worker || !globalThis.crypto?.subtle) {
        install.hidden=true;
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

// Keep rate comparisons on the originals. Duration may differ by one
// estimated final frame. A TS playback copy is not a measure of its source.
function fileRates(r) {
    if (!r?.pairs?.length || r.reason || r.proxy) return null;
    const decks=[r.metadata?.[0],r.metadata?.[1]];
    const whole=decks.every((m,i)=>m && !m.remote && !m.ts && !r.partial?.[i] && !r.truncated?.[i] &&
        Number.isSafeInteger(m.bytes) && m.bytes>0 && Number.isFinite(m.duration) && m.duration>0 &&
        (m.analysisDuration===undefined || (Number.isFinite(m.analysisDuration) &&
            Math.abs(m.duration-m.analysisDuration)<=0.001)));
    if (!whole || Math.abs(decks[0].duration-decks[1].duration)>0.01*decks[0].duration) return null;
    const rates=decks.map(m=>0.008*m.bytes/m.duration);
    return rates.every(v=>Number.isFinite(v) && v>0)?rates:null;
}

// The report lead is computed from numeric readings only. A file's duration
// and size include all tracks. Preview samples are a separate population.
export function reportOverview({result:r,quality:q,mux,timing}={}, {packetLinks=true,packetBreakdown=false}={}) {
    const count=n=>Number.isSafeInteger(n) && n>=0;
    const lines=[];
    const [a,b]=[0,1].map(i=>Array.isArray(r?.sequences?.[i]) ? r.sequences[i].length : 0);
    const n=Array.isArray(r?.pairs) ? r.pairs.length : null;
    const preview=!!(a && b && !r.reason && count(n) && n<=Math.min(a,b));
    let gaps=false;
    if (preview) {
        const decks=[r.metadata?.[0],r.metadata?.[1]];
        const rates=fileRates(r);
        if (rates) {
            const [left,right]=rates;
            const delta=100*(right/left-1);
            if (Number.isFinite(delta) && Math.abs(delta)<1e7) {
                const change=Math.abs(delta)<0.05?'about the same as':
                    (delta<=-99.95?'over 99.9':Math.abs(delta).toFixed(1))+'% '+(delta<0?'lower than':'higher than');
                lines.push('B’s average file bitrate is '+change+' A’s, including audio and container overhead.');
            }
        }
        const percent=total=>(100*n/total).toFixed(1)+'%';
        const coverage=a===b?percent(a)+' on both decks':percent(a)+' of A and '+percent(b)+' of B';
        lines.push('Preview matched '+n+(n===1?' pair':' pairs')+' ('+coverage+').');
        const missed=[];
        decks.forEach((m,i)=>{
            if (m && !m.clockCorrections && !(i && r.identical) && count(m.callbackMisses) && m.callbackMisses)
                missed.push(m.callbackMisses+(r.identical?' on both decks':i?' on B':' on A'));
        });
        gaps=n<a || n<b;
        if (missed.length) lines.push('Browser callbacks missed '+missed.join(' and ')+'.');
    }
    if (r?.reason && (a || b)) lines.push('Inspected '+a+' samples on A and '+b+' on B without a paired comparison.');
    if (count(q?.count) && q.count>0 && count(q.referenceCount) && count(q.candidateCount) &&
        q.count<=Math.min(q.referenceCount,q.candidateCount) && Number.isFinite(q.means?.neg) &&
        Math.abs(q.means.neg)<=100) {
        const left=q.referenceCount-q.count,right=q.candidateCount-q.count;
        gaps ||= left>0 || right>0;
        const rest=left===right?left+' unscored per deck':left+' unscored on A and '+right+' on B';
        lines.push('Full-file VMAF NEG averaged '+q.means.neg.toFixed(2)+' on '+q.count+
            (q.count===1?' pair':' pairs')+(q.hlg?' (HLG signal only)':'')+', with '+rest+'.');
    } else if (preview) lines.push('No VMAF score is available for this comparison.');
    if (timing) lines.push('Relative A/V drift estimate. '+timing);
    if (gaps) lines.push('Unpaired pictures alone do not prove frame loss.');
    for (const side of ['a','b']) {
        const stream=mux?.[side],scan=packetScan(stream);
        if (!scan) continue;
        const {tail}=scan;
        // A manually selected mobile report should distinguish the two counters.
        const details=[];
        if (packetBreakdown && !stream.pending) {
            for (const [value,kind] of [[stream.cc,'continuity error'],[stream.tei,'transport error indicator']]) {
                if (count(value) && value<=stream.packets) details.push(value+' '+kind+(value===1?'':'s'));
            }
        }
        lines.push('MPEG-TS '+side.toUpperCase()+' · '+stream.packets+' packets'+
            (scan.errors===null?'':', '+muxErrors(scan.errors))+
            (details.length?', '+details.join(', '):'')+transportCounts(stream)+
            (tail?', '+trailingBytes(tail):'')+'.'+(packetLinks?scan.check:''));
    }
    return lines.join(' ');
}


// This is also the fallback on a phone without a generative model. Keep the
// file-rate calculation independent of alignment and quality measurements.
export function reportFacts(data,options) {
    const facts=[reportOverview(data,options),measuredSummary('summary',{...data,mux:{}})];
    const r=data.result;
    if (r && !r.reason && r.gaps?.length) facts.push(r.gaps.length+' unpaired preview ranges.');
    const rates=fileRates(r);
    if (rates) {
        const [a,b]=rates.map(Math.round);
        facts.push('Whole-file rates in kb/s including all tracks and overhead. A '+a+', B '+b+'.');
    }
    return facts.filter(Boolean).join('\n').slice(0,3200);
}

// Navigation is assembled from the same readings as reportFacts, never
// from model output. They let the reader check the interpretation.
export function reportSources({result:r,quality:q,mux,timing}={}) {
    const sources=[];
    const add=(label,tab,anchor)=>sources.push({label,tab,anchor});
    const [a,b]=r?.sequences || [];
    const n=r?.pairs?.length;
    if (a?.length || b?.length) {
        if (r.reason) add('Sample counts','streams','streams-panel');
        else if (Number.isSafeInteger(n) && n>=0 && n<=Math.min(a?.length,b?.length)) {
            add('Preview · '+n+(n===1?' pair':' pairs'),'report','report-name');
            if (n && r.gaps?.length) add(r.gaps.length+(r.gaps.length===1?' gap range':' gap ranges'),'report','gap-label');
            if (fileRates(r)) add('File bitrates','streams','streams-panel');
        }
    }
    if (Number.isSafeInteger(q?.count) && q.count>0 && q.count<=q.referenceCount &&
        q.count<=q.candidateCount && Number.isFinite(q.means?.neg) && Math.abs(q.means.neg)<=100)
        add('VMAF · '+q.count+(q.count===1?' pair':' pairs'),'vmaf','vmaf-overview');
    const sound=['A','B'].filter((_,i)=>r?.audioTracks?.[i]);
    if (sound.length) add('Audio · '+sound.join(' + '),'audio','audio-panel');
    if (timing) add('A/V drift','sync','inspect-drift');
    for (const side of ['a','b']) {
        const d=mux?.[side];
        if (!Number.isSafeInteger(d?.packets) || d.packets<=0) continue;
        const lead='TS '+side.toUpperCase()+' · ',tail=packetTail(d);
        sources.push({label:lead+d.packets+(d.packets===1?' packet':' packets'),tab:'ts',side,kind:'mux'});
        if (tail)
            sources.push({label:lead+trailingBytes(tail),tab:'ts',side,kind:'tail'});
    }
    return sources;
}

function packetTape(question,mux,focus) {
    const guidance=text=>({text,field:null});
    if (/\b(?:pids?|programs?|services?|streams?|sections?|intervals?)\s*(?:#|0x)?\s*\d|\b(?:per|which)\s+(?:pid|program|service)\b/i.test(question))
        return guidance('These counts cover the whole tape. Inspect the selected program or PID in MPEG-TS.');
    const selected=/^transport\.([ab])$/.exec(focus)?.[1];
    if (focus && !selected) return guidance('Choose MPEG-TS A or B in Focus to inspect tape-wide errors.');
    const sides=['a','b'];
    const named=new Set();
    for (const [,side] of question.matchAll(/\b(?:deck|tape|ts)\s*[-:]?\s*([a-z0-9])\b/gi)) {
        if (!sides.includes(side.toLowerCase())) return guidance('Specify Tape A or Tape B.');
        named.add(side.toLowerCase());
    }
    for (const [,side] of question.matchAll(/\b(?:in|for|on|does)\s+([ab])\b/gi)) named.add(side.toLowerCase());
    for (const side of question.match(/\b[AB]\b/g) || []) named.add(side.toLowerCase());
    if (named.size>1 || /\b(?:both|[ab]\s*(?:\/|and|vs\.?|or|&)\s*[ab])\b/i.test(question))
        return guidance('Choose one tape to check its packet errors.');
    const [requested]=named;
    if (selected && requested && selected!==requested) return guidance('Choose the requested deck in Focus.');
    const scans=sides.filter(side=>mux?.[side]);
    const side=selected || requested || (scans.length===1?scans[0]:null);
    if (!side) return guidance(scans.length?'Specify Tape A or Tape B.':'Scan a tape in MPEG-TS first.');
    const d=mux?.[side], label='Tape '+side.toUpperCase();
    if (!Number.isSafeInteger(d?.packets) || d.packets<=0 || d.pending || d.failed)
        return guidance(label+' packet scan unavailable. Finish scanning this tape in MPEG-TS.');
    return {d,side,label};
}

// Answer from this deck's packet scan. Aggregate error bins cannot tell
// continuity gaps apart from transport error indicators.
export function transportErrorReading(question,mux,focus='',bothCounters=false) {
    const tei=bothCounters || /\b(?:teis?|transport[ -]errors?(?:[ -]indicators?)?)\b/i.test(question);
    const cc=bothCounters || /\b(?:continuity(?:[ -]counter)?|cc)[ -](?:errors?|gaps?|faults?|counts?|discontinuities)\b/i.test(question) ||
        (tei && /\b(?:continuity|cc)\b/i.test(question));
    if (!cc && !tei) return null;
    const scan=packetTape(question,mux,focus);
    if (!scan.d) return scan;
    const {d,side,label}=scan;
    const guidance=text=>({text,field:null});
    const measured=n=>Number.isSafeInteger(n) && n>=0 && n<=d.packets;
    const count=(n,kind)=>measured(n)
        ? n+' '+kind+(n===1?'':'s') : kind+' count unavailable';
    const parts=[];
    if (cc) parts.push(count(d.cc,'continuity error'));
    if (tei) parts.push(count(d.tei,'transport error indicator'));
    const text=label+' · '+parts.join(' · ')+' · '+d.packets+(d.packets===1?' packet scanned.':' packets scanned.');
    if ((cc && !measured(d.cc)) || (tei && !measured(d.tei))) return guidance(text);
    return {text,field:'transport.'+side};
}

export function transportErrorAnswer(question,mux,focus) {
    return transportErrorReading(question,mux,focus)?.text ?? null;
}

// These answers need no writer. Keep the same deck, focus and missing-count
// checks as a direct question about the two transport counters.
export function directReportAnswer(question,mux,focus='') {
    const q=question.trim().replace(/\s+/g,' ');
    if (/^(?:in video quality testing,? )?(?:what does VMAF stand for|what is VMAF short for|expand VMAF)(?:,? and what does it compare)?[?.!]*$/i.test(q))
        return {text:'VMAF stands for Video Multi-Method Assessment Fusion. It estimates perceived quality by comparing corresponding pictures in a reference and a processed video.',label:'Video terminology'};
    // A tail is the number of bytes present, never the number lost.
    if (/\bbytes?\b/i.test(q) && (/\b(?:partial|incomplete|truncated|final|last)\s+(?:(?:partial|incomplete|truncated)\s+)?(?:(?:mpeg[- ]?)?ts\s+)?packet\b/i.test(q) ||
        (/\b(?:ts|packets?)\b/i.test(q) && /\btail\b/i.test(q))) &&
        /\b(?:missing|short|needed|present|remain(?:ing)?|complete|finish)\b/i.test(q) &&
        !/\b(?:audio|video|pes|payload|header|padding|adaptation|ip|udp|rtp)\b/i.test(q)) {
        const answer=text=>({text,label:'MPEG-TS measurements'});
        // In “in a partial packet”, the lower-case article is not Deck A.
        const scan=packetTape(q.replace(/\ba (?=(?:partial|incomplete|truncated|final|last) )/g,'the '),mux,focus);
        if (!scan.d) return answer(scan.text);
        const {d,label}=scan, n=d.tail;
        // Only the packet meter checks alignment and the sync byte of a short tail.
        if (!Number.isSafeInteger(n) || n<0 || n>=188 || !Number.isSafeInteger(d.scanBytes) ||
            d.scanBytes!==d.packets*188+n || (d.packetBytes!==undefined && d.packetBytes!==188) || d.selectedCopy)
            return answer(label+' · Final packet length unavailable. Scan the original MPEG-TS recording.');
        const total=d.packets+(d.packets===1?' complete packet.':' complete packets.');
        if (!n) return answer(label+' · No partial final packet. '+total);
        const bytes=value=>value+(value===1?' byte':' bytes');
        return answer(label+' · '+bytes(n)+' present in the final 188-byte packet. '+
            bytes(188-n)+' needed to complete it. '+total+' This does not establish network loss.');
    }
    if (!/\b(?:packets?|datagrams?|network|packetloss)\b/i.test(q) ||
        !/\b(?:packetloss|loss(?:es)?|lost|lose|losing|missing|missed|drop(?:ped|s|ping)?)\b/i.test(q)) return null;
    const scan=transportErrorReading(q,mux,focus,true);
    return {text:scan.text+' Network loss cannot be determined from a packet scan. Continuity errors and TEI flags do not count missing packets.',
        label:'MPEG-TS measurements'};
}

export function measuredAnswer(question,data) {
    const overview=reportOverview(data);
    // A single question can ask about both picture coverage and sound.
    // The first matching topic must not hide the other measurement.
    const sound=/\b(?:audio|sync|drift|sound|late|timing)\b/i.test(question);
    if (sound && /\b(?:pairs?|matched|matches|unpaired|alignment)\b/i.test(question)) {
        const missing=overview.includes('Preview matched')?'':'Preview pair count is unavailable.';
        const timing=data.timing?'Timing is relative between decks. Absolute lip sync is unknown.':
            'Relative A/V timing is unavailable. Measure both soundtracks to check it.';
        return [overview,missing,timing].filter(Boolean).join(' ');
    }
    if (/\b(?:programs?|services?|pids?|packets?|mpts|spts|mux|transport|mpeg[- ]ts)\b/i.test(question) &&
        ['a','b'].some(side=>data.mux?.[side]?.packets)) {
        return measuredSummary('summary',{mux:data.mux});
    }
    const q=data.quality;
    if (!sound && !/\b(?:bit\s?rates?|file sizes?|compress\w*|savings?|less data|lighter on data)\b/i.test(question) &&
        /\b(?:VMAF|scored|unscored)\b/i.test(question) &&
        [q?.count,q?.referenceCount,q?.candidateCount].every(n=>Number.isSafeInteger(n) && n>0) &&
        q.count<=Math.min(q.referenceCount,q.candidateCount) && (!q.scaled || Array.isArray(q.target)) &&
        [q.means?.neg,q.means?.v1,q.means?.legacy].every(Number.isFinite))
        return measuredSummary('summary',{quality:q});
    if (/\b(?:compress(?:ion|ed)?|efficien\w*|bit\s?rates?|less data|lighter on data|file sizes?|size savings|smaller|savings?)\b/i.test(question)) {
        const rates=fileRates(data.result)?.map(Math.round);
        const lead=rates?'A averages '+rates[0]+' kb/s and B '+rates[1]+' kb/s. ':
            'To compare bitrate savings, use two complete local files of similar duration with matching pictures. ';
        const advice=data.quality?'Check the lowest-scoring pair for visible detail loss.':
            'Run VMAF on the two files to check how much picture detail the encode preserved.';
        const trial=rates?' Prediction · A higher video bitrate may preserve more detail. Encode A twice, changing only the video bitrate. Compare quality and file size.':'';
        return lead+overview+' '+advice+trial;
    }
    if (data.timing && sound)
        return 'Relative A/V drift estimate. '+data.timing+' This measures changes in timing between decks, not absolute lip sync.';
    return measuredSummary(question,data);
}

// Stable, local evidence keys. Never include source names, URLs, captions,
// clip metadata strings, image data or model-generated numbers in this list.
export function measurementRows({result:r,quality:q,mux={},timing,drift,scoring,live,captions={},audioEvents={}}={}) {
    const rows=[];
    function add(id,label,value,unit,scope,explanation,source,state='measured') {
        rows.push({id,label,value,unit,scope,explanation,source,state});
    }
    const count=n=>Number.isSafeInteger(n) && n>=0;
    const [a,b]=[0,1].map(i=>r?.sequences?.[i]?.length || 0);
    const n=r?.pairs?.length;
    const comparison=a && b && !r.reason && count(n) && n<=Math.min(a,b);
    const rates=fileRates(r);
    if (comparison && rates) {
        const delta=(rates[1]/rates[0]-1)*100, size=(r.metadata[1].bytes/r.metadata[0].bytes-1)*100;
        const change=d=>Math.abs(d)<0.05?'about the same':Math.abs(d).toFixed(1)+'% '+(d<0?'lower':'higher');
        if ([delta,size].every(d=>Number.isFinite(d) && Math.abs(d)<1e7))
            add('file.rate','Bitrate',rates.map(x=>Number(x.toFixed(2))),'kb/s','Whole files',
                'B’s file size is '+change(size)+' and its average bitrate is '+change(delta)+
                '. Both include audio and packaging. Check Streams to isolate the video track.',{tab:'streams',anchor:'streams-panel'},'derived');
    } else if (comparison) {
        add('file.rate','Bitrate',null,'kb/s','Whole files',
            'Compare two complete local originals of similar duration with matching pictures to measure savings. A preview or extracted program can change the total.',
            {tab:'streams',anchor:'streams-panel'},'unavailable');
    }
    if (comparison) {
        const missing=[a-n,b-n],loss=missing.some(Boolean);
        const skipped=r.metadata?.some(m=>m?.callbackMisses && !m.clockCorrections);
        add('alignment.preview','Unpaired',missing,'samples','Preview',
            !n?'No pairs were confirmed. Check the selected content and start times before comparing quality.':
            !loss?'Every preview sample found a partner. Pixel values can still differ.':
            skipped?'The browser missed presentation callbacks. Check the decoded files before calling this a dropped frame.':
            'Only paired samples can contribute to the preview comparison. Check the neighboring pictures for a cut or a cadence change.',
            loss && n && r.gaps?.length?{tab:'report',anchor:'gap-label'}:{tab:'report',anchor:'report-name'});
        rows.at(-1).coverage={pairs:n,a,b};
    }
    const valid=count(q?.count) && q.count && count(q.referenceCount) && count(q.candidateCount) &&
        q.count<=Math.min(q.referenceCount,q.candidateCount) && Number.isFinite(q.means?.neg) && Math.abs(q.means.neg)<=100;
    const target={tab:'vmaf',anchor:'vmaf-overview'};
    if (valid) {
        const coverage={pairs:q.count,a:q.referenceCount,b:q.candidateCount};
        const size=q.scaled && q.target?.length===2 && q.target.every(count)?' Scored at '+q.target.join(' × ')+'.':'';
        const missing=q.count<q.referenceCount || q.count<q.candidateCount;
        add('quality.neg','VMAF NEG',Number(q.means.neg.toFixed(2)),'','Scored pairs',
            (q.hlg?'HLG code values only. This cannot predict HDR viewing quality.':'Higher values indicate closer similarity in this model. Check the worst pair for visible changes.')+
            size+(missing?' Unpaired pictures are excluded.':''),target);
        rows.at(-1).coverage=coverage;
        const metrics=new Map(q.metrics || []);
        for (const [key,label,digits,unit,description] of [
            ['ssim','SSIM',5,'','Compares local structure. A higher value indicates closer structure.'],
            ['psnr_y','PSNR Y · dB',2,'dB','Measures luma error. Higher values mean less error.'],
            ['psnr_cb','PSNR Cb · dB',2,'dB','Measures error in the blue difference channel.'],
            ['psnr_cr','PSNR Cr · dB',2,'dB','Measures error in the red difference channel.'],
            ['cambi','CAMBI · added',3,'','Estimates banding added in the encode. Inspect smooth gradients. Lower values indicate less banding.'],
            ['cambi_a','CAMBI · source',3,'','Banding in A may already be present before encoding.'],
            ['cambi_b','CAMBI · encode',3,'','Compare banding in B with A to isolate what changed.']
        ]) {
            const val=metrics.get(label);
            if (typeof val!=='string' || !/^-?\d+(?:\.\d+)?$/.test(val) || !Number.isFinite(+val)) continue;
            add('quality.'+key,label.replace(' · dB',''),Number(Number(val).toFixed(digits)),unit,
                'Scored pairs',description+size,target);
            rows.at(-1).coverage=coverage;
        }
    } else if (comparison) {
        const state=live?'unavailable':scoring==='busy'?'measuring':scoring==='error'?'stopped':'not run';
        add('quality.neg','VMAF NEG',null,'','Full files',live?'Finish recording before measuring quality.':
            state==='measuring'?'Scoring is in progress. Keep this tab visible.':
            state==='stopped'?'Open VMAF for the reason and retry options. Both decks are unchanged.':
            'Run VMAF on the finished files before judging picture quality from a smaller file.',{tab:'vmaf'},state);
    }
    if (r?.audioTracks?.some(Boolean))
        add('audio.scanned','Audio',r.audioTracks.slice(0,2).map(Boolean),'','Scanned tracks',
            'Check the levels on each measured deck. Peak level alone cannot tell you how loud a program sounds.',{tab:'audio',anchor:'audio-panel'});
    if (timing) {
        // Use the same window as the graph. Never parse its prose into model evidence.
        const {driftMs,timeMs,usable,total}=drift || {};
        const validEstimate=Number.isFinite(driftMs) && Number.isFinite(timeMs) && timeMs>=0 &&
            count(usable) && usable>0 && count(total) && usable<=total;
        const value=validEstimate?Number(driftMs.toFixed(1)):null;
        const scope=validEstimate?'Estimated change at A '+(timeMs/1000).toFixed(3)+' s · '+usable+' of '+total+' windows usable':'Compared audio';
        const direction=value===null?'This estimates relative drift between the tapes.':
            value===0?'No change was measurable at this precision in the usable windows.':
            'B audio moved '+(value>0?'later':'earlier')+' relative to picture since the first usable window.';
        add('sync.relative','A/V sync',value,validEstimate?'ms':'',scope,
            direction+' This cannot establish absolute lip sync.',{tab:'sync',anchor:'inspect-drift'},'estimated');
    }
    for (const side of ['a','b']) {
        const d=mux[side],scan=packetScan(d);
        if (scan?.errors==null) continue;
        // Trailing bytes fall outside the complete packets. Prefer an actual
        // error section when both findings are present on the same deck.
        const {tail}=scan,end=tail && !scan.errors;
        const check=scan.errors?' Inspect the affected PIDs. These counts alone cannot establish network loss.':
            end?' Inspect the end of the recording.':' No mux errors were counted in this scan. Picture and audio quality are separate checks.';
        add('transport.'+side,'MPEG-TS '+side.toUpperCase(),scan.errors,scan.errors===1?'mux error':'mux errors','Packet scan',
            'Scanned '+d.packets+' packets'+(tail?' with '+trailingBytes(tail):'')+'.'+scan.check+check,
            {tab:'ts',side,kind:end?'tail':'mux'});
        const event=audioEvents[side];
        if (event?.pair!=null)
            add('transport.audio.'+side,'Audio discontinuity '+side.toUpperCase(),event.packet,'packet index',
                'Original transport stream',event.text+'. Open the matched picture.',
                {tab:'ts',side,kind:'audio-discontinuity'});
    }
    for (const [i,side] of ['a','b'].entries()) {
        const name=side.toUpperCase(),m=r?.metadata?.[i],track=r?.audioTracks?.[i];
        if (count(m?.width) && count(m.height) && m.width && m.height)
            add('format.'+side,'Picture '+name,m.width+' × '+m.height,'px',(r.proxyTapes?.includes(side) ?? r.proxy)?'Playback copy':'Loaded video',
                'Compare dimensions before judging lost detail. Scaling changes the pictures used for comparison.',{tab:'streams',anchor:'streams-panel'});
        const peak=audioPeak(track);
        if (peak?.samplePeakDb===null) {
            add('audio.'+side,'Audio '+name,'Digital silence','','Measured audio'+peak.interval,
                'All measured samples were zero.',{tab:'audio',anchor:'audio-panel',side});
        } else if (peak) {
            const {samplePeakDb,interval}=peak;
            add('audio.'+side,'Sample peak '+name,samplePeakDb,'dBFS','Measured audio'+interval,
                'This is a sample peak. It does not measure true peak or integrated loudness.',
                {tab:'audio',anchor:'audio-panel',side,samplePeakDb});
        }
        const c=captions[side];
        if (count(c?.changes))
            add('text.'+side,(c.teletext?'Teletext ':'Captions ')+name,c.changes,'changes','Selected service',
                'Inspect the service and timing against the picture. This count includes screen changes.',{tab:'ts',side,kind:'captions'});
        const services=mux[side]?.services;
        if (!Array.isArray(services)) continue;
        for (const s of services) {
            if (!count(s.program) || !s.program || s.program>65535 || !Array.isArray(s.streams)) continue;
            const seen=new Set(),streams=s.streams.filter(t=>{
                if (!count(t.pid) || t.pid>=8191 || seen.has(t.pid)) return false;
                seen.add(t.pid);return true;
            });
            const field='program.'+side+'.'+s.program;
            const sum=key=>streams.length && streams.every(t=>count(t[key]))?streams.reduce((n,t)=>n+t[key],0):null;
            const errors=sum('cc'),tei=sum('tei');
            const suffix=(errors===null?'':' Continuity errors '+errors+'.')+(tei===null?'':' Packets flagged by the transmitter '+tei+'.');
            const source={tab:'ts',side,kind:'mux'};
            add(field,'Program '+s.program+' · '+name,sum('packets'),'packets','Elementary streams',
                'Only stream PIDs in this program count.'+suffix,source,sum('packets')===null?'unavailable':'measured');
            rows.at(-1).tracks=streams.map(t=>({pid:t.pid,kind:['audio','video'].includes(t.kind)?t.kind:'other',
                packets:count(t.packets)?t.packets:null}));
        }
    }
    return rows;
}

export function describeReading(row) {
    if (row.value===null) return row.state;
    const fmt=v=>typeof v==='boolean'?(v?'measured':'unmeasured'):String(v);
    return (Array.isArray(row.value)?row.value.map((v,i)=>'AB'[i]+' '+fmt(v)).join(' · '):fmt(row.value))+
        (row.unit?' '+row.unit:'');
}

// Keep an explicit measurement selected for follow-ups. No chat history,
// service names, raw audio, images or caption text enters a model prompt.
export function fieldEvidence(row) {
    const lines=[row.label+' · '+describeReading(row)+'. '+row.scope+'.',row.explanation];
    const c=row.coverage;
    if (c) lines.push(c.pairs+' pairs from A '+c.a+' and B '+c.b+'.');
    if (row.tracks) {
        for (const t of row.tracks.slice(0,24))
            lines.push(t.kind+' PID '+t.pid+' · '+(t.packets===null?'packet count unavailable':t.packets+' packets')+'.');
        if (row.tracks.length>24) lines.push('Only the first 24 PIDs are listed.');
    }
    return lines.join(' ');
}
export function fieldQuestion(row,question) {
    const facts=fieldEvidence(row);
    const program=/\b(?:program|service)\s*#?(\d+)\b/i.exec(question);
    if (program && row.id!==('program.'+row.source.side+'.'+Number(program[1])))
        return {facts,missing:'Choose that program in Focus to see its own measurements.'};
    const deck=/\b(?:deck|tape)\s+([ab])\b/i.exec(question);
    if (deck && row.source.side && row.source.side!==deck[1].toLowerCase())
        return {facts,missing:'Choose the requested deck in Focus.'};
    if (row.id.startsWith('transport.') && /\b(?:vmaf|ssim|psnr|picture quality)\b/i.test(question))
        return {facts,missing:'This packet scan does not measure picture quality. Choose Whole report in Focus or open VMAF to check the video.'};
    if (row.tracks) {
        const kind=/\b(audio|video)\b/i.exec(question)?.[1]?.toLowerCase();
        const selected=kind?row.tracks.filter(t=>t.kind===kind):row.tracks;
        if (kind && !selected.length) return {facts,missing:'No '+kind+' PID was identified for '+row.label+'.'};
        if (/\b(loudness|volume|sync|drift|peak|silence|quality|vmaf|psnr|bitrate)\b/i.test(question))
            return {facts,missing:'This program scan measures packets. Select the program and analyze its picture or audio to check that reading.'};
        if (kind) return {facts:fieldEvidence({...row,tracks:selected})};
    }
    return {facts,missing:row.state==='unavailable' || row.state==='not run' || row.state==='measuring' || row.state==='stopped'?facts:null};
}

// One bounded request per measured subject. Use only the existing evidence
// allowlist. Never send a recording, free-text caption, or the active question.
export function reportSections(rows) {
    const sections=[];
    for (const [title,pattern] of [
        ['Alignment',/^alignment\./],['Picture quality',/^quality\./],
        ['Data rate',/^file\./],['Transport',/^transport\./],
        ['Audio',/^audio\.[ab]$/],['A/V sync',/^sync\.relative$/],
        ['Captions',/^text\./],['Dimensions',/^format\./]
    ]) {
        const fields=rows.filter(row=>pattern.test(row.id) &&
            (row.state==='measured' || row.state==='derived' ||
                (row.id==='sync.relative' && row.state==='estimated')) && row.value!=null);
        if (!fields.length) continue;
        const evidence=fields.map(fieldEvidence).join('\n');
        if (evidence.length>3200) continue;
        sections.push({title,id:fields[0].id,evidence});
    }
    return sections;
}
