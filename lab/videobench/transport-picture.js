// SPDX-License-Identifier: LGPL-2.1-or-later
// Inspect one picture from an already verified local recording. Packet order
// drives the decoder, original PTS selects the frame. Never seek by frame rate.
import {decodeWindow} from './engine/avc-clock.js?v=beta10';

const packet=188, wrap=2**33, mib=1024*1024;
const active=new WeakMap();
function check(ok,reason='Incomplete or unsupported AVC access unit.') {
    if (!ok) throw new Error(reason);
}

function anchors(deck,id) {
    const valid=ok=>check(ok,'The recording needs unique picture timestamps and packet anchors.');
    valid(Array.isArray(deck.frames) && deck.frames.length<=4096 &&
        Number.isInteger(id) && id>=0 && id<deck.frames.length &&
        Number.isInteger(deck.pid) && deck.pid>0 && deck.pid<8191);
    const packets=new Set(), times=new Set();
    let elapsed=0, prior;
    const rows=deck.frames.map(([pts,index,offset,raw,dts,status],picture)=>{
        valid(status==='Packet' && Number.isSafeInteger(pts) && ((pts%wrap)+wrap)%wrap===raw &&
            Number.isSafeInteger(index) && offset===packet*index && offset>=0 && offset<deck.bytes &&
            !packets.has(index) && !times.has(raw));
        if (picture) {
            const step=(raw+wrap-prior)%wrap;
            valid(step>0 && step<wrap/2);
            elapsed+=step;
        }
        prior=raw;
        packets.add(index);
        times.add(raw);
        return {picture,offset,raw,dts,us:Math.round(elapsed*100/9)};
    });
    return rows.sort((a,b)=>a.offset-b.offset);
}

function timestamp(bytes,i,prefix) {
    check(bytes[i]>>4===prefix && (bytes[i]&bytes[i+2]&bytes[i+4]&1)===1,'Invalid PES clock markers.');
    return ((bytes[i]>>1)&7)*2**30 + bytes[i+1]*2**22 + (bytes[i+2]>>1)*32768 +
        bytes[i+3]*128 + (bytes[i+4]>>1);
}

// Walk backwards from the requested PES to the nearest independent picture.
// Continuity is checked both within each PES and at joins between them.
function unpack(bytes,pid,row,nextCC) {
    const data=new Uint8Array(bytes.length);
    let firstCC, cc, size=0;
    for (let i=0;i<bytes.length;i+=packet) {
        const b=bytes.subarray(i,i+packet);
        check(b.length===packet && b[0]===0x47,'Invalid TS packet boundary.');
        const selected=((b[1]&31)*256+b[2])===pid;
        check(i || selected,'The video PID does not match the picture anchor.');
        if (!selected) continue;
        const flags=b[3], hasPayload=!!(flags&16), hasAdaptation=!!(flags&32);
        check(!(b[1]&128) && !(flags&192) && (hasPayload || hasAdaptation) &&
            !!(b[1]&64)===(i===0),'Damaged, encrypted or unexpected TS packet.');
        const start=hasAdaptation ? b[4]+5 : 4;
        check((hasPayload ? start<packet : start===packet) &&
            !(hasAdaptation && b[4] && (b[5]&128)),'Invalid adaptation field or discontinuity.');
        if (!hasPayload) { check(i && (flags&15)===cc); continue; }
        firstCC??=flags&15;
        check(cc===undefined || (flags&15)===((cc+1)&15),'Video packet continuity gap.');
        cc=flags&15;
        data.set(b.subarray(start),size);
        size+=packet-start;
    }
    check(cc!==undefined && (nextCC===undefined || nextCC===((cc+1)&15)),'Video packet continuity gap.');
    const length=data[4]*256+data[5], dts=data[7]===0xc0, header=dts?19:14;
    check(size>header && size<=4*mib && data[0]===0 && data[1]===0 && data[2]===1 &&
        (data[3]&240)===0xe0 && (!length || length===size-6) && (data[6]&240)===128 &&
        (dts || data[7]===0x80) && data[8]===header-9,'Unsupported video PES header or size.');
    check(timestamp(data,9,dts?3:2)===row.raw && (dts?timestamp(data,14,1):null)===row.dts,
        'PES timestamp does not match the report.');
    return {firstCC,data:data.subarray(header,size)};
}

// Read just the supported progressive 8-bit 4:2:0 SPS geometry. WebCodecs
// independently verifies the decoded visible rectangle in decodeWindow.
function configuration(sps) {
    const reason='Use progressive 8-bit 4:2:0 AVC up to 1080p.';
    check(sps.length>=5 && sps.length<=65535 && [66,77,100].includes(sps[1]),reason);
    const codec='avc1.'+Array.from(sps.subarray(1,4),b=>b.toString(16).padStart(2,'0')).join('');
    const bytes=[];
    for (let i=4;i<sps.length;i++) {
        if (sps[i]===3 && sps[i-1]===0 && sps[i-2]===0) continue;
        bytes.push(sps[i]);
    }
    let pos=0;
    function bit() {
        check(pos<bytes.length*8,reason);
        return (bytes[pos>>3] >> (7-(pos++&7)))&1;
    }
    function ue() {
        let n=0, value=1;
        while (!bit()) check(++n<=31,reason);
        while (n-->0) value=2*value+bit();
        return value-1;
    }
    ue(); // SPS id
    if (sps[1]===100) check(ue()===1 && ue()===0 && ue()===0 && !bit() && !bit(),reason);
    ue(); // log2_max_frame_num_minus4
    const order=ue();
    check(order===0 || order===2,reason);
    if (!order) ue();
    check(ue()<=16 && !bit(),reason); // reference count, gaps flag
    const w=(ue()+1)*16, h=(ue()+1)*16;
    check(w<=1920 && h<=1920 && w*h<=1920*1088 && bit()===1,reason);
    bit(); // direct_8x8_inference_flag
    const [left,right,top,bottom]=bit()?[ue(),ue(),ue(),ue()]:[0,0,0,0];
    const codedWidth=w-2*(left+right), codedHeight=h-2*(top+bottom);
    check(codedWidth>0 && codedHeight>0 && codedWidth*codedHeight<=1920*1080,reason);
    return {codec,codedWidth,codedHeight};
}

