// SPDX-License-Identifier: LGPL-2.1-or-later
// Inspect one picture from an already verified local recording. Packet order
// drives the decoder, original PTS selects the frame. Never seek by frame rate.
import {decodeWindow} from './engine/avc-clock.js?v=studio1815';

const packet=188, wrap=2**33, mib=1024*1024;
const active=new WeakMap();
function check(ok,reason='Incomplete or unsupported AVC access unit.') {
    if (!ok) throw new Error(reason);
}

// bytes covers the entire hashed recording. A short final packet is never
// addressable, and must be declared explicitly by the transport reader.
export function packetCount(deck) {
    const {bytes,tail_bytes:tail}=deck;
    if (!Number.isSafeInteger(bytes) || bytes<packet || bytes>256*mib) return 0;
    const remainder=bytes%packet;
    if (remainder ? tail!==remainder : tail!==undefined) return 0;
    return Math.floor(bytes/packet);
}

function anchors(deck,id,limit) {
    const valid=ok=>check(ok,'The recording needs unique picture timestamps and packet anchors.');
    valid(Array.isArray(deck.frames) && deck.frames.length<=4096 &&
        Number.isInteger(id) && id>=0 && id<deck.frames.length &&
        Number.isInteger(deck.pid) && deck.pid>0 && deck.pid<8191);
    const packets=new Set(), times=new Set();
    let elapsed=0, prior;
    const rows=deck.frames.map(([pts,index,offset,raw,dts,status],picture)=>{
        valid(status==='Packet' && Number.isSafeInteger(pts) && ((pts%wrap)+wrap)%wrap===raw &&
            Number.isSafeInteger(index) && offset===packet*index && offset>=0 && offset<limit &&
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

function timestamp(bytes,i,prefix,validate=check) {
    validate(bytes[i]>>4===prefix && (bytes[i]&bytes[i+2]&bytes[i+4]&1)===1,'Invalid PES clock markers.');
    return ((bytes[i]>>1)&7)*2**30 + bytes[i+1]*2**22 + (bytes[i+2]>>1)*32768 +
        bytes[i+3]*128 + (bytes[i+4]>>1);
}

function flaggedAudioPTS(a,offset) {
    // Only use a clear audio PES header on the flagged packet itself.
    if ((a[1]&192)!==64 || (a[3]&208)!==16 || offset+14>packet ||
        word(a,offset) || a[offset+2]!==1 || (a[offset+3]&224)!==192 ||
        (a[offset+6]&192)!==128) return null;
    const prefix=a[offset+7]>>6, header=a[offset+8], pts=offset+9;
    if (prefix<2 || header<(prefix===3?10:5) || pts+header>packet || word(a,offset+4)<=3+header ||
        a[pts]>>4!==prefix || !(a[pts]&a[pts+2]&a[pts+4]&1)) return null;
    return timestamp(a,pts,prefix);
}

// A report anchor must identify the selected video's actual PES timestamp.
export function matchesPicturePTS(bytes,pid,frame) {
    const [,,offset,pts,dts]=frame;
    const a=bytes.subarray(offset,offset+packet);
    const start=a[3]&32?5+a[4]:4, end=start+(dts===null?14:19);
    if (a[0]!==0x47 || (a[1]&0xc0)!==0x40 || (word(a,1)&8191)!==pid ||
        (a[3]&0xd0)!==0x10 || end>packet || word(a,start)!==0 || a[start+2]!==1 ||
        (a[start+3]&0xf0)!==0xe0 || (a[start+6]&0xc0)!==0x80 ||
        (a[start+7]&0xc0)!==(dts===null?0x80:0xc0) ||
        a[start+8]<end-start-9 || start+9+a[start+8]>packet) return false;
    try {
        return timestamp(a,start+9,dts===null?2:3)===pts &&
            (dts===null || timestamp(a,start+14,1)===dts);
    } catch { return false; }
}

function pcrTicks(a) {
    const ext=word(a,10)&511;
    if (a[4]<7 || (a[10]&126)!==126 || ext>=300) return null;
    return ((word(a,6)*65536+word(a,8))*2+(a[10]>>7))*300+ext;
}

export function matchesPCR(bytes,[packetIndex,pid,ticks]) {
    const a=bytes.subarray(packetIndex*packet,(packetIndex+1)*packet);
    return a[0]===0x47 && !(a[1]&128) && (word(a,1)&8191)===pid &&
        (a[3]&32)!==0 && (a[5]&16)!==0 && pcrTicks(a)===ticks;
}

// Walk backwards from the requested PES to the nearest independent picture.
// Continuity is checked both within each PES and at joins between them.
function unpack(bytes,pid,row,nextCC,locations) {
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
        locations?.push([size,i+start]);
        data.set(b.subarray(start),size);
        size+=packet-start;
    }
    check(cc!==undefined && (nextCC===undefined || nextCC===((cc+1)&15)),'Video packet continuity gap.');
    const length=data[4]*256+data[5], dts=data[7]===0xc0, header=dts?19:14;
    check(size>header && size<=4*mib && data[0]===0 && data[1]===0 && data[2]===1 &&
        (data[3]&240)===0xe0 && (!length || length===size-6) && (data[6]&240)===128 &&
        (dts || data[7]===0x80) && data[8]===header-9,'Unsupported video PES header or size.');
    const raw=timestamp(data,9,dts?3:2), decode=dts?timestamp(data,14,1):null;
    check(!row || (raw===row.raw && decode===row.dts),'PES timestamp does not match the report.');
    return {firstCC,data:data.subarray(header,size),raw,dts:decode,streamID:data[3],header};
}

// Only the browser writer's one-PES-per-picture AVC output qualifies.
// Check every sample in order against the exact pre-mux movie. A different
// layout can still be inspected but cannot inherit this encoder receipt.
export async function copiedVideoClock(file,movie,{config,rows},signal) {
    const map=await verifiedCopiedVideoMap(file,movie,{config,rows},signal);
    return map?.times ?? null;
}

// This proves PES positions against the supplied movie's video samples.
// The caller must verify program membership and bind the movie to the deck.
export async function verifiedCopiedVideoMap(file,movie,{config,rows},signal,pid=256) {
    try {
        signal.throwIfAborted();
        check(Number.isInteger(pid) && pid>0 && pid<8191);
        const d=config.description, n=d[6]*256+d[7], p=9+n;
        check((d[4]&3)===3 && (d[5]&31)===1 && d[p-1]===1);
        const sps=d.subarray(8,p-1), pps=d.subarray(p+2,p+2+d[p]*256+d[p+1]);
        check(sps.length && pps.length && rows.length && rows.length<=4096);
        const starts=[], times=[];
        for (let base=0;base<file.size;base+=packet*4096) {
            signal.throwIfAborted();
            const b=new Uint8Array(await file.slice(base,base+packet*4096).arrayBuffer());
            for (let i=0;i<b.length;i+=packet) {
                if (((b[i+1]&31)*256+b[i+2])!==pid || !(b[i+1]&64)) continue;
                const j=i+(b[i+3]&32?b[i+4]+5:4);
                check(j+14<=i+packet && starts.length<rows.length);
                const raw=timestamp(b,j+9,2);
                const origin=starts[0]?.raw??raw;
                check(raw-origin===Math.round(rows[starts.length].us*9/100));
                starts.push({offset:base+i,raw,dts:null});
                // The file decoder rounds absolute PTS before rebasing.
                times.push(Math.round(raw*100/9)-Math.round(origin*100/9));
            }
        }
        check(starts.length===rows.length && !(file.size%packet));
        let next;
        for (let i=rows.length-1;i>=0;i--) {
            signal.throwIfAborted();
            const {offset,size,key}=rows[i], start=starts[i], end=starts[i+1]?.offset??file.size;
            check(end-start.offset<=8*mib && size<=4*mib);
            const packets=new Uint8Array(await file.slice(start.offset,end).arrayBuffer());
            const {data,firstCC}=unpack(packets,pid,start,next);
            next=firstCC;
            const bytes=new Uint8Array(await movie.slice(offset,offset+size).arrayBuffer());
            const view=new DataView(bytes.buffer);
            let j=0, picture=false;
            function delimiter() {
                check(data[j++]===0 && data[j++]===0);
                if (data[j]===0) j++;
                check(data[j++]===1);
            }
            function same(nal) {
                delimiter();
                check(nal.every((v,k)=>data[j+k]===v));
                j+=nal.length;
            }
            delimiter();
            check(data[j++]===9 && (data[j++]&31)===16);
            for (let k=0;k<size;) {
                const length=view.getUint32(k);
                k+=4;
                check(length>0 && k+length<=size);
                const type=bytes[k]&31;
                if (type===5 && !picture) { same(sps); same(pps); }
                if (type===1 || type===5) {
                    check((type===5)===!!key);
                    picture=true;
                }
                same(bytes.subarray(k,k+length));
                k+=length;
            }
            check(picture && j===data.length);
        }
        const origin=starts[0].raw;
        return Object.freeze({times:Object.freeze(times),picturePackets:Object.freeze(starts.map(start=>
            Object.freeze([start.raw-origin,start.raw,start.offset])))});
    } catch {
        signal.throwIfAborted();
        return null;
    }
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

function accessUnit(data,onSei) {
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
        else { check(type===6); onSei?.(nal,start); }
    }
    check(key===!!sps && key===pps,'An IDR needs its own AVC parameter sets.');
    return key ? configuration(sps) : null;
}

export async function readPictureWindow(file,deck,id,signal) {
    signal?.throwIfAborted();
    const limit=packetCount(deck)*packet;
    check(file instanceof Blob && file.size===deck.bytes && limit>0,
        'Select the verified local TS recording.');
    const order=anchors(deck,id,limit), last=order.findIndex(r=>r.picture===id);
    const end=order[last+1]?.offset??limit, parts=[];
    let nextCC;
    for (let i=last;i>=0 && last-i<120;i--) {
        const row=order[i];
        check(end-row.offset<=16*mib,'AVC picture window exceeds 16 MiB.');
        const boundary=order[i+1]?.offset??limit;
        // A zero-length AVC PES relies on the next PUSI or EOF for its end.
        // Verify the next boundary rather than trusting an offset that could
        // cut an otherwise valid picture short.
        const tail=i===last && end<limit ? 4 : 0;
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

// Local transport overview. Packet position is independent of program clocks.
// Keep a single previous packet and at most one in-flight PSI section per PID.
const crcTable=Uint32Array.from({length:256},(_,byte)=>{
    let x=byte<<24;
    for (let i=0;i<8;i++) x=(x<<1) ^ (x<0 ? 0x04c11db7 : 0);
    return x;
});
function sectionCRC(data) {
    let x=-1;
    for (const b of data) x=(x<<8)^crcTable[(x>>>24)^b];
    return x;
}
const word=(a,i)=>a[i]*256+a[i+1];
const streamTypes=new Map([
    [1,['video','MPEG-1']], [2,['video','MPEG-2']], [0x10,['video','MPEG-4']],
    [0x1b,['video','H.264']], [0x24,['video','HEVC']], [0x33,['video','VVC']],
    [3,['audio','MPEG-1 audio']], [4,['audio','MPEG-2 audio']],
    [0x0f,['audio','AAC']], [0x11,['audio','AAC LATM']], [0x81,['audio','AC-3']],
    [0x87,['audio','E-AC-3']], [0x15,['data','Metadata']]
]);

function audioLanguage(value) {
    if (typeof value!=='string' || !/^[a-zA-Z]{3}$/.test(value)) return null;
    const code=value.toLowerCase();
    return ['und','mul','mis','zxx'].includes(code)?null:code;
}

function readPMT(a,end,carriers,audio) {
    // Both descriptor loops must be well formed before publishing any tracks.
    if (end<12 || a[6] || a[7]) return null;
    const streams=[], seen=new Set(), clock=word(a,8)&8191;
    let i=10, registered=false;
    function descriptors(type,pid) {
        if (i+2>end) return null;
        const stop=i+2+(word(a,i)&4095);
        if (stop>end) return null;
        i+=2;
        let description=streamTypes.get(type), cue=registered, language;
        while (i<stop) {
            if (i+2>stop || i+2+a[i+1]>stop) return null;
            // ISO 639 entries describe this elementary stream. Never infer a
            // single language from malformed or conflicting descriptors.
            if (audio && type!==null && a[i]===0x0a) {
                const length=a[i+1];
                if (!length || length%4) language=null;
                for (let j=i+2;j<i+2+length && language!==null;j+=4) {
                    const code=audioLanguage(String.fromCharCode(a[j],a[j+1],a[j+2]));
                    language=language===undefined || language===code ? code : null;
                }
            }
            // Type 0x86 alone is ambiguous. Require the CUEI registration
            // on this program or on this specific elementary stream.
            if (a[i]===5 && a[i+1]>=4 && word(a,i+2)===0x4355 && word(a,i+4)===0x4549) cue=true;
            if (type===6) {
                // The Opus registration applies to this elementary stream only.
                if (a[i]===5 && a[i+1]>=4 && word(a,i+2)===0x4f70 && word(a,i+4)===0x7573)
                    description=['audio','Opus'];
                if (a[i]===0x6a) description=['audio','AC-3'];
                if (a[i]===0x7a) description=['audio','E-AC-3'];
                if (a[i]===0x59) description=['data','DVB subtitles'];
                if (a[i]===0x56 || a[i]===0x46) {
                    description=['data','Teletext'];
                    if (carriers) {
                        const pages=[];
                        for (let j=i+2;j+5<=i+2+a[i+1];j+=5) {
                            const magazine=(a[j+3]&7)||8, tens=a[j+4]>>4, units=a[j+4]&15;
                            if (tens<10 && units<10) pages.push({page:100*magazine+10*tens+units,
                                language:String.fromCharCode(a[j],a[j+1],a[j+2]),type:a[j+3]>>3});
                        }
                        carriers.teletext.push({pid,pages});
                    }
                }
            }
            i+=2+a[i+1];
        }
        if (type===null) {
            registered=cue;
            return true;
        }
        if (type===0x86 && cue) return ['cue','SCTE-35'];
        if (audio && description?.[0]==='audio') audio.push({pid,codec:description[1],language:language??null});
        // Unidentified private PES and user-defined stream types can carry audio. Include it in the
        // omission warning without claiming it is sound or inferring a language.
        if (audio && !description && (type===6 || type>=0x80))
            audio.push({pid,codec:'Unknown private stream',language:null});
        return description || ['data','Type 0x'+type.toString(16).padStart(2,'0')];
    }
    if (!descriptors(null)) return null;
    while (i<end) {
        if (i+5>end) return null;
        const type=a[i], pid=word(a,i+1)&8191;
        if (pid<16 || pid===8191 || seen.has(pid)) return null;
        seen.add(pid);
        i+=3;
        const desc=descriptors(type,pid);
        if (!desc) return null;
        if (carriers && desc[0]==='video') carriers.videos.push({pid,type});
        streams.push({pid,kind:desc[0],codec:desc[1]});
    }
    return {pcr:clock===8191 ? null : clock,streams};
}

// A payload start can complete a previous section, then contain several new
// sections. Never guess a section boundary after a missing packet. When a
// packet index is supplied, report the section start even across packets.
function feedTable(state,a,start,pusi,accept,invalid,packetIndex) {
    const data=state.section??=new Uint8Array(1024);
    function read(stop) {
        if (!state.n && start<stop) state.firstPacket=packetIndex;
        while (start<stop && state.n<3) data[state.n++]=a[start++];
        if (state.n<3) return;
        const length=3+(word(data,1)&4095);
        if (length<12 || length>1024) {
            state.n=0;
            start=stop;
            invalid();
            return;
        }
        const count=Math.min(length-state.n,stop-start);
        data.set(a.subarray(start,start+count),state.n);
        start+=count;
        state.n+=count;
        if (state.n===length) {
            accept(state.pid,data.subarray(0,length),state.firstPacket);
            state.n=0;
        }
    }
    if (!pusi) {
        if (state.n) read(packet);
        return;
    }
    const boundary=start+1+a[start];
    if (boundary>=packet) {
        state.n=0;
        invalid();
        return;
    }
    start++;
    if (state.n) read(boundary);
    if (state.n) invalid();
    state.n=0;
    start=boundary;
    while (start<packet && a[start]!==255) read(packet);
}

export const metadataMaxBytes=8*mib;

// Read metadata in original packet order, scoped to one service.
export function scanMetadata(bytes,scan,pictureDeck=null,program=pictureDeck?.program) {
    if (!bytes || bytes.length>metadataMaxBytes || bytes.length!==scan.packets*packet ||
        scan.cc || scan.tei || scan.invalid || scan.crc ||
        scan.duplicates) return;
    const service=program==null && scan.programs.length===1 ? scan.programs[0] :
        scan.programs.find(item=>item.program===program);
    if (!service || scan.programs.some(item=>item!==service && item.pmt===service.pmt)) return;
    const pat={pid:0,n:0}, pmt={pid:service.pmt,n:0};
    const single=f=>{const list=service.streams.filter(f);return list.length===1?list[0].pid:null;};
    const video=single(t=>t.codec==='H.264'), cue=single(t=>t.kind==='cue');
    const cueClockDiscontinuity=scan.discontinuities && cue && pictureDeck?.pid===video &&
        scan.pids.some(row=>row.discontinuities && (row.pid===video || row.pid===service.pcr));
    if (scan.discontinuities && !cueClockDiscontinuity) return;
    const sections={pid:cue,n:0}, cues=[], rows=[];
    const invalid=()=>{throw Error('Incomplete metadata');};
    function table(pid,data) {
        const state=pid===0?pat:pmt;
        check(!data[6] && !data[7] && data[5]&1);
        if (!state.first) state.first=data.slice();
        else check(state.first.length===data.length && state.first.every((v,i)=>v===data[i]));
    }
    let picture=!scan.discontinuities, splice=true;
    for (let i=0;i<bytes.length;i+=packet) {
        const a=bytes.subarray(i,i+packet),pid=word(a,1)&8191;
        if (!(a[3]&16) || ![0,service.pmt,video,cue].includes(pid)) continue;
        if (a[3]&192) return;
        const start=a[3]&32?5+a[4]:4, pusi=a[1]&64;
        if (pid===0 || pid===service.pmt) {
            const state=pid===0?pat:pmt;
            if (!pusi && !state.n) return;
            if (pid && !pat.first || pusi && !state.n && a[start]!==0) return;
            feedTable(state,a,start,pusi,table,invalid);
        } else if (!pmt.first) return;
        else if (pid===cue && splice) {
            try {
                if (!sections.n && (!pusi || a[start]!==0)) invalid();
                feedTable(sections,a,start,pusi,(_,data,firstPacket)=>{
                    check(cues.length<128 && data[0]===0xfc);
                    cues.push({firstPacket,packet:i/packet,...spliceInsert(data)});
                },invalid,i/packet);
            } catch { splice=false; }
        } else if (pid===video && picture) {
            if (!pusi) { if (!rows.length) picture=false; continue; }
            try {
                check(rows.length<4096 && start+14<=packet);
                const dts=a[start+7]===192;
                rows.push({i,raw:timestamp(a,start+9,dts?3:2),dts:dts?timestamp(a,start+14,1):null});
            } catch { picture=false; }
        }
    }
    if (!pmt.first || pat.n || pmt.n) return;
    const result={};
    if (cue && splice && !sections.n && cues.length) result.cues=cues.map(({firstPacket,...observation})=>observation);
    const matchesCue=row=>row[2]===cue && cues.some(c=>c.firstPacket===row[0] && c.packet===row[1] &&
        c.kind===row[3] && c.id===row[4] && c.pts===row[7]);
    if (cueClockDiscontinuity && result.cues && pictureDeck.transport?.cues) {
        result.discontinuousCues=new Set(pictureDeck.transport.cues.filter(matchesCue));
    }
    if (picture && rows.length) {
        try {
            const selected=pictureDeck?.program===service.program && pictureDeck.pid===video;
            const sei=selected && pictureDeck.frames.length===rows.length &&
                !scan.programs.some(p=>p!==service && p.streams.some(t=>t.pid===video))
                ? pictureDeck.sei?.filter(r=>r[0]!==null && r[5]==='Avc') : null;
            const observed=sei?.length ? new Map(sei.map(r=>[r[2],new Map()])) : null;
            result.sei=avcMarkers(bytes,video,rows,observed);
            if (observed) {
                const unique=new Set(), duplicates=new Set();
                result.seiPictures=new Set();
                for (const row of sei) {
                    const [id,,byte,pes,pts,,type,size,kind]=row;
                    const key=row.join('/');
                    if (unique.has(key)) duplicates.add(key);
                    unique.add(key);
                    const picture=rows[id], frame=pictureDeck.frames[id];
                    if (frame[5]==='Packet' && frame[2]===picture.i && frame[3]===picture.raw &&
                        frame[4]===picture.dts && pes===picture.i/packet && pts===picture.raw &&
                        observed.get(byte).get([picture.i,type,size,kind].join('/'))===1)
                        result.seiPictures.add(row);
                }
                for (const row of result.seiPictures)
                    if (duplicates.has(row.join('/'))) result.seiPictures.delete(row);
            }
            // An unreadable command could cancel an earlier event.
            if (!pictureDeck && result.cues && cues.every(c=>!c.error) &&
                !scan.programs.some(p=>p!==service && p.streams.some(t=>t.pid===video || t.pid===cue))) {
                result.cueDeck={program:service.program,pid:video,frames:rows.map(({time,i,raw,dts})=>
                    [time,i/packet,i,raw,dts,'Packet'])};
            }
            if (result.cues && pictureDeck?.program===service.program && pictureDeck.pid===video &&
                pictureDeck.frames.length===rows.length) {
                const anchors=new Map(rows.map(({i,raw,dts},id)=>[raw,{i,dts,id}]));
                result.cuePictures=new Set(pictureDeck.transport.cues.filter(row=>{
                    const anchor=anchors.get(row[7]);
                    if (!anchor) return false;
                    const frame=pictureDeck.frames[anchor.id];
                    return frame[5]==='Packet' && frame[2]===anchor.i && frame[3]===row[7] &&
                        frame[4]===anchor.dts && matchesCue(row);
                }));
            }
        } catch { /* Keep cue evidence independent. */ }
    }
    return result;
}

// A failed CRC is a section observation only. Never trust its event ID.
// Restrict interpretation to timed program splice_insert, no descriptors.
function spliceInsert(a) {
    if (sectionCRC(a)) return {error:'CRC mismatch'};
    const n=word(a,11)&4095;
    if (a.length!==n+20 || (n!==15 && n!==20) || (a[1]&192) || a[3] || a[4]&254 ||
        a[13]!==5 || a[18]&128 || (a[19]&112)!==(n===20?96:64) ||
        !(a[20]&128) || word(a,14+n)) return {error:'Other or unsupported command'};
    const u32=i=>word(a,i)*65536+word(a,i+2);
    const time=i=>(a[i]&1)*2**32+u32(i+1);
    return {id:u32(14),kind:a[19]&128?'Out':'In',pts:(time(4)+time(20))%wrap};
}

function avcMarkers(bytes,pid,rows,observed) {
    // Order pictures on a continuous clock while retaining raw PES timestamps.
    const origin=rows[0].dts??rows[0].raw;
    let messages=0, last;
    for (const [i,row] of rows.entries()) {
        const clock=row.dts??row.raw;
        const decode=(clock+wrap-origin)%wrap;
        check(decode<wrap/2 && (!i || decode>last));
        last=decode;
        const offset=(row.raw+wrap-clock)%wrap;
        check(offset!==wrap/2);
        row.time=decode+(offset>wrap/2?offset-wrap:offset);
        const locations=observed ? [] : null;
        const {data,header}=unpack(bytes.subarray(row.i,rows[i+1]?.i),pid,row,undefined,locations);
        let span=0;
        const config=accessUnit(data,(nal,start)=>{
            let records;
            if (locations) {
                const index=header+start;
                while (locations[span+1]?.[0]<=index) span++;
                const [begin,byte]=locations[span];
                records=observed.get(row.i+byte+index-begin);
            }
            // Parse only the metadata RBSP. Reject a broken NAL rather than
            // reporting zero. Mirror transport/sei.rs carriage classification.
            check(nal[0]===6 && nal.length<=65536 && nal.at(-1)===128);
            const b=new Uint8Array(nal.length);
            let n=0, zeros=0, cursor=0, count=0;
            for (let j=1;j<nal.length-1;j++) {
                const c=nal[j];
                if (zeros===2 && c<=3) {
                    check(c===3 && nal[j+1]<=3);
                    zeros=0;
                    continue;
                }
                b[n++]=c;
                zeros=c?0:zeros+1;
            }
            function number() {
                let value=0;
                do { check(cursor<n); value+=b[cursor++]; } while (b[cursor-1]===255);
                return value;
            }
            check(n>0);
            while (cursor<n) {
                const type=number(),size=number();
                check(++count<=256 && cursor+size<=n);
                messages++;
                const a=b.subarray(cursor,cursor+size);
                cursor+=size;
                let kind='Other';
                if (type===4) {
                    kind='RegisteredT35';
                    if (a[0]===181 && word(a,1)===49 && word(a,3)===0x4741 &&
                        word(a,5)===0x3934 && a[7]===3 && a[8]&64) {
                        const end=10+3*(a[8]&31);
                        check(a[end]===255);
                        let flags=0;
                        for (let j=10;j<end;j+=3) {
                            check((a[j]&248)===248);
                            if (a[j]&4) flags|=a[j]&2 ? 2 : 1;
                        }
                        if (flags) {
                            row.marked=true;
                            kind=['','Cea608','Cea708','CeaMixed'][flags];
                        }
                    } else if (a.length>=8 && a[0]===181 && word(a,1)===60 && word(a,3)===1 && a[5]===4)
                        kind='Hdr10Plus';
                } else if (type===5 && size>=16) kind='Unregistered';
                else if (type===137 && size===24) kind='MasteringDisplay';
                else if (type===144 && size===4) kind='ContentLight';
                else if (type===147 && size===1) kind='AlternativeTransfer';
                if (records) {
                    const key=[row.i,type,size,kind].join('/');
                    records.set(key,(records.get(key)??0)+1);
                }
            }
        });
        if (!i) check(config);
    }
    rows.sort((a,b)=>a.time-b.time);
    check(rows.at(-1).time-rows[0].time<wrap/2 && rows.every((r,i)=>!i || r.time!==rows[i-1].time));
    const first=rows.findIndex(row=>row.marked);
    return {messages,pictures:rows.length,marked:rows.filter(r=>r.marked).length,first,
        packet:first<0?null:rows[first].i/packet,pts:rows[first]?.raw??null};
}

export const summaryMaxBytes=8192*mib;
export function createPacketMeter(size,textMaps=null,summaryOnly=false,audioPrograms=[],onContinuity) {
    // The file-only summary uses no picture decoder, byte-addressable graph,
    // language maps or per-packet order index.
    const summary=summaryOnly===true && textMaps===null;
    check(Number.isSafeInteger(size) && size>=packet && size<=(summary?summaryMaxBytes:256*mib),
        summary?'Choose a recording up to 8 GiB for the packet summary.':
        'Choose a local MPEG-TS recording up to 256 MiB.');
    const packets=Math.floor(size/packet), tail_bytes=size%packet;
    const bins=()=>Array(96).fill(0);
    const result={packets,tail_bytes,programs:[],pids:[],bins:bins(),errors:bins(),
        firstFaults:Array(96).fill(null),tailPID:null,
        cc:0,tei:0,duplicates:0,discontinuities:0,invalid:0,crc:0};
    const states=new Map(), partial=new Uint8Array(packet);
    // A per-packet PID index lets a new program select its own PCR window
    // without keeping payloads or doing work proportional to programs × packets.
    let currentPID;
    const order=summary?null:new Uint16Array(packets), windows=new Map(), versions=new WeakMap();
    const audioMaps=new WeakMap(), programsWithAudio=new Set();
    // Portable audio choices need a stable map throughout the original file.
    const verifiedMaps=audioPrograms.length ? new Map() : null;
    let barrier=0;
    let services=new Map(), tables=new Set(), transportId, pat;
    let received=0,index=0,bin=0,done=false,tracks=0,readable=false;
    function fault(kind='invalid',expected,observed) {
        barrier=index-1;
        result[kind]++;
        result.errors[bin]++;
        if (kind==='cc') onContinuity?.(index-1,currentPID,expected,observed);
        // A corrupt mux can flag every packet. Keep just the first detection
        // per graph interval, including the end packet of a split section.
        if(!result.firstFaults[bin]) {
            const event={kind,packet:index-1,pid:currentPID};
            if(kind==='cc') Object.assign(event,{expected,observed});
            result.firstFaults[bin]=event;
        }
    }
    function section(pid,a) {
        if (sectionCRC(a)) return fault('crc');
        if (a[0]!== (pid===0?0:2) || (a[1]&240)!==176 || (a[5]&192)!==192 ||
            a[6]>a[7]) return fault();
        if (!(a[5]&1)) return; // Future table.
        const id=word(a,3), end=a.length-4;
        if (pid!==0) {
            const service=services.get(id);
            if (!service || service.pmt!==pid) return;
            const carriers=textMaps && {teletext:[],videos:[]};
            const audio=[], info=readPMT(a,end,carriers,audio);
            if (!info) return fault();
            if (verifiedMaps && audioPrograms.includes(id)) {
                const signature=JSON.stringify([info,audio]);
                const previous=verifiedMaps.get(id);
                if (!previous || previous.service!==service || previous.signature && previous.signature!==signature) {
                    verifiedMaps.set(id,{changed:true});
                } else previous.signature=signature;
            }
            audioMaps.set(service,audio);
            if (audio.length) programsWithAudio.add(id);
            // The transient view of caption carriers never enters a saved
            // packet snapshot. Do not merge different uses of the same PID.
            if (textMaps) {
                const previous=textMaps.get(id);
                if (!previous) textMaps.set(id,{service,carriers});
                else if (!previous.changed && (previous.service!==service ||
                    JSON.stringify(previous.carriers)!==JSON.stringify(carriers))) previous.changed=true;
            }
            tracks+=info.streams.length-service.streams.length;
            check(tracks<=16384,'Too many elementary streams for the packet overview.');
            if (versions.get(service)!==a[5] || service.pcr!==info.pcr) barrier=index-1;
            versions.set(service,a[5]);
            Object.assign(service,info);
            return;
        }
        if ((end-8)%4) return fault();
        // Promote a PAT version only once all its numbered sections arrived.
        if (!pat || pat.id!==id || pat.version!==a[5] || pat.last!==a[7])
            pat={id,version:a[5],last:a[7],parts:new Map()};
        const previous=pat.parts.get(a[6]);
        if (previous && !verifiedMaps) return;
        const rows=[];
        for (let i=8;i<end;i+=4) {
            const program=word(a,i), pmt=word(a,i+2)&8191;
            if (!program) continue;
            if (pmt<16 || pmt===8191) return fault();
            rows.push([program,pmt]);
        }
        if (previous) {
            if (previous.length!==rows.length ||
                previous.some(([program,pmt],i)=>program!==rows[i][0] || pmt!==rows[i][1])) fault();
            return;
        }
        pat.parts.set(a[6],rows);
        if (pat.parts.size!==pat.last+1) return;
        const next=new Map(), pids=new Set(), shared=verifiedMaps && new Set();
        let count=0;
        for (const part of pat.parts.values()) for (const [program,pmt] of part) {
            if (next.has(program)) return fault();
            const old=services.get(program);
            const service=transportId===id && old?.pmt===pmt ? old :
                {program,pmt,pcr:null,streams:[]};
            next.set(program,service);
            count+=service.streams.length;
            if (shared && pids.has(pmt)) shared.add(pmt);
            pids.add(pmt);
        }
        for (const pmt of tables) if (states.has(pmt)) states.get(pmt).n=0;
        if (verifiedMaps) for (const program of audioPrograms) {
            const service=next.get(program), map=verifiedMaps.get(program);
            if (shared.has(service?.pmt)) verifiedMaps.set(program,{changed:true});
            else if (map && service!==map.service) map.changed=true;
            else if (service && !map) verifiedMaps.set(program,{service});
        }
        barrier=index-1;
        services=next;
        tables=pids;
        transportId=id;
        tracks=count;
    }
    function reset(s) {
        s.n=0;
        s.last=null;
        s.clock=null;
        s.copy=false;
    }
    function inspect(a) {
        check(a[0]===0x47,'Expected aligned 188-byte MPEG-TS packets.');
        bin=Math.floor(index++*96/packets);
        result.bins[bin]++;
        const pid=word(a,1)&8191;
        currentPID=pid;
        if(order)order[index-1]=pid;
        let s=states.get(pid);
        if (!s) {
            const row={pid,packets:0,cc:0,tei:0,duplicates:0,discontinuities:0,
                bins:bins(),pcr:Array(96).fill(null)};
            s={pid,row,n:0,last:null,clock:null,copy:false,previous:new Uint8Array(packet)};
            states.set(pid,s);
            result.pids.push(row);
        }
        const row=s.row;
        row.packets++;
        row.bins[bin]++;
        if (a[1]&128) {
            row.tei++;
            fault('tei');
            reset(s);
            return;
        }
        const cc=a[3]&15, payload=a[3]&16, adapted=a[3]&32;
        const offset=adapted ? 5+a[4] : 4;
        if (payload ? offset>=packet : offset!==packet) {
            fault();
            reset(s);
            return;
        }
        readable=true;
        if (pid===8191) return;
        const flags=adapted && a[4] ? a[5] : 0;
        // A duplicate may carry a refreshed PCR. Account for that sample
        // without feeding the repeated payload back into section assembly.
        let duplicate=false, refreshed=false;
        if (payload && cc===s.last && s.copy) {
            duplicate=true;
            for (let i=0;i<packet;i++) {
                if (s.previous[i]===a[i]) continue;
                if ((flags&16) && a[4]>=7 && i>=6 && i<12) refreshed=true;
                else { duplicate=false; break; }
            }
        }
        if (duplicate) {
            row.duplicates++;
            result.duplicates++;
            s.copy=false; // Only one consecutive duplicate is permitted.
            if (!refreshed) return;
        } else if (flags&128) {
            barrier=index-1;
            row.discontinuities++;
            result.discontinuities++;
            reset(s);
        } else if (s.last!==null && cc!==((s.last+Number(!!payload))&15)) {
            row.cc++;
            fault('cc',(s.last+Number(!!payload))&15,cc);
            reset(s);
        }
        s.last=cc;
        s.copy=!!payload && !duplicate;
        if (payload) s.previous.set(a);
        if (flags&16) {
            const ticks=pcrTicks(a);
            if (ticks===null) {
                s.clock=null;
                fault();
            } else {
                const step=s.clock===null ? null : ticks-s.clock;
                const delta=step<0 ? step+wrap*300 : step;
                // Keep long forward gaps on the graph, but never bridge one
                // in a rate. Accept short wraps on the 33-bit base clock.
                if (step!==null && (step>=0 || delta<=2700000))
                    row.pcr[bin]=Math.max(row.pcr[bin]??0,delta/27000);
                if (!delta || delta>2700000 || s.run.first<barrier)
                    s.run={first:index-1,last:index-1,ticks:0,samples:1};
                else {
                    s.run.samples++;
                    s.run.ticks+=delta;
                    s.run.last=index-1;
                }
                s.clock=ticks;
            }
        }
        if (!duplicate && payload && (pid===0 || tables.has(pid))) {
            if (a[3]&192) s.n=0;
            else feedTable(s,a,offset,a[1]&64,section,fault);
        }
    }
    function stableProgram(program) {
        const map=verifiedMaps?.get(program);
        return !!map?.signature && !map.changed && !result.crc && !result.invalid;
    }
    return {
        stableProgram,
        push(chunk) {
            check(!done && chunk instanceof Uint8Array && received+chunk.length<=size,
                'Unexpected transport data or file size.');
            let start=0;
            const buffered=received%packet;
            received+=chunk.length;
            if (buffered) {
                start=Math.min(packet-buffered,chunk.length);
                partial.set(chunk.subarray(0,start),buffered);
                if (buffered+start===packet) inspect(partial);
            }
            while (start+packet<=chunk.length) {
                inspect(chunk.subarray(start,start+packet));
                start+=packet;
            }
            if (start<chunk.length) partial.set(chunk.subarray(start));
        },
        finish() {
            check(!done && received===size && index===packets,'The transport recording is incomplete.');
            done=true;
            // Keep the observed tail length even when its header is unreadable.
            if(tail_bytes>=3 && partial[0]===0x47) result.tailPID=word(partial,1)&8191;
            check(readable,'No readable transport packets.');
            result.programs=[...services.values()].sort((a,b)=>a.program-b.program);
            result.pids.sort((a,b)=>a.pid-b.pid);
            for (const service of result.programs) {
                const run=states.get(service.pcr)?.run;
                if (run && run.first>=barrier && run.samples>=3) windows.set(service.program,run);
            }
            // Retain the program lookup for audio selection, but release the
            // transient packet and section assembly state.
            states.clear();
            tables.clear();
            pat=null;
            return result;
        },
        // The last valid PMT is a picker hint only. The copy reader below
        // rechecks the original file and requires stable tables throughout.
        audioTracks(program,stable=false) {
            if (stable && !stableProgram(program)) return undefined;
            const tracks=audioMaps.get(services.get(program))??[];
            // An empty picker bypasses AAC selection. Only treat the program
            // as video only if no earlier valid PMT advertised possible audio.
            if (!tracks.length && services.has(program) && programsWithAudio.has(program)) return undefined;
            return tracks.map(track=>({...track}));
        },
        rates(program) {
            if(!order)return null;
            const run=windows.get(program);
            if (!run) return null;
            const {first,last,ticks}=run;
            const counts=new Uint32Array(8192);
            // The first timestamp marks the start boundary. Count (first, last].
            for (let i=first+1;i<=last;i++) counts[order[i]]++;
            const factor=packet*8*27000000/ticks;
            if (!Number.isSafeInteger(Math.round((last-first)*factor))) return null;
            return {...run,counts,bps:pid=>counts[pid]*factor};
        }
    };
}

// A bounded PES declares how many bytes follow its first six bytes.
// Measure only that case and only across readable packets of the selected PID.
export function incompleteVideoPES(bytes,pid,faults) {
    const findings=new Map();
    let pending=[], pes=null;
    function finish() {
        if (pes && pes.size<pes.length) {
            for (const [at,counters] of pes.events)
                findings.set(at,{...counters,packet:pes.packet,size:pes.size,length:pes.length});
        }
    }
    for (let i=0;i+packet<=bytes.length;i+=packet) {
        if (bytes[i]!==0x47) return new Map();
        if (((bytes[i+1]&31)*256+bytes[i+2])!==pid) continue;
        const at=i/packet, flags=bytes[i+3], payload=flags&16;
        const start=i+(flags&32?5+bytes[i+4]:4), end=i+packet;
        const pusi=bytes[i+1]&64, damaged=(bytes[i+1]&128) || (flags&192) ||
            (payload?start>=end:start!==end) || (flags&32 && bytes[i+4] && bytes[i+5]&128);
        if (damaged) { pes=null; pending=[]; continue; }
        const counters=faults.get(at);
        if (pusi && payload) {
            finish();
            if (counters) pending.push([at,counters]);
            const length=end-start>=6?word(bytes,start+4):0;
            pes=length && bytes[start]===0 && bytes[start+1]===0 &&
                bytes[start+2]===1 && (bytes[start+3]&240)===0xe0 ?
                {packet:at,size:end-start-6,length,events:pending}:null;
            pending=[];
        } else {
            if (counters) { pending.push([at,counters]); pes=null; }
            if (pes && payload) pes.size+=end-start;
        }
    }
    finish();
    return findings;
}

// Reuse the scanner's PSI assembler and MPEG-2 CRC. Re-read this File rather
// than trusting the last program map seen by the meter. This is a video-only
// decoder input. Packet positions in the meter refer to the untouched source.
// Optional selected-stream byte offsets must be verified video PES starts. The
// bounded result only translates packet locations; it does not identify frames.
export async function selectTransportVideo(file, program, pid, signal, pesOffsets) {
    return readSelectedTransport(file,program,pid,signal,pesOffsets);
}

async function readSelectedTransport(file,program,pid,signal,pesOffsets,evidence=false,singleVideoInput=false) {
    signal?.throwIfAborted();
    const validPID=n=>Number.isInteger(n) && n>=16 && n<=8190;
    check(file instanceof File && file.size>=3*packet && file.size<=256*mib,
        'Choose a 188-byte MPEG-TS recording up to 256 MiB.');
    check(Number.isInteger(program) && program>=1 && program<=65535 && validPID(pid),
        'Choose a program and a video PID.');
    check(pesOffsets===undefined || Array.isArray(pesOffsets) && pesOffsets.length<=4096 &&
        pesOffsets.every(n=>Number.isSafeInteger(n) && n>=0 && n%packet===0) &&
        new Set(pesOffsets).size===pesOffsets.length,'Invalid selected PES offsets.');
    const requested=new Set(pesOffsets || []), positions=new Map();
    const starts=[];
    const invalid=()=>{throw Error('Incomplete, damaged or unsupported program tables.');};
    const pat={pid:0,n:0,out:0}, video={pid};
    const audioPIDs=new Set();
    const selectedAudio=new Set();
    let audioDiscontinuity=null;
    let pmt, pcr, type, lastPCR, pictures=0, clocks=0, skippedPackets=0, omittedSEI=0;
    const chunkSize=2048*packet, parts=[];
    const buffer=new Uint8Array(chunkSize);
    let used=0, size=0;
    function emit(a) {
        size+=packet;
        check(size<=256*mib,'Selected stream exceeds 256 MiB.');
        if (used===chunkSize) {
            parts.push(new Blob([buffer]));
            used=0;
        }
        buffer.set(a,used);
        used+=packet;
    }
    // Keep the original table IDs, versions, PCR, selected ES descriptors
    // and program descriptors. Recalculate section_length, CRC and table CCs.
    function rewrite(state,a,head,first,end) {
        const bytes=new Uint8Array(head+end-first+4);
        bytes.set(a.subarray(0,head));
        bytes.set(a.subarray(first,end),head);
        const view=new DataView(bytes.buffer);
        view.setUint16(1,0xb000 | (bytes.length-3));
        view.setUint32(bytes.length-4,sectionCRC(bytes.subarray(0,-4)));
        state.bytes=bytes;
        state.original=a.slice();
    }
    function table(id,a) {
        const state=id===0 ? pat : pmt;
        if (sectionCRC(a) || a[0]!== (id===0?0:2) || (a[1]&240)!==176 ||
            (a[5]&193)!==193 || a[6] || a[7]) invalid();
        if (state.original) {
            check(state.original.length===a.length && state.original.every((v,i)=>v===a[i]),
                'Program tables changed. Choose a recording with one stable program map.');
        } else if (id===0) {
            const end=a.length-4, seen=new Set();
            if ((end-8)%4 || (singleVideoInput && (end!==12 || pid<32))) invalid();
            for (let i=8;i<end;i+=4) {
                const service=word(a,i), index=word(a,i+2)&8191;
                if (!validPID(index) || seen.has(service) || index===pid) invalid();
                seen.add(service);
                if (service!==program) continue;
                if (singleVideoInput && index<32) invalid();
                pmt={pid:index,n:0,out:0};
                rewrite(state,a,8,i,i+4);
            }
            check(pmt,'Selected program is absent from the recording.');
        } else {
            const end=a.length-4, map=readPMT(a,end);
            if (!map || word(a,3)!==program || !validPID(map.pcr) || map.pcr===id) invalid();
            pcr=map.pcr;
            for (const stream of map.streams) {
                if (evidence && stream.kind==='audio') selectedAudio.add(stream.pid);
            }
            const head=12+(word(a,10)&4095);
            for (let i=head;i<end;) {
                const next=i+5+(word(a,i+3)&4095);
                const streamPID=word(a,i+1)&8191;
                if (streamPID===pid) {
                    type=a[i];
                    check([1,2,0x10,0x1b,0x24].includes(a[i]),
                        'Choose MPEG-1, MPEG-2, MPEG-4, H.264 or HEVC video.');
                    rewrite(state,a,head,i,next);
                } else if (singleVideoInput) {
                    // Only explicitly typed MPEG audio and ADTS AAC can
                    // accompany the sole video on this direct decoder input.
                    check(validPID(streamPID) && streamPID>=32 && streamPID!==id &&
                        [0x03,0x04,0x0f].includes(a[i]),'Ambiguous direct TS input.');
                    audioPIDs.add(streamPID);
                }
                i=next;
            }
            check(state.bytes,'Selected video PID is absent from this program.');
        }
        if (evidence) return;
        for (let i=0;i<state.bytes.length;) {
            const b=new Uint8Array(packet).fill(255);
            b.set([0x47,(i?0:64)|(id>>8),id,0x10|(state.out++&15),0]);
            const offset=i?4:5;
            b.set(state.bytes.subarray(i,i+packet-offset),offset);
            emit(b);
            i+=packet-offset;
        }
    }
    // A live recording can begin in the middle of a GOP. Wait for a
    // signalled access point or sequence header, then let the strict decoder
    // decide whether that sequence is complete. Never retry after corruption.
    function accessPoint(a,offset) {
        for (let i=offset;i+3<packet;i++) {
            if (a[i] || a[i+1] || a[i+2]!==1) continue;
            const code=a[i+3];
            if (type===0x1b && (code&31)===9 || type===0x24 && (code>>1&63)===35) continue;
            if (type===0x1b) return (code&31)===7;
            if (type===0x24) return (code>>1&63)===32;
            if (type===0x10) return code===0xb0 || (code&240)===32;
            return code===0xb3;
        }
        return false;
    }
    // FFmpeg's strict ATSC parser rejects the empty GA94 type 6 bar-data
    // message. Only replace a complete, isolated AVC SEI NAL with zero bar
    // flags, all reserved bits set and an immediate rbsp stop bit. Require
    // the following start code in this same packet. Leave mixed messages,
    // captions, timing SEI, picture NALs and PES headers unchanged.
    const emptyBars=[6,4,9,0xb5,0,0x31,0x47,0x41,0x39,0x34,6,15,128];
    function decoderSEI(a,offset) {
        for (let i=offset;i+19<=packet;i++) {
            if (a[i] || a[i+1] || a[i+2]!==1) continue;
            const n=i+3, kind=a[n]&31;
            if (kind<6) return;
            if (kind!==6 || !emptyBars.every((v,k)=>a[n+k]===v)) continue;
            const next=n+emptyBars.length;
            if (a[next] || a[next+1] || !(a[next+2]===1 || (!a[next+2] && a[next+3]===1))) continue;
            a[n+1]=3; // filler_payload of the same size
            a.fill(255,n+3,n+12);
            omittedSEI++;
        }
    }
    const sequenceHeader=[0,0,1,0xb3];
    async function splitSequenceHeader(matched,bytes,next,base,end) {
        // A short first MPEG-2 PES payload can split the sequence start code.
        // Look through interleaved packets without moving or rewriting them.
        for (;;) {
            for (; next<bytes.length; next+=packet) {
                const a=bytes.subarray(next,next+packet);
                if ((word(a,1)&8191)!==pid || !(a[3]&16)) continue;
                const at=a[3]&32?5+a[4]:4;
                if ((a[1]&64) || at>=packet) return false;
                for (let i=at;i<packet;i++) {
                    if (a[i]!==sequenceHeader[matched++]) return false;
                    if (matched===sequenceHeader.length) return true;
                }
            }
            base+=bytes.length;
            if (base>=end) return false;
            bytes=new Uint8Array(await file.slice(base,Math.min(end,base+chunkSize)).arrayBuffer());
            signal?.throwIfAborted();
            check(bytes.length===Math.min(end-base,chunkSize),'The recording changed. Choose it again.');
            next=0;
        }
    }
    function inspect(a,originalOffset) {
        check(a[0]===0x47,'Expected aligned 188-byte MPEG-TS packets.');
        const id=word(a,1)&8191;
        if (!audioDiscontinuity && selectedAudio.has(id) && (a[3]&32) && a[4] && (a[5]&128)) {
            audioDiscontinuity={pid:id,packet:(originalOffset-head)/packet,pts:flaggedAudioPTS(a,5+a[4])};
        }
        const state=id===pid ? video : id===0 ? pat : id===pmt?.pid ? pmt : null;
        if (singleVideoInput && !state && (a[3]&16) && id!==17 && id!==8191) {
            const offset=a[3]&32?5+a[4]:4;
            check(audioPIDs.has(id) && (!(a[1]&64) || (offset+4<=packet &&
                !word(a,offset) && a[offset+2]===1 && (a[offset+3]&224)===192)),
                'Unexpected payload on the direct TS input.');
        }
        if (!state && id!==pcr) return;
        const payload=!!(a[3]&16), start=a[1]&64, adapted=a[3]&32;
        const offset=adapted?5+a[4]:4, flags=adapted && a[4]?a[5]:0;
        check(!(a[1]&128) && !(a[3]&192) && !(flags&128) && (payload?offset<packet:offset===packet),
            'Selected transport packets are damaged, scrambled or discontinuous.');
        if (id===pcr && (flags&16)) {
            check(a[4]>=7 && (a[10]&126)===126 && (word(a,10)&511)<300,'Invalid program clock.');
            if (evidence) {
                const ticks=(word(a,6)*131072+word(a,8)*2+(a[10]>>7))*300+(word(a,10)&511);
                check(lastPCR===undefined || ticks>=lastPCR,'Program clock moved backwards.');
                lastPCR=ticks;
            }
            clocks++;
            // Another stream may carry the PCR. Retain only the adaptation
            // clock in that case, never its PES or a second video track.
            if (!evidence && id!==pid) {
                const b=new Uint8Array(packet).fill(255);
                b.set([0x47,id>>8,id,0x20,183,0x10]);
                b.set(a.subarray(6,12),6);
                emit(b);
            }
        }
        if (!state) return;
        const cc=a[3]&15;
        check(state.cc===undefined || cc===((state.cc+Number(payload))&15),
            'Continuity error on the selected video or program tables.');
        state.cc=cc;
        if (state!==video) {
            if (payload) feedTable(state,a,offset,start,table,invalid);
            return;
        }
        if (evidence) {
            check(type===0x1b && (start || starts.length),'Expected complete PES on the selected AVC PID.');
            if (start) {
                check(payload && starts.length<4096,'Invalid AVC PES start or too many access units.');
                starts.push(originalOffset);
            }
            return;
        }
        if (start) {
            check(payload && offset+9<=packet && !word(a,offset) && a[offset+2]===1 &&
                (a[offset+3]&240)===224 && (a[offset+6]&240)===128,
                'Expected a clear video PES header.');
            const es=offset+9+a[offset+8];
            if (pictures || (pmt?.bytes && ((flags&64) || accessPoint(a,es))))
                pictures++;
            else if (type===2 && es<=packet && es>packet-sequenceHeader.length &&
                a.subarray(es).every((v,i)=>v===sequenceHeader[i])) {
                return es;
            }
            if (pictures && type===0x1b) decoderSEI(a,es);
        }
        if (!pictures) { skippedPackets++; return; }
        if (start && requested.has(size)) positions.set(size,originalOffset);
        emit(a);
    }
    // Establish alignment once. Never search for a new sync inside the file.
    const prefix=new Uint8Array(await file.slice(0,6*packet).arrayBuffer());
    let head=0;
    while (head<packet && !(prefix[head]===0x47 && prefix[head+packet]===0x47 &&
        prefix[head+2*packet]===0x47)) head++;
    check(head<packet && file.size-head>=3*packet,
        'Expected aligned 188-byte MPEG-TS packets.');
    const tail=(file.size-head)%packet, end=file.size-tail;
    check(!evidence || !tail,'Expected a complete final TS packet.');
    if (tail) {
        const last=new Uint8Array(await file.slice(end).arrayBuffer());
        check(last[0]===0x47 && tail>=3 && (word(last,1)&8191)!==pid,
            'The final transport packet is damaged or cuts off the selected video.');
    }
    for (let offset=head;offset<end;offset+=chunkSize) {
        const bytes=new Uint8Array(await file.slice(offset,Math.min(end,offset+chunkSize)).arrayBuffer());
        signal?.throwIfAborted();
        check(bytes.length===Math.min(chunkSize,end-offset),'The recording changed. Choose it again.');
        for (let i=0;i<bytes.length;i+=packet) {
            const a=bytes.subarray(i,i+packet), es=inspect(a,offset+i);
            if (!es) continue;
            if (await splitSequenceHeader(packet-es,bytes,i+packet,offset,end)) {
                pictures++;
                if (requested.has(size)) positions.set(size,offset+i);
                emit(a);
            } else skippedPackets++;
        }
    }
    check(!pat.n && pmt?.bytes && !pmt.n && (evidence?starts.length:pictures) && clocks,
        'Incomplete program tables, video or program clock.');
    if (evidence) return {head,starts,audioDiscontinuity};
    check(positions.size===requested.size,'Selected offset is not a retained video PES start.');
    parts.push(buffer.subarray(0,used));
    const selected=new File(parts,'Program-'+program+'-PID-'+pid+'.ts',{type:'video/mp2t',lastModified:0});
    selected.transportTrim={head,tail,skippedPackets,omittedSEI};
    if (pesOffsets!==undefined) selected.transportPESOffsets=Object.freeze(Array.from(requested,offset=>
        Object.freeze({selected:offset,original:positions.get(offset)})));
    return selected;
}

// Supply the absolute microsecond timestamps from a
// complete, successful decode of this file and selected program/PID, in
// presentation order. The caller must establish that decode provenance.
// For a decoder that opens the original and accepts only a single video
// stream, singleVideoInput also excludes alternate video payloads.
// Return null unless each PES contains one AUD-delimited, single-slice
// picture and its PTS matches the decoded clock exactly. Clock wraps and
// incomplete recordings are outside this evidence path.
// The result fits transportClock(..., {rebaseAbsolutePTS:true}).
export async function verifiedImportedAVCMap(file,{program,pid,decodedTimes,singleVideoInput=false},signal) {
    try {
        signal?.throwIfAborted();
        check(Array.isArray(decodedTimes) && decodedTimes.length>0 && decodedTimes.length<=4096);
        const times=Array.from(decodedTimes);
        check(times.every((us,i)=>Number.isSafeInteger(us) && us>=0 && (!i || us>times[i-1])));
        const {head,starts,audioDiscontinuity}=await readSelectedTransport(file,program,pid,signal,undefined,true,singleVideoInput);
        check(starts.length===times.length);
        const rows=[];
        let lastDecode=-1, stream;
        for (const [i,offset] of starts.entries()) {
            const end=starts[i+1]??file.size;
            check(end-offset<=8*mib);
            const bytes=new Uint8Array(await file.slice(offset,end).arrayBuffer());
            signal?.throwIfAborted();
            check(bytes.length===end-offset);
            const {data,raw,dts,streamID}=unpack(bytes,pid);
            const decode=dts??raw;
            stream??=streamID;
            check(streamID===stream && decode>lastDecode && raw>=decode && raw-decode<wrap/2);
            lastDecode=decode;
            const key=accessUnit(data);
            check(i || key,'Expected an independent initial AVC picture.');
            rows.push({raw,offset});
        }
        const first=rows[0].raw;
        rows.sort((a,b)=>a.raw-b.raw);
        check(rows[0].raw===first && rows.at(-1).raw-first<wrap/2 &&
            rows.every(({raw},i)=>Math.round(raw*100/9)===times[i]));
        return Object.freeze({program,pid,size:file.size,leadingBytes:head,
            audioDiscontinuity:audioDiscontinuity && Object.freeze(audioDiscontinuity),
            times:Object.freeze(times.map(us=>us-times[0])),
            picturePackets:Object.freeze(rows.map(({raw,offset})=>Object.freeze([raw-first,raw,offset])))});
    } catch {
        signal?.throwIfAborted();
        return null;
    }
}

// Read the original recording, never the video-only file made for the
// decoder. Fail the entire optional copy on an ambiguous service or clock.
// No packet, PES header, descriptor or ADTS header enters the MP4 payload.
export async function readTransportAAC(file,program,videoPID,signal,choice) {
    signal?.throwIfAborted();
    function check(ok,message) {
        if (!ok) {
            const error=new Error(message);
            error.name='TransportAudioError';
            throw error;
        }
    }
    const tables='Choose one stable program with the selected video and one AAC track.';
    const damage='Incomplete, scrambled or discontinuous TS packets.';
    const format='Choose continuous mono or stereo AAC-LC in ADTS at 32, 44.1 or 48 kHz.';
    const timing='Missing or discontinuous AAC presentation times.';
    const validPID=n=>Number.isInteger(n) && n>=16 && n<=8190;
    check(file instanceof File && file.size>=4*packet && file.size<=256*mib && !(file.size%packet),damage);
    check(Number.isInteger(program) && program>=1 && program<=65535 && validPID(videoPID),tables);
    const select='Choose an AAC PID in the selected program. The audio choice is missing or ambiguous.';
    const pid=choice?.pid, language=audioLanguage(choice?.language);
    if (choice!==undefined) {
        check((validPID(pid) || pid===undefined && language) &&
            (choice?.language===undefined || language),select);
    }
    const pat={pid:0,n:0}, video={pid:videoPID};
    const seen=new Uint8Array(8192), tablePIDs=new Set();
    let pmt,audio;
    const invalid=()=>check(false,tables);
    function section(id,a) {
        const state=id===0?pat:pmt, end=a.length-4;
        check(!sectionCRC(a) && a[0]===(id===0?0:2) && (a[1]&240)===176 &&
            (a[5]&193)===193 && !a[6] && !a[7],tables);
        if (state.original) {
            check(a.length===state.original.length && a.every((v,i)=>v===state.original[i]),tables);
            return;
        }
        state.original=a.slice();
        if (id===0) {
            const services=new Set();
            check(!((end-8)%4),tables);
            for (let i=8;i<end;i+=4) {
                const service=word(a,i), pid=word(a,i+2)&8191;
                check(validPID(pid) && pid!==videoPID && !services.has(service) && !tablePIDs.has(pid),tables);
                services.add(service);
                tablePIDs.add(pid);
                if (service===program) pmt={pid,n:0};
            }
            check(pmt && !seen[pmt.pid],tables);
            return;
        }
        const tracks=[], map=readPMT(a,end,null,tracks);
        check(map && word(a,3)===program && validPID(map.pcr) && !tablePIDs.has(map.pcr) &&
            map.streams.every(s=>!tablePIDs.has(s.pid)) &&
            map.streams.some(s=>s.pid===videoPID && s.kind==='video'),tables);
        let candidates=tracks;
        if (choice!==undefined) {
            // A PID disambiguates duplicate or missing language tags. For
            // language alone, count *all* audio before checking the codec.
            if (pid===undefined) check(tracks.every(t=>t.language),select);
            candidates=tracks.filter(t=>(pid===undefined || t.pid===pid) &&
                (!language || t.language===language));
        }
        check(candidates.length===1 && candidates[0].codec==='AAC',choice===undefined?tables:select);
        check(!seen[candidates[0].pid],tables);
        audio={pid:candidates[0].pid,language:candidates[0].language};
    }

    // Require complete access units in each length-delimited audio PES.
    // The first PTS is in the source clock, including any encoder preroll.
    const pes=new Uint8Array(6+65535), sizes=[], parts=[];
    let used=0, pts, hz, channels, config, streamID;
    function acceptPES() {
        const a=pes.subarray(0,used);
        check(a.length>=14 && !word(a,0) && a[2]===1 && (a[3]&224)===192 &&
            (a[6]&240)===128 && a[7]===128 && a[8]===5,format);
        streamID??=a[3];
        check(a[3]===streamID,format);
        const time=timestamp(a,9,2,check);
        pts??=time;
        // Compare to the cumulative sample clock. Rounding one 44.1 kHz
        // frame at a time would accumulate drift. Handle a 33-bit wrap.
        const elapsed=(time-pts+wrap)%wrap;
        check(hz ? Math.abs(elapsed*hz-sizes.length*1024*90000)<=hz : !elapsed,timing);
        check(a.length>14,format);
        for (let i=14;i<a.length;) {
            // MPEG-4, no CRC, AAC-LC, one 1024-sample block, no channel map.
            check(i+7<=a.length && word(a,i)===0xfff1 && a[i+2]>>6===1 && !(a[i+6]&3),format);
            const index=(a[i+2]>>2)&15, count=((a[i+2]&1)<<2)|(a[i+3]>>6);
            const rate=index===3?48000:index===4?44100:index===5?32000:0;
            check(rate && (count===1 || count===2),format);
            if (!hz) {
                hz=rate;
                channels=count;
                config=Uint8Array.of(16|(index>>1),((index&1)<<7)|(count<<3));
            }
            const end=i+((word(a,i+3)&1023)*8+(a[i+5]>>5)), start=i+7;
            check(rate===hz && count===channels && end<=a.length &&
                end-start>=2 && end-start<=768*channels && sizes.length<6000,format);
            // As for a copied MP4 track, check the first channel or fill
            // element and the final END element followed by alignment bits.
            const first=a[start]>>5, tail=word(a,end-2), bit=tail&-tail;
            check((first===channels-1 || first===6) && bit>0 && bit<=128 && (tail&(7*bit))===7*bit,format);
            sizes.push(end-start);
            parts.push(a.slice(start,end));
            i=end;
        }
        used=0;
    }
    function inspect(a) {
        check(a[0]===0x47,damage);
        const id=word(a,1)&8191;
        const state=id===0?pat:id===pmt?.pid?pmt:id===videoPID?video:id===audio?.pid?audio:null;
        seen[id]=1;
        if (!state) return;
        const start=!!(a[1]&64), payload=!!(a[3]&16), adapted=a[3]&32;
        const offset=adapted?5+a[4]:4, cc=a[3]&15;
        check(!(a[1]&128) && !(a[3]&192) && !(adapted && a[4] && (a[5]&128)) &&
            (payload?offset<packet:offset===packet && !start) &&
            (state.cc===undefined || cc===((state.cc+Number(payload))&15)),damage);
        state.cc=cc;
        if (!payload) return;
        if (state===pat || state===pmt) {
            check(start || state.n,tables);
            feedTable(state,a,offset,start,section,invalid);
        } else if (state===video) {
            check(audio && (video.started || start),tables);
            if (start) {
                check(offset+9<=packet && !word(a,offset) && a[offset+2]===1 &&
                    (a[offset+3]&240)===224 && (a[offset+6]&240)===128,damage);
                video.started=true;
            }
        } else {
            check(start===(used===0) && used+packet-offset<=pes.length,damage);
            pes.set(a.subarray(offset),used);
            used+=packet-offset;
            if (used>=6) {
                const end=6+word(pes,4);
                check(end>14 && used<=end,damage);
                if (used===end) acceptPES();
            }
        }
    }
    const chunk=2048*packet;
    for (let offset=0;offset<file.size;offset+=chunk) {
        const end=Math.min(file.size,offset+chunk);
        const data=new Uint8Array(await file.slice(offset,end).arrayBuffer());
        signal?.throwIfAborted();
        check(data.length===end-offset,damage);
        for (let i=0;i<data.length;i+=packet) inspect(data.subarray(i,i+packet));
    }
    check(!pat.n && pmt && !pmt.n && video.started && audio && !used && sizes.length,damage);
    const bytes=new Uint8Array(sizes.reduce((sum,n)=>sum+n,0));
    let pos=0;
    for (const part of parts) {
        bytes.set(part,pos);
        pos+=part.length;
    }
    // Only the stable, CRC-checked stream descriptor can label a copy.
    // The requested language is a selection constraint, never evidence.
    return {pid:audio.pid,...(audio.language?{language:audio.language}:{}),hz,channels,config,sizes,bytes,pts};
}
