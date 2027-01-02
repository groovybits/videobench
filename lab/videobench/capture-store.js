import {pieceName,joinParts,readSeal} from './capture-parts.js';
// File-backed recorder output. No transfer to a server or native helper.
const MiB=1048576;
export async function reopenCapture(id,expected) {
    if(!/^videobench-recording-[0-9a-f-]{36}$/.test(id))throw Error('Invalid capture ID.');
    const dir=await (await navigator.storage.getDirectory()).getDirectoryHandle(id);
    const proof=await readSeal(dir,id);
    const {name,type,size,count}=proof;
    if(expected && (expected.name!==name||expected.size!==size||expected.count!==count||expected.type!==type||expected.root!==proof.root||expected.stopReason!==proof.stopReason))
        throw Error('Receipt changed.');
    return (await joinParts(dir,name,type,size,proof.partBytes)).file;
}
export function beginCaptureStore({name,type,directory,partBytes,onOpen,onReady,onError,onReserve,observe=()=>{},quota=free=>free,reviewSnapshot=false}) {
    const writer=new Worker(new URL('./capture-store-worker.js',import.meta.url),{type:'module'});
    let queued=0,pending=0,size=0,count=0,through=0,marks=0,opened=false,finished=false,cancelled=false,waiting=false,asked=false;
    let pendingSince=null;
    let owned,stopReason,takeID,retaining=false;
    let previewRequest=null,previewSequence=0,previewFull=false;
    const previewEnds=[0];
    function endPreview(error){
        if(!previewRequest)return;
        const request=previewRequest;previewRequest=null;
        clearTimeout(request.timer);request.signal?.removeEventListener('abort',request.abort);
        request.reject(error);
    }
    const previewStopped=()=>endPreview(new DOMException('Preview no longer available.','AbortError'));
    // Discard acts only on this writer’s private reviewed file. An adopted take never uses this callback.
    const abandon=async()=>{
        if(directory||!owned)return;
        const {id,parts}=owned;
        owned=null;
        try{
            const dir=await (await navigator.storage.getDirectory()).getDirectoryHandle(id);
            await dir.removeEntry('sealed.json');
            try{await dir.removeEntry('rolling-v2.idx')}catch(e){if(e.name!=='NotFoundError')throw e}
            for(let i=0;i<parts;i++)await dir.removeEntry(pieceName(i));
            await (await navigator.storage.getDirectory()).removeEntry(id);
            report({kind:'removed'});
        }catch{report({kind:'remove-error'})}
    };
    const terminate=()=>{clearTimeout(timer);writer.terminate()};
    let timer=setTimeout(()=>fail('The local recorder did not open.'),5000);
    const report=(event={})=>observe({...event,queued,pending,through,size,count,marks});
    function cancel(){
        if(cancelled||finished)return;
        cancelled=true;
        previewStopped();
        writer.postMessage({op:'discard'});
        clearTimeout(timer);timer=setTimeout(terminate,2500);
    }
    function retain(){
        if(cancelled||finished)return;
        cancelled=retaining=true;
        previewStopped();
        writer.postMessage({op:'retain'});
        clearTimeout(timer);timer=setTimeout(terminate,2500);
    }
    function recovery(){
        return directory?(takeID?' In '+directory.name+', choose Open recording folder and select '+takeID+' to check the saved partial recording.':' Choose a writable folder before retrying.'):
            ' Check interrupted recording or review a saved recording before recording again.';
    }
    function fail(note){
        if(cancelled||finished)return;
        report({kind:'refused',note});retain();onError(note+recovery())
    }
    writer.onerror=e=>{e.preventDefault();fail('The browser cannot write this take. Both decks are unchanged.')};
    writer.onmessage=async({data})=>{
        if(cancelled){
            if(retaining){
                if(['retained','failure','sealed'].includes(data.kind)){report(data);terminate()}
                return;
            }
            if(data.kind==='sealed'){owned={id:data.id,parts:data.parts};terminate();void abandon();return}
            if(data.kind==='discarded'||data.kind==='failure'){report(data);terminate()}return}
        if(finished)return;
        if(data.kind==='snapshot'){
            const request=previewRequest;
            if(!request || data.requestId!==request.id)return;
            const valid=data.id===takeID && Number.isInteger(data.marks) && data.marks>=0 &&
                data.marks<previewEnds.length && data.bytes===previewEnds[data.marks] &&
                (data.bytes===0 ? data.blob===null : data.blob instanceof Blob &&
                    data.blob.size===data.bytes && data.blob.type===type);
            if(!valid){endPreview(Error('Invalid preview receipt.'));return}
            previewRequest=null;clearTimeout(request.timer);
            request.signal?.removeEventListener('abort',request.abort);
            request.resolve(data.blob);return
        }
        if(data.kind==='start'){
            clearTimeout(timer);opened=true;takeID=data.id;report(data);onOpen();return
        }
        if(data.kind==='failure'){
            report(data);
            const revoked=directory&&['NotAllowedError','SecurityError'].includes(data.cause);
            const cause=revoked?'Folder write access was lost.':
                data.cause==='QuotaExceededError'?'Storage could not finish the write.':
                data.cause==='Error'?data.note:'The recording could not be finished.';
            if(!takeID){
                const note='Recording did not start. '+cause+' Both decks are unchanged.';
                report({kind:'refused',note});finished=true;terminate();onError(note);return
            }
            fail('Recording stopped. '+cause+' Both decks are unchanged.');
            terminate();return
        }
        if(data.kind==='ack'){
            pending--;queued-=data.bytes;through+=data.bytes;marks++;
            if(queued<0||pending<0||data.total!==through||data.marks!==marks)return fail('Unexpected storage receipt.');
            if(reviewSnapshot===true&&!previewFull){
                const next=previewEnds[previewEnds.length-1]+data.bytes;
                if(previewEnds.length>8||next>8*MiB)previewFull=true;
                else previewEnds.push(next);
            }
            // Warn only while data is outstanding. A confirmed block resets the
            // wait even if a slow destination still has a backlog.
            pendingSince=pending?performance.now():null;
            const free=directory||data.free===null?null:quota(data.free,through,marks);
            const unknown=!Number.isFinite(free);
            report({...data,free});
            if(!directory&&!asked&&!waiting&&(unknown||free<48*MiB+queued)){
                asked=true;onReserve(unknown);
            }
            return
        }
        if(data.kind==='sealed'&&waiting){
            try{
                if(pending || queued || through!==size || marks!==count || data.stopReason!==stopReason)throw Error();
                const file=directory?data.copy:await reopenCapture(data.id,{name,type,size,count,root:data.root,stopReason});
                if(!(file instanceof File)||file.size!==size||file.type!==type||file.name!==name)throw Error();
                owned={id:data.id,parts:data.parts};
                if(cancelled){terminate();void abandon();return}
                finished=true;report(data);terminate();
                onReady(file,abandon);
            }catch{terminate();fail('The completed recording could not be reopened. Both decks are unchanged.')}
        }
    };
    writer.postMessage({op:'open',name,partBytes,directory,reviewSnapshot:reviewSnapshot===true});
    return {
        append(part){
            if(cancelled||finished||waiting||!opened||!part.size)return;
            // Blob references cross the worker boundary. Only 128 KiB pieces are read into JS.
            if(part.size>32*MiB)return fail('One recorder burst exceeded 32 MiB. Try a lower target. Both decks are unchanged.');
            if(queued+part.size>32*MiB||pending>=16)return fail('Storage could not keep up. Both decks are unchanged.');
            const start=size,seq=count++;
            if(!pending)pendingSince=performance.now();
            queued+=part.size;pending++;size+=part.size;
            report({kind:'queued',bytes:part.size});
            writer.postMessage({op:'append',part,start,seq})
        },
        stop(reason='manual'){
            if(cancelled||finished||waiting)return;
            if(!opened||!size)return fail('No media reached storage. Both decks are unchanged.');
            waiting=true;previewStopped();stopReason=reason;report({kind:'stop',stopReason});
            writer.postMessage({op:'seal',size,count,type,stopReason})
        },
        // Explicit preview request; the caller owns and must release the returned Blob.
        snapshot({signal}={}){
            if(signal?.aborted)return Promise.reject(new DOMException('Preview cancelled.','AbortError'));
            if(reviewSnapshot!==true||!opened||waiting||cancelled||finished)
                return Promise.reject(Error('Preview is unavailable.'));
            if(previewRequest)return Promise.reject(Error('A preview request is already pending.'));
            return new Promise((resolve,reject)=>{
                const id=++previewSequence;
                const abort=()=>endPreview(new DOMException('Preview cancelled.','AbortError'));
                const timer=setTimeout(()=>endPreview(Error('Preview request timed out.')),5000);
                previewRequest={id,resolve,reject,signal,abort,timer};
                signal?.addEventListener('abort',abort,{once:true});
                try{writer.postMessage({op:'snapshot',id:takeID,requestId:id})}
                catch(error){endPreview(error)}
            });
        },
        cancel,retain,recovery,
        get written(){return through},
        get pendingMs(){return pendingSince===null?null:performance.now()-pendingSince}
    }
}
