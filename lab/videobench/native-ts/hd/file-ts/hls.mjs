// Package the exact checked file. HLS has a separate lifetime and output
// handle. Stopping this job must never stop the TS job or touch either deck.
import {MAX_STANDALONE_BYTES,deliverySpan,maxPlaylistBytes,validGroup} from './long-hls.mjs';
import {reserve,reap} from './supervisor.mjs';

const MiB=1048576;
const check=(ok,reason)=>{if(!ok)throw Error(reason)};
// The ZIP exists alongside the sealed TS. Use the same reserve for the
// review estimate and the later check against the actual staged file.
export const hlsReserve=bytes=>bytes+16*MiB;
export async function freeStorage(){
    let space;
    try{space=await navigator.storage.estimate()}catch{return null}
    const {quota,usage}=space??{};
    return Number.isSafeInteger(quota) && Number.isSafeInteger(usage) &&
        usage>=0 && quota>=usage ? quota-usage : null;
}
export function hlsProfile(stage,decision){
    const r=stage?.receipt,m=r?.report,c=m?.encodedDeclaration;
    const pictureTicks=decision?.pictureTicks,frames=decision?.frames,gop=decision?.output?.interval;
    const sourceFrames=decision?.sourceFrames??frames,sourceTicks=decision?.sourceTicks??pictureTicks;
    const span=deliverySpan(sourceFrames,sourceTicks,pictureTicks,decision?.audioRate);
    if(!span || span.frames!==frames || Object.keys(span).some(k=>span[k]!==m?.span?.[k] || span[k]!==decision?.span?.[k]))return null;
    const expectedAudio=span.audioPackets;
    if(!expectedAudio || ![44100,48000].includes(decision.audioRate) || ![1,2].includes(decision.channels) || !r || !m || !c || m.pictureTicks!==pictureTicks || !(stage.file instanceof File) ||
       stage.file.name!=='studio-stage-'+stage.id+'.ts' || stage.file.size!==r.bytes ||
       !Number.isSafeInteger(r.bytes) || r.bytes<188 || r.bytes>MAX_STANDALONE_BYTES || r.bytes%188!==0 || !Number.isSafeInteger(r.packets) || r.bytes!==r.packets*188 ||
       r.rc!==0 || r.denials!==0 || r.carry!==0 || c.primaries!==1 || c.transfer!==1 ||
       c.matrix!==1 || c.range!=='limited' ||
       !validGroup(pictureTicks,gop) || m.keyInterval!==gop || m.key!==Math.ceil(frames/gop) ||
       m.spsChecked!==m.key || m.encoded!==frames || r.videoPES!==frames || r.pcr!==frames ||
       r.audioPES!==decision.audioPackets || m.audioPackets!==r.audioPES ||
       r.audioPES!==expectedAudio)return null;
    return Object.freeze({source:stage.id,sourceFrames,sourceTicks,size:r.bytes,channels:decision.channels,audioRate:decision.audioRate,frames,pictureTicks,gop,audio:r.audioPES,packets:r.packets,
        keys:m.key,reserve:hlsReserve(r.bytes)});
}

export function startHLS({stage,decision,validate,progress}){
    const profile=hlsProfile(stage,decision);
    check(profile,'Use Save TS for this output.');
    const id=crypto.randomUUID(),name='studio-hls-'+id+'.zip';
    let cleanupFailed=false,stopping=false,worker,rejectRun,timer,release;
    let accept,decline;
    const ready=new Promise((yes,no)=>{accept=yes;decline=no});
    const wait=new Promise(resolve=>{release=resolve});
    function verify(){
        check(!stopping,'HLS stopped.');
        validate();
    }
    function terminate(){
        clearTimeout(timer);
        if(!worker)return;
        worker.onmessage=worker.onerror=worker.onmessageerror=null;
        worker.terminate();
        worker=null;
    }
    function run(owned){
        return new Promise((resolve,reject)=>{
            rejectRun=reject;
            worker=new Worker(new URL('./hls-worker.mjs',import.meta.url),{type:'module',name:id});
            const arm=()=>{
                clearTimeout(timer);
                timer=setTimeout(()=>reject(Error('The HLS worker stopped responding.')),90000);
            };
            worker.onerror=()=>reject(Error('The HLS worker could not finish.'));
            worker.onmessageerror=()=>reject(Error('Unreadable HLS response.'));
            worker.onmessage=({data})=>{
                if(stopping || data?.id!==id)return;
                try{
                    verify();
                    if(data.kind==='progress'){
                        check(['scan','write','verify'].includes(data.step) &&
                            Number.isInteger(data.pc) && data.pc>=0 && data.pc<=100,'Invalid HLS progress.');
                        arm();
                        progress(data);
                        return;
                    }
                    if(data.kind==='failed' && data.quota===true)throw Error('ZIP storage exhausted');
                    const s=data.stats;
                    check(data.kind==='done' && s?.source===profile.source &&
                        s.entries===profile.keys+1 && s.total===3*profile.size &&
                        s.playlistBytes>0 && Number.isInteger(s.playlistBytes) && s.playlistBytes<=maxPlaylistBytes(profile.keys) && s.payload===profile.size+s.playlistBytes &&
                        Number.isSafeInteger(s.size) && s.verified===s.size && s.size>s.payload && s.size<profile.reserve &&
                        s.maxRead<=32712 && s.maxWrite<=32712,'The HLS checks did not pass.');
                    resolve(s);
                }catch(error){reject(error)}
            };
            arm();
            worker.postMessage({id,handle:owned,file:stage.file,...profile});
        });
    }
    async function lifecycle(lock){
        check(lock,'This package is already being prepared.');
        verify();
        const free=await freeStorage();
        verify();
        check(free!==null,'Available browser storage is unknown.');
        check(free>=profile.reserve,'Free up browser storage before trying HLS again.');
        const directory=await navigator.storage.getDirectory();
        verify();
        const owned=await reserve(directory,name);
        try{
            verify();
            const stats=await run(owned);
            terminate();
            verify();
            const file=await owned.getFile();
            verify();
            check(file.size===stats.size && file.name===name,'The ZIP changed.');
            accept(file);
            await wait;
        }finally{
            terminate();
            try{await reap(directory,owned)}catch(error){cleanupFailed=true;throw error}
        }
    }
    const closed=navigator.locks.request('studio-hls-'+id,{ifAvailable:true},lifecycle)
        .catch(error=>{decline(error);});
    function close(){
        stopping=true;
        terminate();
        rejectRun?.(new DOMException('Stopped','AbortError'));
        release();
        return closed.then(()=>check(!cleanupFailed,'Temporary ZIP cleanup failed.'));
    }
    return Object.freeze({ready,close});
}
