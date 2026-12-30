import * as hd from './hd/file-ts/preflight.mjs';
import * as rate from './rate/file-ts/preflight.mjs';
import pins from './pins.mjs';
const check=(x,message)=>{if(!x)throw Error(message)};
const routes=Object.freeze({hd,rate});
async function verified(file,key){
    if(typeof file==='function')file=await file();
    check(file instanceof File && file.size>0 && file.size<4*1024*1024,'Missing local module.');
    const data=await file.arrayBuffer();
    const value=Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',data)),n=>n.toString(16).padStart(2,'0')).join('');
    check(value===pins[key],'Checked module changed. Review the installed build.');
    return data;
}
async function routeFor(file,signal,localMOV){
    signal.throwIfAborted();
    const worker=new Worker(new URL('./metadata-worker.mjs',import.meta.url),{type:'module'});
    let stop,timer;
    try{
        return await new Promise((resolve,reject)=>{
            stop=()=>reject(signal.reason);
            timer=setTimeout(()=>reject(Error('Movie header check timed out.')),12000);
            signal.addEventListener('abort',stop,{once:true});
            worker.onerror=e=>reject(Error(e.message||'Cannot read movie headers.'));
            worker.onmessageerror=()=>reject(Error('Invalid routing response.'));
            worker.onmessage=({data})=>{
                if(data?.error || !Object.hasOwn(routes,data?.route))reject(Error(data?.error||'Unsupported native raster.'));
                else resolve(data.route);
            };
            worker.postMessage({file,localMOV});
        });
    }finally{
        clearTimeout(timer);
        if(stop)signal.removeEventListener('abort',stop);
        worker.terminate();
    }
}
// One instance per output dialog. Invalidate before picker open, cancel,
// recipe edits, source replacement and any destination generation change.
export function createResolver({assets,current}){
    let active;
    function invalidate(){
        const x=active;active=undefined;
        x?.controller.abort();
    }
    function verify(x){
        check(x && active===x && !x.controller.signal.aborted && current()===x.selection
            && x.selection.movie===x.movie,'Source, destination or settings changed. Review the current selection.');
    }
    async function review(selection){
        invalidate();
        check(selection && Object.isFrozen(selection) && selection.movie instanceof File &&
              Object.isFrozen(selection.output) && selection.output?.software===true,
              'Use an immutable local selection and output setting.');
        const x={selection,movie:selection.movie,controller:new AbortController()};
        active=x;
        try{
            verify(x);
            const route=await routeFor(x.movie,x.controller.signal,selection.output.localQuickTimeI420===true);
            verify(x);
            const [pump,binary]=await Promise.all([
                verified(assets[route],route+'/pump.wasm'),
                verified(assets.decoder,route+'/decoder.wasm')
            ]);
            verify(x);
            const module=await WebAssembly.compile(pump);
            verify(x);
            // The single chosen backend owns the complete read and digest.
            const api=routes[route];
            const decision=await api.inspectSource(x.movie,module,{binary,output:selection.output,signal:x.controller.signal,timeoutMs:30000});
            verify(x);
            api.assertDecision(x.movie,module,decision);
            check(decision?.version===6 && decision.inputDecoder==='local-i420-v1' &&
                  decision.output.localQuickTimeI420===selection.output.localQuickTimeI420 && decision.bytes===x.movie.size && decision.modified===x.movie.lastModified &&
                  /^[a-f0-9]{64}$/.test(decision.proof) && !decision.tall && !decision.turn &&
                  (route!=='hd'||decision.review?.nativeSquare===true),'Incomplete native review.');
            const ticket=Object.freeze({route,proof:decision.proof,frames:decision.frames,seconds:decision.seconds});
            Object.assign(x,{ticket,module,binary,api,decision});
            return ticket;
        }catch(e){
            if(active===x)invalidate();
            throw e;
        }
    }
    function take(ticket){
        const x=active;
        verify(x);
        check(ticket && ticket===x.ticket && !x.taken,'Approval is stale or has already been used.');
        x.api.assertDecision(x.movie,x.module,x.decision);
        x.taken=true;
        return Object.freeze({movie:x.movie,module:x.module,binary:x.binary.slice(0),decision:x.decision,
            route:ticket.route,current:()=>active===x && !x.controller.signal.aborted && current()===x.selection});
    }
    return Object.freeze({review,take,invalidate});
}
