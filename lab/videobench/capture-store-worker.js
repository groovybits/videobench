import {checkpointDigest as digest,checkpointRows,journalName as prefix,slotSize,pieceName,joinParts,defaultPartBytes,partLength,readSeal,stopReasons,knownStopReason,sealState,serializeSeal} from './capture-parts.js';
// Private browser-only experiment. A single writer grants ownership of a new, private take.
let root,dir,id,handle,access,filename,total=0,marks=0,sealed=false;
let partBytes,piece=0;
let queue=Promise.resolve();
const check=(ok,reason)=>{if(!ok)throw Error(reason)};
const MiB=1048576;
// Optional worker protocol: open with reviewSnapshot:true, then send
// {op:'snapshot',id,requestId}. The immediate response is {kind:'snapshot',
// id,requestId,blob,bytes,marks}; blob is null until an append is acknowledged.
// Only the initial contiguous prefix of at most 8 whole recorder blobs and
// 8 MiB is retained. At 250 ms per blob this is at most about two seconds;
// recorder timeslices are not exact, and a prefix may not be independently
// playable. No files are opened or bytes copied for a request. The caller must
// release returned blobs and must not reuse a response for another take.
let reviewEnabled=false,reviewParts=[],reviewBytes=0,reviewMarks=0,reviewFull=false;
function clearReview(){reviewEnabled=false;reviewParts=[];reviewBytes=0;reviewMarks=0;reviewFull=false}
function acknowledgeReview(part){
    if(!reviewEnabled||reviewFull)return;
    if(reviewParts.length===8||reviewBytes+part.size>8*MiB){reviewFull=true;return}
    reviewParts.push(part);reviewBytes+=part.size;reviewMarks++;
}
function reviewSnapshot(data){
    const valid=reviewEnabled && !halted && !sealed && id && data.id===id;
    self.postMessage({kind:'snapshot',id:data.id,requestId:data.requestId,
        blob:valid&&reviewBytes?new Blob(reviewParts,{type:filename.endsWith('.webm')?'video/webm':'video/mp4'}):null,
        bytes:valid?reviewBytes:0,marks:valid?reviewMarks:0});
}
// Two alternating receipts. Each describes all checked bytes to date, so the
// journal never grows with time, number of writes, or media size. The other
// 4 KiB slot remains untouched during each update. This is an integrity check
// against accidental damage, not proof of authorship or power-loss atomicity.
const chunk=128*1024;
const encode=new TextEncoder();
const hex=bytes=>Array.from(bytes,x=>x.toString(16).padStart(2,'0')).join('');
let log=null,halted=false;
// Directory writes use File System Access close/readback, independent of OPFS sync handles.
// This transport never deletes folder files. Browser storage estimates do not measure this disk.
let picked=false;
const maxFolderPiece=4*MiB;
async function checkPermission(){
    if(await root.queryPermission({mode:'readwrite'})!=='granted')
        throw new DOMException('Folder access was lost.','NotAllowedError');
}
async function persist(file,offset,bytes,previous,expected){
    await checkPermission();
    // Only reopen this session's handle or a freshly created empty entry.
    const stream=await file.createWritable({keepExistingData:true,mode:'exclusive'});
    try{
        const held=await file.getFile();
        check(held.size===previous,'Folder data changed before append.');
        await stream.write({type:'write',position:offset,data:bytes});
        await stream.close();
    }catch(e){await stream.abort().catch(()=>{});throw e}
    const after=await file.getFile();
    check(after.size===expected,'Folder write was incomplete.');
    const readback=new Uint8Array(await after.slice(offset,offset+bytes.length).arrayBuffer());
    check(readback.length===bytes.length&&bytes.every((n,i)=>readback[i]===n),'Folder data differs after close.');
}
async function newEntry(name){
    try{await dir.getFileHandle(name);throw Error('A recording file already exists.')}
    catch(e){if(e.name!=='NotFoundError')throw e}
    const handle=await dir.getFileHandle(name,{create:true});
    check(!(await handle.getFile()).size,'Folder entry is not empty.');
    return handle;
}
async function folderAppend(part,start,seq){
    await checkPermission();
    const hashes=[];
    for(let i=0;i<part.size;i+=chunk){
        const bytes=new Uint8Array(await part.slice(i,i+chunk).arrayBuffer());
        check(bytes.length===Math.min(chunk,part.size-i),'Recorder data unavailable.');
        for(let begin=0;begin<bytes.length;){
            if(total===partBytes*(piece+1)){
                handle=await newEntry(pieceName(++piece));
            }
            const at=total-piece*partBytes,n=Math.min(bytes.length-begin,partBytes-at);
            await persist(handle,at,bytes.subarray(begin,begin+n),at,at+n);
            begin+=n;total+=n;
        }
        hashes.push(await digest(bytes));await written.add(bytes);
    }
    const sha=await chunkRoot(hashes);
    await mark(seq,start);
    marks++;
    self.postMessage({kind:'ack',total,marks,bytes:part.size,free:null,sha,peakRead:Math.min(chunk,part.size),checkpointed:true,parts:piece+1});
    acknowledgeReview(part);
}
function selectedFiles(files,paths){
    check(paths?.length===files.length,"Recording folder information was lost.");
    const entries=new Map();
    let name;
    for(const [i,file] of files.entries()){
        check(!file.webkitRelativePath||file.webkitRelativePath===paths[i],'Recording folder changed.');
        const [id,key,...rest]=paths[i].split('/');
        check(file instanceof File && key===file.name && !rest.length && (!name||id===name) &&
              !entries.has(key),'Select one recording folder without subfolders.');
        name=id;
        entries.set(key,{name:key,kind:'file',getFile:async()=>file});
    }
    return {name,kind:'directory',entries:()=>entries.entries(),async getFileHandle(key){
        if(!entries.has(key))throw new DOMException('Missing entry','NotFoundError');
        return entries.get(key);
    }};
}
async function folderInspect(selection,progress){
    const folder=selection.files?selectedFiles(selection.files,selection.paths):selection.handle;
    check(folder?.kind==='directory'&&/^videobench-recording-[a-f0-9-]{36}$/.test(folder.name),'Select the individual recording folder.');
    if(!selection.files)check(await folder.queryPermission({mode:'read'})==='granted','Read permission is required.');
    const state=await sealState(folder);
    if(state.complete){
        const receipt=await readSeal(folder,folder.name);
        const result=await inspectSealed(receipt,progress,folder);
        return {...result,receipt};
    }
    const readIndex=async()=>{
        const file=await (await folder.getFileHandle(prefix)).getFile();
        check(file.size===slotSize || file.size===2*slotSize,'Recording index is incomplete.');
        return new Uint8Array(await file.arrayBuffer());
    };
    const bytes=await readIndex();
    const rows=await checkpointRows(bytes,folder.name);
    const result=await recoverCheckpoint(folder,rows,progress,state.text);
    const again=await readIndex();
    check(again.length===bytes.length&&again.every((x,i)=>x===bytes[i]),'Recording changed. Select the folder again.');
    return result;
}

