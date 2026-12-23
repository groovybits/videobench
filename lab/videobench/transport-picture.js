// SPDX-License-Identifier: LGPL-2.1-or-later
// Inspect one picture from an already verified local recording. Packet order
// drives the decoder, original PTS selects the frame. Never seek by frame rate.
import {decodeWindow} from './engine/avc-clock.js?v=beta10';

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

function readPMT(a,end) {
    // Both descriptor loops must be well formed before publishing any tracks.
    if (end<12 || a[6] || a[7]) return null;
    const streams=[], seen=new Set(), clock=word(a,8)&8191;
    let i=10, registered=false;
    function descriptors(type) {
        if (i+2>end) return null;
        const stop=i+2+(word(a,i)&4095);
        if (stop>end) return null;
        i+=2;
        let description=streamTypes.get(type), cue=registered;
        while (i<stop) {
            if (i+2>stop || i+2+a[i+1]>stop) return null;
            // Type 0x86 alone is ambiguous. Require the CUEI registration
            // on this program or on this specific elementary stream.
            if (a[i]===5 && a[i+1]>=4 && word(a,i+2)===0x4355 && word(a,i+4)===0x4549) cue=true;
            if (type===6) {
                if (a[i]===0x6a) description=['audio','AC-3'];
                if (a[i]===0x7a) description=['audio','E-AC-3'];
                if (a[i]===0x59) description=['data','DVB subtitles'];
                if (a[i]===0x56) description=['data','Teletext'];
            }
            i+=2+a[i+1];
        }
        if (type===null) {
            registered=cue;
            return true;
        }
        if (type===0x86 && cue) return ['cue','SCTE-35'];
        return description || ['data','Type 0x'+type.toString(16).padStart(2,'0')];
    }
    if (!descriptors(null)) return null;
    while (i<end) {
        if (i+5>end) return null;
        const type=a[i], pid=word(a,i+1)&8191;
        if (pid<16 || pid===8191 || seen.has(pid)) return null;
        seen.add(pid);
        i+=3;
        const desc=descriptors(type);
        if (!desc) return null;
        streams.push({pid,kind:desc[0],codec:desc[1]});
    }
    return {pcr:clock===8191 ? null : clock,streams};
}

// A payload start can complete a previous section, then contain several new
// sections. Never guess a section boundary after a missing packet.
function feedTable(state,a,start,pusi,accept,invalid) {
    const data=state.section??=new Uint8Array(1024);
    function read(stop) {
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
            accept(state.pid,data.subarray(0,length));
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

export function createPacketMeter(size) {
    check(Number.isSafeInteger(size) && size>=packet && size<=256*mib,
        'Choose a local MPEG-TS recording up to 256 MiB.');
    const packets=Math.floor(size/packet), tail_bytes=size%packet;
    const bins=()=>Array(96).fill(0);
    const result={packets,tail_bytes,programs:[],pids:[],bins:bins(),errors:bins(),
        cc:0,tei:0,duplicates:0,discontinuities:0,invalid:0,crc:0};
    const states=new Map(), partial=new Uint8Array(packet);
    // A per-packet PID index lets a new program select its own PCR window
    // without keeping payloads or doing work proportional to programs × packets.
    const order=new Uint16Array(packets), windows=new Map(), versions=new WeakMap();
    let barrier=0;
    let services=new Map(), tables=new Set(), transportId, pat;
    let received=0,index=0,bin=0,done=false,tracks=0,readable=false;
    function fault(kind='invalid') {
        barrier=index-1;
        result[kind]++;
        result.errors[bin]++;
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
            const info=readPMT(a,end);
            if (!info) return fault();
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
        if (pat.parts.has(a[6])) return;
        const rows=[];
        for (let i=8;i<end;i+=4) {
            const program=word(a,i), pmt=word(a,i+2)&8191;
            if (!program) continue;
            if (pmt<16 || pmt===8191) return fault();
            rows.push([program,pmt]);
        }
        pat.parts.set(a[6],rows);
        if (pat.parts.size!==pat.last+1) return;
        const next=new Map(), pids=new Set();
        let count=0;
        for (const part of pat.parts.values()) for (const [program,pmt] of part) {
            if (next.has(program)) return fault();
            const old=services.get(program);
            const service=transportId===id && old?.pmt===pmt ? old :
                {program,pmt,pcr:null,streams:[]};
            next.set(program,service);
            count+=service.streams.length;
            pids.add(pmt);
        }
        for (const pmt of tables) if (states.has(pmt)) states.get(pmt).n=0;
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
        order[index-1]=pid;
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
            fault('cc');
            reset(s);
        }
        s.last=cc;
        s.copy=!!payload && !duplicate;
        if (payload) s.previous.set(a);
        if (flags&16) {
            const ext=word(a,10)&511;
            if (a[4]<7 || (a[10]&126)!==126 || ext>=300) {
                s.clock=null;
                fault();
            } else {
                const base=(word(a,6)*65536+word(a,8))*2+(a[10]>>7);
                const ticks=base*300+ext;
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
    return {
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
            check(!tail_bytes || partial[0]===0x47,'Missing sync byte at the incomplete final packet.');
            check(readable,'No readable transport packets.');
            result.programs=[...services.values()].sort((a,b)=>a.program-b.program);
            result.pids.sort((a,b)=>a.pid-b.pid);
            for (const service of result.programs) {
                const run=states.get(service.pcr)?.run;
                if (run && run.first>=barrier && run.samples>=3) windows.set(service.program,run);
            }
            // Only packet IDs and window bounds are needed for later selection.
            states.clear();
            tables.clear();
            services.clear();
            pat=null;
            return result;
        },
        rates(program) {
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
