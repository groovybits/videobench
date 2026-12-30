// Keep validation ahead of OPFS allocation and bind the decision to the
// original File and exact checked WebAssembly.Module in the owning page.
const reviews=new WeakMap();
function freeze(object) {
    if(object && typeof object==='object'){
        for(const item of Object.values(object))freeze(item);
        Object.freeze(object);
    }
    return object;
}
export function assertDecision(movie,module,decision) {
    const proof=reviews.get(decision);
    if(!proof || proof.movie!==movie || proof.module!==module || proof.signal?.aborted)
        throw Error('The file or review changed. Check the current source again.');
    return decision;
}
export async function inspectSource(movie,module,{signal,timeoutMs=90000,binary,output,onCheck}={}) {
    if(!(movie instanceof File) || !(module instanceof WebAssembly.Module))
        throw Error('Choose a local MP4 and load the checked encoder.');
    signal?.throwIfAborted();
    if(!Number.isInteger(timeoutMs) || timeoutMs<1 || timeoutMs>2147483647)throw Error('Invalid inspection timeout.');
    const worker=new Worker(new URL('./preflight-worker.mjs',import.meta.url),{type:'module'});
    let timer,stop;
    try {
        const decision=await new Promise((resolve,reject)=>{
            stop=()=>reject(signal.reason || new DOMException('Inspection stopped.','AbortError'));
            signal?.addEventListener('abort',stop,{once:true});
            timer=setTimeout(()=>reject(Error('Source check timed out. No output requested.')),timeoutMs);
            worker.onerror=e=>reject(Error(e.message||'Could not start the source check.'));
            worker.onmessageerror=()=>reject(Error('Unreadable source decision.'));
            let checked=0,timing=0;
            worker.onmessage=({data})=>{
                if(signal?.aborted)return;
                if(data?.kind==='timing'){
                    if(checked || !Number.isInteger(data.percent) || data.percent<=timing || data.percent>=100){
                        reject(Error('Unexpected timing progress.'));
                        return;
                    }
                    timing=data.percent;
                    try{onCheck?.(timing,true);}catch(e){reject(e);}
                    return;
                }
                if(data?.kind==='checking'){
                    if(!Number.isInteger(data.percent) || data.percent<=checked || data.percent>=100){
                        reject(Error('Unexpected source progress.'));
                        return;
                    }
                    checked=data.percent;
                    try{onCheck?.(checked);}catch(e){reject(e);}
                    return;
                }
                if(data?.decision)resolve(data.decision);
                else {
                    const e=Error(data?.error||'Source inspection failed.');
                    if(Array.isArray(data?.choices) && data.choices.length===2)e.choices=data.choices;
                    reject(e);
                }
            };
            worker.postMessage({movie,module,output,binary});
        });
        signal?.throwIfAborted();
        if(!decision.availableTicks.includes(decision.pictureTicks)){
            const error=Error('The selected frame rate is unavailable with these settings.');
            error.rates={sourceTicks:decision.sourceTicks??decision.pictureTicks,available:decision.availableTicks};
            throw error;
        }
        reviews.set(decision,{movie,module,signal});
        return freeze(decision);
    }finally{
        clearTimeout(timer);
        if(stop)signal?.removeEventListener('abort',stop);
        worker.terminate();
    }
}