// Both storage routes require the same evidence before offering an earlier end.
async function recoverCheckpoint(folder,rows,progress,initialSeal){
    const latest=rows.at(-1);
    // Only a short or missing tail permits rollback. Corrupt bytes inside the selected
    // checkpoint, an unknown extra part, or an inconsistent receipt must still fail.
    let present=0;
    for(let i=0;present<latest.end;i++){
        let file;
        try{file=await (await folder.getFileHandle(pieceName(i))).getFile()}
        catch(e){if(e.name==='NotFoundError')break;throw e}
        check(file.size<=latest.partBytes,'A recording part is too long.');
        present+=file.size;
        if(file.size<latest.partBytes)break;
    }
    const row=present>=latest.end ? latest : rows.at(-2);
    check(row && present>=row.end,'Neither checkpoint has enough saved data.');
    check(initialSeal===null||row===latest,'Both the receipt and final checkpoint are incomplete.');
    const result=await verifiedPartial(folder,row,progress,initialSeal);
    const missing=Math.max(0,latest.end-present),lost=latest.end-row.end;
    check(!lost||missing+result.ignored===lost,'Recording changed during inspection.');
    return {...result,missing,lost};
}

async function chunkRoot(hashes){
    return 'blocks128-'+await digest(encode.encode(hashes.join('')));
}
// File-aligned leaves make restart independent of the writer's Blob boundaries.
// SHA256(previous 32-byte digest || block), initially all-zero digest. A
// partial last block is checked for each receipt without advancing the chain.
function rollingCheck(){
    const block=new Uint8Array(32+chunk);
    let used=0;
    return {
        async add(bytes){
            for(let i=0;i<bytes.length;){
                const n=Math.min(chunk-used,bytes.length-i);
                block.set(bytes.subarray(i,i+n),32+used);i+=n;used+=n;
                if(used===chunk){
                    block.set(new Uint8Array(await crypto.subtle.digest('SHA-256',block)));
                    used=0;
                }
            }
        },
        async sum(){return used?digest(block.subarray(0,32+used)):hex(block.subarray(0,32))}
    };
}
const written=rollingCheck();
function closeLog(){
    if(picked)return;
    if(log){const old=log;log=null;old.close()}
}
async function mark(seq,start){
    const row={v:3,id,filename,partBytes,seq,start,end:total,root:await written.sum()};
    const body=encode.encode(JSON.stringify(row).padEnd(slotSize-64,' '));
    check(body.length===slotSize-64,'Invalid checkpoint size.');
    const record=new Uint8Array(slotSize),readback=new Uint8Array(slotSize);
    record.set(encode.encode(await digest(body)));record.set(body,64);
    const at=(seq%2)*slotSize;
    if(picked)return persist(log,at,record,Math.min(2,seq)*slotSize,Math.min(2,seq+1)*slotSize);
    check(log.write(record,{at})===slotSize,'Incomplete receipt.');
    log.flush();
    check(log.getSize()===(seq?2:1)*slotSize && log.read(readback,{at})===slotSize &&
        readback.every((x,i)=>x===record[i]),'Receipt readback failed.');
}
async function inspectPartial(target,progress,choice){
    check(/^videobench-recording-[a-f0-9-]{36}$/.test(target),'Unknown recording.');
    const root=await navigator.storage.getDirectory();
    const folder=await root.getDirectoryHandle(target);
    const state=await sealState(folder);
    check(!state.complete,'A completed recording already exists.');
    // The journal, unlike each individual part, stays leased across all rollovers.
    const journal=await folder.getFileHandle(prefix);
    const lock=await journal.createSyncAccessHandle();
    try{
        const size=lock.getSize();
        check(size>=slotSize&&size<=2*slotSize,'No usable checkpoints.');
        const bytes=new Uint8Array(size);
        check(lock.read(bytes,{at:0})===size,'Incomplete checkpoints.');
        check(choice?.id===target&&choice.seal===state.text&&choice.stamp===await digest(bytes),
            'This interrupted recording changed. Reopen Tuner.');
        const rows=await checkpointRows(bytes,target);
        const result=await recoverCheckpoint(folder,rows,progress,state.text);
        const again=new Uint8Array(size);
        check(lock.getSize()===size&&lock.read(again,{at:0})===size&&again.every((x,i)=>x===bytes[i]),
            'This interrupted recording changed. Reopen Tuner.');
        return result;
    }finally{lock.close()}
}
async function verifiedPartial(folder,latest,progress,initialSeal){
    if(initialSeal!==null){
        // Never guess an endpoint from a damaged receipt. Only an exact, strict
        // prefix of this checkpoint's canonical receipt permits a partial copy.
        const agrees=stopReasons.some(reason=>{
            const full=serializeSeal(latest.id,latest.filename,latest.end,latest.seq+1,
                'video/mp4',latest.partBytes,latest.root,reason);
            return initialSeal.length<full.length&&full.startsWith(initialSeal);
        });
        check(agrees,'Final receipt differs from the checkpoint.');
    }
    const name=latest.filename.slice(0,-4)+'-partial.mp4';
    const {file:snapshot,ignored,parts}=await joinParts(folder,name,'video/mp4',latest.end,latest.partBytes,true);
    const verify=rollingCheck();
    let beat=performance.now();
    for(let i=0;i<latest.end;i+=chunk){
        const end=Math.min(latest.end,i+chunk);
        const bytes=new Uint8Array(await snapshot.slice(i,end).arrayBuffer());
        check(bytes.length===end-i,'Missing bytes in recording.');
        await verify.add(bytes);
        if(progress&&(end%(4*MiB)===0||performance.now()-beat>=2000)){
            self.postMessage({kind:'checking',through:end,total:latest.end});
            beat=performance.now();
        }
    }
    check(await verify.sum()===latest.root,'A checked block changed.');
    const after=await sealState(folder);
    check(!after.complete&&after.text===initialSeal,'Recording changed during inspection.');
    return {copy:snapshot,ignored,count:latest.seq+1,parts,root:latest.root,incompleteSeal:initialSeal!==null};
}

