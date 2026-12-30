// OPFS pieces store consecutive ranges of one MP4. Only the joined File is playable.
export const defaultPartBytes=1024*1024*1024;
export function partLength(n){
    if(!Number.isSafeInteger(n)||n<32768||n>defaultPartBytes||(n&(n-1))!==0)
        throw Error('Invalid recording part size.');
    return n;
}
export const pieceName=i=>'piece-'+i+'.bin';

// Preserve Blob backing. No full-take arrayBuffer or second media copy.
export async function joinParts(dir,name,type,length,partBytes,partial=false){
    partLength(partBytes);
    if(!Number.isSafeInteger(length)||length<1)throw Error('Unknown recording length.');
    const count=Math.ceil(length/partBytes),pieces=[];
    let ignored=0,at=0;
    for(;at<count;at++){
        const part=await (await dir.getFileHandle(pieceName(at))).getFile();
        const need=Math.min(partBytes,length-at*partBytes);
        if(part.size<need||part.size>partBytes||(!partial&&part.size!==need))
            throw Error('A recording part has changed length.');
        pieces.push(part.slice(0,need));
        ignored+=part.size-need;
    }
    // An unacknowledged append may also have opened subsequent pieces.
    // Only a contiguous tail is allowed. Never add it to the checked File.
    if(partial){
        let tail=0;
        for(;;){
            let file;
            try{file=await dir.getFileHandle(pieceName(at))}
            catch(e){if(e.name==='NotFoundError')break;throw e}
            const part=await file.getFile();
            if((length+ignored)%partBytes||part.size>partBytes||tail>Math.ceil(32*1048576/partBytes))
                throw Error('Inconsistent trailing recording parts.');
            ignored+=part.size;at++;tail++;
            if(ignored>32*1048576)throw Error('Too much unconfirmed data.');
        }
    }
    for await(const [key,entry] of dir.entries()){
        if(key==='sealed.json'||key==='rolling-v2.idx')continue;
        const i=Number(key.slice(6,-4));
        if(entry.kind!=='file'||!Number.isSafeInteger(i)||i<0||i>=at||key!==pieceName(i))
            throw Error('Unexpected recording part.');
    }
    const file=new File(pieces,name,{type});
    if(file.size!==length)throw Error('Joined recording length changed.');
    return {file,ignored,parts:count};
}

export const stopReasons=Object.freeze(['manual','reserve','input','quota-unknown']);
export const knownStopReason=reason=>stopReasons.includes(reason);

// A crash can leave the entry present before the receipt write closes.
// Distinguish a missing entry, an incomplete byte sequence and completed JSON.
// Only the worker can verify an incomplete prefix against the actual journal.
export async function sealState(dir){
    let entry;
    try{entry=await dir.getFileHandle('sealed.json')}
    catch(e){if(e.name==='NotFoundError')return {text:null,complete:false};throw e}
    const file=await entry.getFile();
    if(file.size>1024)throw Error('Invalid recording receipt.');
    const text=await file.text();
    if(text.length!==file.size||/[^ -~]/.test(text))throw Error('Invalid receipt encoding.');
    try{JSON.parse(text);return {text,complete:true}}
    catch{return {text,complete:false}}
}

export function serializeSeal(id,name,size,count,type,partBytes,root,stopReason){
    return JSON.stringify({v:5,id,name,size,count,type,partBytes,root,stopReason});
}

// The receipt is a local integrity check, not a statement of authorship.
export async function readSeal(dir,id){
    const marker=await (await dir.getFileHandle('sealed.json')).getFile();
    if(marker.size>1024)throw Error('Invalid recording receipt.');
    const proof=JSON.parse(await marker.text());
    const {name,type,size,count,root}=proof;
    // v4 contains the same byte evidence, but does not describe how recording ended.
    const validStop=proof.v===5 ? knownStopReason(proof.stopReason) :
        proof.v===4 && !Object.hasOwn(proof,'stopReason');
    if(!validStop || proof.id!==id || !/^videobench-recording-[0-9a-f-]{36}$/.test(id) ||
       !Number.isSafeInteger(count)||count<=0||!Number.isSafeInteger(size)||size<count||
       !/^(screen|camera)-[0-9]{13}\.(mp4|webm)$/.test(name)||type!=='video/'+name.split('.').at(-1)||
       typeof root!=='string'||!/^[0-9a-f]{64}$/.test(root))
        throw Error('Unknown or incomplete recording receipt.');
    partLength(proof.partBytes);
    return proof;
}


// Read at most two journal slots per interrupted take. A listed checkpoint
// describes the recording. Only the worker checks its actual media bytes.
export const journalName='rolling-v2.idx',slotSize=4096;
export async function checkpointDigest(bytes){
    const raw=new Uint8Array(await crypto.subtle.digest('SHA-256',bytes));
    return Array.from(raw,x=>x.toString(16).padStart(2,'0')).join('');
}
export async function checkpointRows(bytes,target){
    const check=(ok,message)=>{if(!ok)throw Error(message)};
    check(bytes.length>=slotSize&&bytes.length<=2*slotSize,'No usable checkpoints.');
    const decode=new TextDecoder('utf-8',{fatal:true}),rows=[];
    for(let i=0;i<2;i++){
        const record=bytes.subarray(i*slotSize,(i+1)*slotSize);
        if(record.length!==slotSize)continue;
        const body=record.subarray(64);
        const expected=new TextEncoder().encode(await checkpointDigest(body));
        if(expected.some((x,n)=>x!==record[n]))continue; // torn update
        const row=JSON.parse(decode.decode(body));
        check(row.v===3&&partLength(row.partBytes)&&row.id===target&&/^(camera|screen)-[0-9]{13}\.mp4$/.test(row.filename)&&
            Number.isSafeInteger(row.seq)&&row.seq>=0&&row.seq<Number.MAX_SAFE_INTEGER&&row.seq%2===i&&
            Number.isSafeInteger(row.start)&&row.start>=row.seq&&(!row.seq?row.start===0:true)&&
            Number.isSafeInteger(row.end)&&row.end>row.start&&row.end-row.start<=32*1048576&&
            /^[0-9a-f]{64}$/.test(row.root),'Invalid interrupted MP4 checkpoint.');
        rows.push(row);
    }
    check(rows.length,'No intact checkpoint.');
    rows.sort((a,b)=>a.seq-b.seq);
    const latest=rows.at(-1);
    if(rows.length===2)check(rows[0].seq+1===latest.seq&&rows[0].filename===latest.filename&&
        rows[0].partBytes===latest.partBytes&&rows[0].end===latest.start,'Inconsistent checkpoints.');
    return rows;
}