function accessUnit(data) {
    const starts=[];
    for (let i=2;i<data.length;i++) {
        if (data[i]===1 && !data[i-1] && !data[i-2]) {
            check(starts.length<64);
            starts.push(i+1);
        }
    }
    check(starts.length>=2 && (starts[0]===3 || (starts[0]===4 && !data[0])) &&
        data[starts[0]]===9,'Expected an AVC picture with an access unit delimiter.');
    let sps, pps=false, key=false;
    for (const [i,start] of starts.entries()) {
        let end=i+1<starts.length ? starts[i+1]-3 : data.length;
        while (end>start && !data[end-1]) end--;
        const nal=data.subarray(start,end), type=nal[0]&31;
        check(nal.length>1 && !(nal[0]&128));
        if (!i) check(nal.length===2 && (nal[1]&31)===16);
        else if (i===starts.length-1) {
            check((type===1 || type===5) && (nal[1]&128)); // single slice starting at macroblock 0
            key=type===5;
        } else if (type===7) { check(!sps); sps=nal; }
        else if (type===8) { check(sps && !pps); pps=true; }
        else check(type===6); // SEI
    }
    check(key===!!sps && key===pps,'An IDR needs its own AVC parameter sets.');
    return key ? configuration(sps) : null;
}

export async function readPictureWindow(file,deck,id,signal) {
    signal?.throwIfAborted();
    check(file instanceof Blob && file.size===deck.bytes && file.size<=256*mib && file.size%packet===0,
        'Select the verified local TS recording.');
    const order=anchors(deck,id), last=order.findIndex(r=>r.picture===id);
    const end=order[last+1]?.offset??file.size, parts=[];
    let nextCC;
    for (let i=last;i>=0 && last-i<120;i--) {
        const row=order[i];
        check(end-row.offset<=16*mib,'AVC picture window exceeds 16 MiB.');
        const boundary=order[i+1]?.offset??file.size;
        // A zero-length AVC PES relies on the next PUSI or EOF for its end.
        // Verify the next boundary rather than trusting an offset that could
        // cut an otherwise valid picture short.
        const tail=i===last && end<file.size ? 4 : 0;
        const bytes=new Uint8Array(await file.slice(row.offset,boundary+tail).arrayBuffer());
        signal?.throwIfAborted();
        check(bytes.byteLength===boundary-row.offset+tail);
        if (tail) {
            const [sync,hi,lo,flags]=bytes.subarray(-4);
            check(sync===0x47 && (hi&192)===64 && ((hi&31)*256+lo)===deck.pid &&
                (flags&208)===16,'Missing PES boundary after picture.');
            nextCC=flags&15;
        }
        const {firstCC,data}=unpack(bytes.subarray(0,bytes.length-tail),deck.pid,row,nextCC);
        nextCC=firstCC;
        const config=accessUnit(data);
        parts.push(data);
        if (!config) continue;
        const inside=n=>n>=row.offset/packet && n<end/packet;
        check(!deck.transport?.events.some(([n,pid])=>pid===deck.pid && inside(n)) &&
            !deck.transport?.tables.some(([n,kind])=>kind!=='Initial' && inside(n)),
            'A transport discontinuity crosses the picture window.');
        const rows=order.slice(i,last+1);
        parts.reverse();
        let offset=0;
        rows.forEach((r,j)=>{
            r.offset=offset;
            r.size=parts[j].length;
            r.key=j===0;
            offset+=r.size;
        });
        return {source:new Blob(parts),track:{config,rows},us:order[last].us};
    }
    throw new Error('No independent AVC picture within 120 pictures.');
}

export async function drawTransportPicture(file,deck,id,canvas,signal) {
    signal?.throwIfAborted();
    check(globalThis.VideoDecoder && globalThis.EncodedVideoChunk,'WebCodecs video decoding is unavailable.');
    active.get(canvas)?.abort();
    const controller=new AbortController(), job=controller.signal;
    active.set(canvas,controller);
    const abort=()=>controller.abort(signal.reason);
    signal?.addEventListener('abort',abort,{once:true});
    const timer=setTimeout(()=>controller.abort(Error('Picture preview timed out.')),15000);
    let picture, interrupt;
    try {
        const cancel=new Promise((_,reject)=>{
            interrupt=()=>reject(job.reason);
            job.addEventListener('abort',interrupt,{once:true});
        });
        const {source,track,us}=await Promise.race([readPictureWindow(file,deck,id,job),cancel]);
        await decodeWindow(source,track,us,us+1,frame=>{picture=frame.clone();},job);
        job.throwIfAborted();
        check(picture?.timestamp===us && active.get(canvas)===controller,'Picture is no longer selected.');
        const context=canvas.getContext('2d');
        check(context,'Picture canvas unavailable.');
        canvas.width=picture.displayWidth;
        canvas.height=picture.displayHeight;
        context.drawImage(picture,0,0);
        return true;
    } finally {
        picture?.close();
        clearTimeout(timer);
        signal?.removeEventListener('abort',abort);
        job.removeEventListener('abort',interrupt);
        if (active.get(canvas)===controller) active.delete(canvas);
    }
}
