// Private full-file test. The browser retains only checked transfer blocks,
// never a reference to the original movie or a disposable OPFS writer file.
import {writerProfile} from './rate/file-ts/profile.mjs';
const block=188*4096, batch=8, max=256*1048576, small=96*1048576;
const check=(ok,why)=>{if(!ok)throw Error(why)};
const hash=async data=>Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',data)),v=>v.toString(16).padStart(2,'0')).join('');
const hashObject=value=>hash(new TextEncoder().encode(JSON.stringify(value)));
const keys=id=>IDBKeyRange.bound([id,0],[id,Math.ceil(max/block)]);
const validId=id=>typeof id==='string' && /^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/.test(id);
async function read(file,i,guard){
    guard();
    const start=i*block,bytes=new Uint8Array(await file.slice(start,start+block).arrayBuffer());
    guard();
    check(bytes.length===Math.min(block,file.size-start),'The file changed during the transfer.');
    return bytes;
}
async function fingerprint(file,guard){
    if(!file)return null;
    const parts=[];
    for(let i=0;i*block<file.size;i++)parts.push(await hash(await read(file,i,guard)));
    return hashObject([file.size,parts]);
}
async function identity(context,guard){
    const {source,previous,direction,output,choice,height,frames,ticks}=context;
    const parent=await fingerprint(source,guard);
    const prior=previous===source?parent:await fingerprint(previous,guard);
    guard();
    return hashObject([1,direction,parent,prior,output,choice,height,frames,ticks]);
}
function open(){
    return new Promise((resolve,reject)=>{
        const q=indexedDB.open('studio-ts-transfer-v1',1);
        q.onupgradeneeded=()=>{
            q.result.createObjectStore('handoffs');
            q.result.createObjectStore('blocks');
        };
        q.onsuccess=()=>resolve(q.result);
        q.onerror=()=>reject(q.error);
    });
}
// The only discoverable entry is a complete receipt. Never replace another
// handoff, including one held by another tab.
async function transaction(write,run){
    const db=await open();
    try{
        return await new Promise((resolve,reject)=>{
            const tx=db.transaction(['handoffs','blocks'],write?'readwrite':'readonly',{durability:'strict'});
            let result,reason;
            tx.oncomplete=()=>resolve(result);
            tx.onabort=()=>reject(reason||tx.error||new DOMException('Could not finish the local transfer.','AbortError'));
            const fail=e=>{reason=e;tx.abort()};
            try{run(tx.objectStore('handoffs'),tx.objectStore('blocks'),value=>{result=value},fail)}catch(e){fail(e)}
        });
    }finally{db.close()}
}
const metadata=()=>transaction(false,(h,b,result)=>{
    const q=h.getAll();
    q.onsuccess=()=>result(q.result);
});
function remove(id){
    return transaction(true,(h,b)=>{h.delete(id);b.delete(keys(id))});
}
async function stage(ready,context,guard){
    const {file,receipt,id}=ready;
    check(validId(id) && file.size>small && file.size<=max && file.size===receipt.bytes &&
        file.name==='studio-stage-'+id+'.ts','Unexpected source for the tape.');
    const key=await identity(context,guard),parts=[];
    const total=Math.ceil(file.size/block);
    for(let i=0;i<total;){
        const start=i,group=[];
        for(;i<Math.min(total,start+batch);i++){
            const data=await read(file,i,guard);
            parts.push(await hash(data));
            group.push(new Blob([data]));
        }
        await transaction(true,(h,b)=>{
            guard();
            group.forEach((blob,k)=>b.add(blob,[id,start+k]));
        });
    }
    const item={id,key,parts,receipt};
    // Commit the index only after all blocks are in storage. An aborted
    // transaction cannot publish a partial take.
    await transaction(true,h=>{guard();h.put(item,id)});
    return item;
}
async function materialize(item,context,guard){
    const {id,parts,receipt}=item, total=receipt.bytes;
    check(validId(id) && total>small && total<=max && !(total%188) &&
        parts.length===Math.ceil(total/block),'Missing saved blocks.');
    const profile=writerProfile(true,context.channels,context.audioRate),blobs=[];
    for(let i=0;i<parts.length;){
        guard();
        const group=await transaction(false,(h,b,result)=>{
            const q=b.getAll(IDBKeyRange.bound([id,i],[id,Math.min(i+batch,parts.length)-1]));
            q.onsuccess=()=>result(q.result);
        });
        check(group.length===Math.min(batch,parts.length-i),'Incomplete tape transfer.');
        for(const blob of group){
            guard();
            check(blob instanceof Blob && blob.size===Math.min(block,total-i*block),'A saved block has changed.');
            const bytes=new Uint8Array(await blob.arrayBuffer());
            check(await hash(bytes)===parts[i],'Saved bytes differ from the checked file.');
            profile.inspect(bytes);
            blobs.push(blob);
            i++;
        }
    }
    const measured=profile.finish();
    guard();
    check(['packets','videoPES','audioPES','pcr'].every(k=>measured[k]===receipt[k]) &&
        measured.videoPES===context.frames && receipt.report.pictureTicks===context.ticks,
        'The packet counts do not match the selected job.');
    const file=new File(blobs,'studio-stage-'+id+'.ts',{type:'video/mp2t'});
    check(file.size===total,'Incomplete working tape.');
    return Object.freeze({id,file,receipt});
}
// A hint for the space-limited review only. It cannot identify a job or
// authorize reuse. pending() and transfer() still check the full identity.
export async function hasInterrupted(){
    try{
        return (await metadata()).some(e=>validId(e.id) && !e.adopted && !e.writing &&
            e.receipt?.bytes>small && e.receipt.bytes<=max && Array.isArray(e.parts));
    }catch{return false}
}
export async function pending(context,guard){
    const entries=[];
    for(const entry of await metadata()){
        guard();
        if(!validId(entry.id))continue;
        if(!entry.adopted && !entry.writing){entries.push(entry);continue}
        // A completed version owns its blobs while the tape is open. If
        // its page closed, its Web Lock has gone. Never sweep a live take
        // or a recoverable interrupted transfer.
        await navigator.locks.request('studio-transfer-'+entry.id,{ifAvailable:true},async lock=>{
            if(!lock)return;
            const now=(await metadata()).find(i=>i.id===entry.id);
            if(now?.adopted || now?.writing)await remove(entry.id);
        });
    }
    if(!entries.length)return null;
    const key=await identity(context,guard);
    guard();
    const matches=entries.filter(i=>i.key===key && validId(i.id));
    check(matches.length<2,'More than one interrupted transfer matches. Neither deck changed.');
    if(!matches.length)return null;
    const {id}=matches[0];
    // The transfer can be fully indexed while its original tab is still
    // checking the copy. Do not offer recovery or start another encode.
    // Recheck after fingerprinting. transfer() acquires its own lease again
    // after confirmation, since the operator may take time to respond.
    return navigator.locks.request('studio-transfer-'+id,{ifAvailable:true},async lock=>{
        guard();
        check(lock,'Another window has this transfer open. Finish there, then check again.');
        const actual=(await metadata()).find(entry=>entry.id===id);
        guard();
        check(actual && !actual.writing && !actual.adopted && actual.key===key,
            'The interrupted transfer changed. Review the settings again.');
        return actual;
    });
}
// Keep the reader lease for the working tape's lifetime. Some engines
// invalidate File slices when their IndexedDB Blob backing is deleted.
// Browser navigation can interrupt between writer close and picker adoption.
// A new tab must reselect both original files, review the same settings,
// explicitly confirm and recheck the complete saved payload.
export function transfer({prior,ready,context,guard,prepare,close,install,saveOnly}){
    const id=prior?.id??ready.id;
    check(validId(id),'Invalid job.');
    return new Promise((resolve,reject)=>{
      navigator.locks.request('studio-transfer-'+id,{ifAvailable:true},async lock=>{
        check(lock,'Another window has this transfer open.');
        let reserved=false,committed=false;
        try{
            guard();
            let item=prior;
            if(prior){
                const actual=(await metadata()).find(i=>i.id===id);
                check(actual && actual.key===prior.key && actual.key===await identity(context,guard),
                    'The interrupted transfer changed.');
                item=actual;
            }else{
                await transaction(true,h=>{guard();h.add({id,writing:true},id)});
                reserved=true;
                item=await stage(ready,context,guard);
            }
            const copy=await materialize(item,context,guard);
            guard();
            const apply=await prepare(copy);
            guard();
            // Only the B reader's explicit capability refusal returns null.
            // Failed receipt, integrity and selection checks still throw.
            if(apply===null && saveOnly){
                if(prior){
                    // The existing receipt stays pending. Hold the lease while
                    // Save TS can read it, without claiming it as a B take.
                    let release;
                    const closed=new Promise(done=>{release=done});
                    saveOnly(copy,release);
                    resolve();
                    await closed;
                }else{
                    // Keep the verified writer file open for manual download.
                    // Its extra transfer copy was never needed by the deck.
                    await remove(id);
                    guard();
                    saveOnly(ready);
                    resolve();
                }
                return;
            }
            check(apply,'This browser cannot load the checked transport.');
            // Once the writer lease is released the index may be the only
            // complete copy. Leave it available until the deck accepts it.
            committed=true;
            if(!prior)await close();
            guard();
            let release;
            const closed=new Promise(done=>{release=done});
            install(copy,apply,release);
            try{
                await transaction(true,h=>h.put({id,adopted:true},id));
                resolve();
            }catch(error){reject(error)}
            // No source, deck or network work while the take owns these blobs.
            await closed;
            await remove(id);
        }catch(error){
            if(reserved&&!committed)await remove(id).catch(()=>{});
            throw error;
        }
      }).catch(reject);
    });
}