async function space(){
    try{
        const {quota,usage}=await navigator.storage.estimate();
        if(Number.isFinite(quota)&&Number.isFinite(usage)&&usage>=0&&quota>=usage)return quota-usage;
    }catch{ /* An estimate can become unavailable even while writes succeed. */ }
    return null;
}
function close(){
    if(access){const fd=access;access=null;fd.close()}
}
async function discard(){
    clearReview();
    if(picked)return;
    close();closeLog();
    if(dir && !sealed){
        // Only this session can remove its own unsealed staging area.
        for(let i=0;i<=piece;i++){
            try{await dir.removeEntry(pieceName(i))}catch(e){if(e.name!=='NotFoundError')throw e}
        }
        for(const leaf of ['sealed.json',prefix]){
            try{await dir.removeEntry(leaf)}catch(e){if(e.name!=='NotFoundError')throw e}
        }
        await root.removeEntry(id);
        dir=null
    }
}
async function nextPiece(){
    const key=pieceName(piece);
    try{await dir.getFileHandle(key);throw Error('A recording part already exists.')}
    catch(e){if(e.name!=='NotFoundError')throw e}
    handle=await dir.getFileHandle(key,{create:true});
    access=await handle.createSyncAccessHandle();
    check(access.getSize()===0,'Unexpected file contents.');
}
async function open(data){
    partBytes=partLength(data.partBytes??defaultPartBytes);
    check(!id && /^(camera|screen)-[0-9]{13}\.(mp4|webm)$/.test(data.name),'Invalid capture entry.');
    reviewEnabled=data.reviewSnapshot===true;
    picked=!!data.directory;
    if(picked){
        root=data.directory;
        check(root.kind==='directory','Select a recording folder.');
        await checkPermission();
        partBytes=Math.min(partBytes,maxFolderPiece);
    }else{
        const free=await space();
        check(free!==null,'Browser storage quota unavailable. Check site storage before recording.');
        check(free>=64*MiB,'Insufficient browser quota before recording.');
        root=await navigator.storage.getDirectory();
    }
    const slot='videobench-recording-'+crypto.randomUUID();
    try {await root.getDirectoryHandle(slot);throw Error('Duplicate recording.')}
    catch(e){if(e.name!=='NotFoundError')throw e}
    id=slot;filename=data.name;
    dir=await root.getDirectoryHandle(id,{create:true});
    if(picked){
        handle=await newEntry(pieceName(0));
        log=await newEntry(prefix);
        self.postMessage({kind:'start',id,partBytes,folder:root.name});
        return;
    }
    await nextPiece();
    log=await (await dir.getFileHandle(prefix,{create:true})).createSyncAccessHandle();
    check(log.getSize()===0,'Unexpected checkpoint contents.');
    self.postMessage({kind:'start',id,partBytes})
}
async function append({part,start,seq}) {
    check((access||picked) && seq===marks && start===total && part instanceof Blob && part.size>0 && part.size<=32*MiB,'Missing or excessive data.');
    check(Number.isSafeInteger(total+part.size)&&Number.isSafeInteger(marks+1),'Storage offset is not exact.');
    if(picked)return folderAppend(part,start,seq);
    const hashes=[];
    for(let i=0;i<part.size;i+=chunk){
        const bytes=new Uint8Array(await part.slice(i,i+chunk).arrayBuffer());
        const copy=new Uint8Array(bytes.length);
        for(let begin=0;begin<bytes.length;){
            if(total===partBytes*(piece+1)){
                access.flush();
                check(access.getSize()===partBytes,'Incomplete recording part.');
                close();piece++;await nextPiece();
            }
            const at=total-piece*partBytes;
            const n=Math.min(bytes.length-begin,partBytes-at);
            check(n>0 && access.write(bytes.subarray(begin,begin+n),{at})===n,'Incomplete write.');
            check(access.read(copy.subarray(begin,begin+n),{at})===n,'Incomplete readback.');
            begin+=n;total+=n;
        }
        check(bytes.every((v,p)=>v===copy[p]),'Recorded bytes differ.');
        hashes.push(await digest(copy));
        await written.add(copy);

    }
    access.flush();
    check(access.getSize()===total-piece*partBytes,'Incorrect recorded length.');
    const sha=await chunkRoot(hashes);
    await mark(seq,start);
    marks++;
    // The chunk is already durable. Report it even if the next quota check fails.
    const available=await space();
    self.postMessage({kind:'ack',total,marks,bytes:part.size,free:available,sha,peakRead:Math.min(chunk,part.size),checkpointed:!!log,parts:piece+1})
    acknowledgeReview(part);
}
async function seal({size,count,type,stopReason}){
    clearReview();
    check(knownStopReason(stopReason),'Missing or invalid recording stop reason.');
    check(size===total && size>0 && count===marks && (access||picked),'Incomplete recording.');
    if(!picked){access.flush(); close()}
    const actual=await handle.getFile();
    check(actual.size===size-piece*partBytes && actual.name===pieceName(piece),'Final media is missing.');
    if(picked)await checkPermission();
    const seal=picked?await newEntry('sealed.json'):await dir.getFileHandle('sealed.json',{create:true});
    const root=await written.sum();
    const receipt=serializeSeal(id,filename,size,count,type,partBytes,root,stopReason);
    if(picked){
        const data=encode.encode(receipt);
        await persist(seal,0,data,0,data.length);
        const checked=await inspectSealed(JSON.parse(receipt),false,dir);
        sealed=true;
        self.postMessage({kind:'sealed',id,total,marks,parts:piece+1,root,stopReason,copy:checked.copy});
        return;
    }
    const out=await seal.createSyncAccessHandle();
    try{
        check(out.getSize()===0,'Duplicate receipt.');
        const bytes=new TextEncoder().encode(receipt);
        check(out.write(bytes,{at:0})===bytes.length,'Partial receipt.');
        out.flush();
    }finally{out.close()}
    check(await (await seal.getFile()).text()===receipt,'Receipt changed.');
    sealed=true;closeLog();
    await dir.removeEntry(prefix).catch(()=>{});
    self.postMessage({kind:'sealed',id,total,marks,parts:piece+1,root,stopReason});
}
async function inspectSealed(expected,progress,external){
    const target=expected.id;
    check(/^videobench-recording-[a-f0-9-]{36}$/.test(target),'Unknown recording.');
    const folder=external??await (await navigator.storage.getDirectory()).getDirectoryHandle(target);
    const checkReceipt=async()=>{
        const actual=await readSeal(folder,target);
        check(JSON.stringify(actual)===JSON.stringify(expected),'Recording changed. Reopen Tuner.');
    };
    await checkReceipt();
    const {name,type,size,partBytes}=expected;
    const {file:copy,parts}=await joinParts(folder,name,type,size,partBytes);
    const verify=rollingCheck();
    let beat=performance.now();
    for(let at=0;at<size;at+=chunk){
        const end=Math.min(size,at+chunk),bytes=new Uint8Array(await copy.slice(at,end).arrayBuffer());
        check(bytes.length===end-at,'Incomplete stored recording.');
        await verify.add(bytes);
        if(progress&&performance.now()-beat>=1000){
            self.postMessage({kind:'checking',through:end,total:size});
            beat=performance.now();
        }
    }
    check(await verify.sum()===expected.root,'A saved recording part changed.');
    await checkReceipt();
    return {copy,count:expected.count,parts,ignored:0};
}
self.onmessage=({data})=>{
    if(data.op==='snapshot'){reviewSnapshot(data);return}
    if(data.op==='inspect'||data.op==='reopen'||data.op==='folder'){
        const inspection=data.op==='folder'?folderInspect(data.selection,true):data.op==='inspect'?inspectPartial(data.id,data.progress===true,data.choice):inspectSealed(data.receipt,data.progress===true);
        inspection.then(result=>self.postMessage({kind:'inspected',...result})).catch(error=>{
            self.postMessage({kind:'refused',note:error.name==='Error'?error.message:'A complete, readable checkpoint was not found.'})
        });
        return
    }
    queue=queue.then(async()=>{
        if(halted)return;
        if(data.op==='open')return open(data);
        if(data.op==='retain'){
            // Unexpected recorder failure or page departure is never a Discard.
            halted=true;
            clearReview();
            if(marks||sealed){close();closeLog()}else await discard();
            self.postMessage({kind:'retained',marks});return;
        }
        if(data.op==='discard'){await discard();self.postMessage({kind:'discarded'});return}
        if(data.op==='append')return append(data);
        if(data.op==='seal')return seal(data);
        throw Error('Unknown operation.');
    }).catch(async error=>{
        // A failed later write must not erase the last durable checkpoint.
        halted=true;
        clearReview();
        if(marks){
            try{close()}catch{}
            try{closeLog()}catch{}
        }else await discard().catch(()=>{});
        self.postMessage({kind:'failure',cause:error.name,note:error.message})
    });
};
