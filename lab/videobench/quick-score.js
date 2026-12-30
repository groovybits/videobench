// SPDX-License-Identifier: LGPL-2.1-or-later
// Keep the VMAF calculation separate from preview playback. Only user-picked
// local Files can enter this job, which has a disposable worker and no storage.
import {align} from './engine/framealign.js?v=studio110';

export async function scoreBrowser(files,signal,notice,{assume709=false,match,schedule}={}) {
    for (const file of files) {
        if (!(file instanceof File) || !file.size || file.size>256*1024*1024)
            throw Error('Choose two completed local clips up to 256 MiB each.');
    }
    if (!globalThis.isSecureContext || !globalThis.crypto?.subtle)
        throw Error('Open the player in a secure browser context to score these clips.');
    signal.throwIfAborted();
    notice('Reading the two local videos…');
    return new Promise((resolve,reject)=>{
        const worker=new Worker(new URL('./engine/quality-worker.js?v=studio1815',import.meta.url),{type:'module'});
        const timeout=setTimeout(()=>fail('Scoring timed out. Try a shorter excerpt.'),1200000);
        const control=new AbortController();
        const cancel=()=>fail('Scoring cancelled.');
        const close=()=>{
            worker.terminate();
            clearTimeout(timeout);
            control.abort();
            signal.removeEventListener('abort',cancel);
        };
        const fail=msg=>{ close();reject(new Error(msg)); };
        signal.addEventListener('abort',cancel,{once:true});
        worker.onerror=worker.onmessageerror=()=>fail('Could not run browser VMAF. Check WebCodecs and WebAssembly support.');
        worker.onmessage=async ({data})=>{
            if (signal.aborted) return;
            try {
                if (data.error) {
                    const side=data.unsupportedDeck;
                    if (side===0 || side===1) {
                        // Refine only a local decoder refusal, using the same bounded
                        // header reader as Stream info on the exact file that failed.
                        const info=await import('./console.js?v=studio1821')
                            .then(({matroskaDeckInfo})=>matroskaDeckInfo(files[side],signal))
                            .catch(()=>null);
                        if (signal.aborted) return;
                        if (info?.format==='WebM' && info.video?.codec==='AV1' &&
                            info.tracks?.filter(t=>t.kind==='video').length===1)
                            return fail('Deck '+'AB'[side]+' · Browser VMAF cannot read AV1 in WebM. Keep the original. For a new comparison, encode H.264 MP4.');
                    }
                    return fail(data.error);
                }
                if (data.status) return notice(data.status);
                if (data.samples && schedule) {
                    if (schedule.file!==files[0] || schedule.output!==files[1] ||
                        !schedule.times.every((times,s)=>times.length===data.samples[s]?.length &&
                            times.every((t,i)=>t===data.samples[s][i].timeUs)))
                        return fail('The decoded files or presentation times differ from this encode. No score was calculated.');
                    const {provenance}=schedule;
                    const pairs=provenance.sources.flatMap((ref,i,all)=>i && ref===all[i-1]?[]:[[ref,i]]);
                    notice('Scoring '+pairs.length+' unique source pictures…');
                    worker.postMessage({pairs,provenance,rectangle:schedule.rectangle});
                } else if (data.samples) {
                    notice('Finding matching pictures…');
                    const rows=match ? await match(data.samples,control.signal) : await align(...data.samples,{signal:control.signal});
                    if (!rows.length) return fail('No matching pictures were found. No score was calculated.');
                    worker.postMessage({pairs:rows.map(r=>[r.reference,r.candidate,r.distance])});
                } else if (data.report) {
                    close();
                    resolve(JSON.stringify(data.report));
                } else fail('Incomplete response from the VMAF worker.');
            } catch(e) { fail(e.message); }
        };
        try { worker.postMessage({files,assume709}); } catch(e) { fail(e.message); }
    });
}
