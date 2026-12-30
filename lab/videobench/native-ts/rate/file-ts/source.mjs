import {ceilings,limit,minLevel,avcCodec} from '../../levels.mjs';
import {scan,frameFor} from './decode.mjs';
import {prove} from './declare.mjs';
// Private generated sources only. Validate a narrow MP4 or QuickTime profile, including
// the actual sample tables and edited endpoints, before opening any stage.
import {conversionTicks,displayRate,groupSize,deliverySpan,expectedAudioPackets,MAX_SAMPLES} from './long-hls.mjs';
import {inspect,checkDecodedPicture,extendedMediaSize} from './guard.mjs';
import {createFileInput,TrackProjection,MAX_SOURCE_BYTES,SOURCE_LIMIT_TEXT} from './file-input.mjs';
const check=(ok,message)=>{if(!ok)throw Error(message)};
const shape='Use 1920 × 1080 H.264 or upright 1080 × 1920 H.264 MOV at 23.976, 24, 25, 29.97, 30, 50, 59.94 or 60 fps and one 44.1 or 48 kHz mono or stereo AAC-LC track.';
const timing='Unsupported timing. This export requires constant 24000/1001, 24, 25, 30000/1001, 30, 50, 60000/1001 or 60 fps, equal track lengths and no shift or a checked two-picture presentation edit.';
const layout='Unsupported audio layout. Choose one 44.1 or 48 kHz mono or stereo AAC-LC track with a known channel layout.';
const malformed='Incomplete or unsupported movie tables. No output requested.';
const format='Use a complete, unfragmented MP4 or MOV with one local media section.';
const name=(b,i)=>String.fromCharCode(...b.subarray(i,i+4));
const u16=(b,i)=>{
    check(i>=0 && i+2<=b.length,malformed);
    return b[i]*256+b[i+1];
};
const u32=(b,i)=>u16(b,i)*65536+u16(b,i+2);
const all=(rows,key)=>rows.filter(b=>b.key===key);
function one(rows,key,why=malformed) {
    const hits=all(rows,key);
    check(hits.length===1,why);
    return hits[0].data;
}
function boxes(b,start=0){
    const rows=[];
    check(start<=b.length,malformed);
    for(let i=start;i<b.length;){
        const n=u32(b,i);
        check(n>=8 && n<=b.length-i && rows.length<128,malformed);
        rows.push({key:name(b,i+4),data:b.subarray(i+8,i+n)});
        i+=n;
    }
    return rows;
}
function only(rows,allowed,why=malformed) {
    const seen=new Set();
    for(const {key} of rows){
        check(allowed.includes(key) && !seen.has(key),why);
        seen.add(key);
    }
}
function readAt(reader,movie,at,n){
    check(Number.isSafeInteger(at) && at>=0 && n>0 && n<=32768 && at+n<=movie.size,malformed);
    const raw=new Uint8Array(reader.readAsArrayBuffer(movie.slice(at,at+n)));
    check(raw.length===n,malformed);
    return raw;
}
function index(movie){
    const reader=new FileReaderSync();
    const top=[];
    let header,media,count=0,quickTime=false;
    for(let at=0;at<movie.size;){
        const h=readAt(reader,movie,at,8),size=u32(h,0),type=name(h,4);
        const len=size===1?extendedMediaSize(type,movie.size-at,()=>readAt(reader,movie,at+8,8)):size;
        check(++count<32 && len>=8 && len<=movie.size-at && (at || type==='ftyp'),format);
        top.push({type,len});
        if(type==='ftyp'){
            check(!at && len>=16 && len<=256 && len%4===0,format);
            const brand=readAt(reader,movie,at+8,len-8);
            quickTime=name(brand,0)==='qt  ';
            if(quickTime)check(brand.length>=12 && name(brand,8)==='qt  ',format);
        }else if(type==='moov'){
            check(!header && len<=8*1024*1024,format);
            header=new Uint8Array(len-8);
            for(let i=0;i<header.length;i+=32768)
                header.set(readAt(reader,movie,at+8+i,Math.min(32768,header.length-i)),i);
        }else if(type==='mdat'){
            check(!media,format);
            media={start:at+(size===1?16:8),end:at+len,extended:size===1};
        }else if(quickTime && type==='wide'){
            // This empty alignment atom can occur just before the local mdat.
            check(len===8 && !media && at+16<=movie.size &&
                name(readAt(reader,movie,at+8,8),4)==='mdat',format);
        }else check(type==='free',format);
        at+=len;
    }
    check(header && media,format);
    return {rows:boxes(header),media,top,quickTime};
}
// ES_Descriptor → DecoderConfigDescriptor → AudioSpecificConfig.
// Reject channel_config=0 (PCE), extensions, implicit layouts and resampling.
// Only the observed AAC-LC forms are accepted. A count alone is insufficient.
// QuickTime version 1 stores the AAC decoder configuration inside wave.
// Check every layout declaration before interpreting the packet table.
// This profile is deliberately narrower than the general MOV demuxer.
const quickAudio='Use a MOV with one mono or stereo AAC-LC track and a matching channel layout, or export an H.264 MP4 with AAC.';
function quickDescription(entry,channels){
    check(entry.length>=44 && u16(entry,8)===1 && u16(entry,10)===0 &&
        u16(entry,18)===16 && u16(entry,20)===0xfffe && u16(entry,22)===0 &&
        u32(entry,28)===1024 && u32(entry,32)===0 && u32(entry,36)===0 &&
        u32(entry,40)===2,quickAudio);
    const parts=boxes(entry,44);
    only(parts,['wave','chan'],quickAudio);
    const chan=one(parts,'chan',quickAudio);
    check(chan.length===16 && u32(chan,0)===0 &&
        u32(chan,4)===(channels===1?0x640001:0x650002) &&
        u32(chan,8)===0 && u32(chan,12)===0,quickAudio);
    const wave=boxes(one(parts,'wave',quickAudio));
    check(wave.length===4 && wave[0].key==='frma' && wave[0].data.length===4 &&
        name(wave[0].data,0)==='mp4a' && wave[1].key==='mp4a' &&
        wave[1].data.length===4 && u32(wave[1].data,0)===0 && wave[2].key==='esds' &&
        wave[3].key===String.fromCharCode(0,0,0,0) && wave[3].data.length===0,quickAudio);
    return wave[2].data;
}
function audioDescription(entry,rate,quickTime){
    const why=quickTime?quickAudio:layout;
    check(entry.length>=28 && [1,2].includes(u16(entry,16)) && u32(entry,24)===rate*65536,why);
    let esds;
    if(quickTime){
        esds=quickDescription(entry,u16(entry,16));
    }else{
        check(u16(entry,8)===0,layout);
        const parts=boxes(entry,28);
        only(parts,['esds','btrt'],layout);
        esds=one(parts,'esds',layout);
    }
    function descriptor(b,at,tag){
        check(b[at++]===tag,layout);
        let length=0,byte,groups=0;
        do {
            check(++groups<=4 && at<b.length,layout);
            byte=b[at++];length=128*length+(byte&127);
        }while(byte&128);
        check(length>0 && length<=b.length-at,layout);
        return b.subarray(at,at+length);
    }
    check(u32(esds,0)===0,layout);
    const es=descriptor(esds,4,3);
    check(es[2]===0,layout);
    const dc=descriptor(es,3,4);
    check(dc[0]===0x40 && dc[1]===0x15,layout);
    const asc=descriptor(dc,13,5);
    const channels=u16(entry,16);
    check(u16(asc,0)===((rate===48000?0x1180:0x1200) | (channels<<3)) &&
        (asc.length===2 || (asc.length===5 && asc[2]===0x56 && asc[3]===0xe5 && !asc[4])),layout);
    // A decoder-only build may leave the profile unknown. Its long-file
    // exception accepts only the five-byte 11 90 56 e5 00 form checked above.
    return {channels,longAAC:rate===48000 && channels===2 && asc.length===5};
}
function language(code){
    const chars=[(code>>10)&31,(code>>5)&31,code&31];
    return !chars.every(n=>n>0 && n<27)?'unknown':String.fromCharCode(...chars.map(n=>n+96));
}
function rowsOf(bytes,width,why=malformed){
    const n=u32(bytes,4);
    check(u32(bytes,0)===0 && n>0 && n<=MAX_SAMPLES && bytes.length===8+n*width,why);
    return n;
}
// Version 0 composition offsets are unsigned and added in decode order.
// A single unit-rate edit subtracts two frame periods from both video clocks.
function validateComposition(table,samples,clockHz,step){
    const rows=rowsOf(table,8,timing);
    check(rows<=samples,timing);
    const pts=[],used=new Uint8Array(samples);
    let inversions=0;
    for(let i=0;i<rows;i++){
        const n=u32(table,8+8*i),offset=u32(table,12+8*i);
        check(n>0 && n<=samples-pts.length && offset<=4*step && !(offset%step),timing);
        for(let j=0;j<n;j++){
            const dts=(pts.length-2)*step,t=dts+offset;
            check(t>=0 && t<samples*step,'Reordered PTS outside the edited picture interval.');
            check(!used[t/step],'Duplicate reordered PTS. Output is unavailable.');
            used[t/step]=1;
            if(pts.length && t<pts.at(-1))inversions++;
            pts.push(t);
        }
    }
    check(pts[0]===0 && pts.length===samples && used.every(n=>n===1) && inversions>0,timing);
    return {inputPts:pts,videoEditTicks:2*step,clockHz,inversions};
}
// Read v1 fields in full before narrowing to the existing timing domain.
// An edit's media time is signed. Empty edits and negative shifts stay out.
function clock64(bytes,at,signed=false){
    check(at+8<=bytes.length,timing);
    const view=new DataView(bytes.buffer,bytes.byteOffset,bytes.byteLength);
    const value=signed?view.getBigInt64(at):view.getBigUint64(at);
    check(value>=0n && value<=0xffffffffn,timing);
    return Number(value);
}
function parseTrack(track,movieDuration,alternate=false,quickTime=false,allowWide=false,clockV1=false){
    const tr=boxes(track);
    only(tr,['tkhd','edts','mdia'],shape);
    const md=boxes(one(tr,'mdia')),hdlr=one(md,'hdlr'),kind=name(hdlr,8);
    check(kind==='vide' || kind==='soun',shape);
    const video=kind==='vide';
    const tk=one(tr,'tkhd');
    if(clockV1){
        check(tk.length===96 && u32(tk,0)===0x01000003 && clock64(tk,28)===movieDuration,timing);
    }else{
        check(tk.length===84 && !tk[0] && ((tk[3]&1) || (alternate && !video && u32(tk,0)===2)) && u32(tk,20)===movieDuration,timing);
    }
    // Creation and modification each grow by four bytes before track ID.
    // The duration adds four more bytes before the matrix and dimensions.
    const id=u32(tk,clockV1?20:12),geometry=clockV1?12:0;
    check([65536,0,0,0,65536,0,0,0,1073741824].every((v,i)=>u32(tk,40+geometry+i*4)===v),
          'Rotation or nonstandard display geometry is unsupported.');
    const tall=video && quickTime && u32(tk,76)===1080*65536 && u32(tk,80)===1920*65536;
    if(video && !tall)check(u32(tk,76+geometry)===1920*65536 && u32(tk,80+geometry)===1080*65536,shape);
    const ed=boxes(one(tr,'edts',timing));
    only(ed,['elst'],timing);
    const edit=one(ed,'elst',timing);
    const mdhd=one(md,'mdhd');
    check(mdhd.length===24 && !mdhd[0],video?timing:layout);
    const clockHz=u32(mdhd,12);
    if(video)check([600,1000,12288,12800,15360,24000,25000,25600,30000,60000,90000].includes(clockHz),
        'Unsupported picture clock. Use a constant 23.976, 24, 25, 29.97, 30, 50, 59.94 or 60 fps source with an exact frame interval.');
    else check(clockHz===48000 || clockHz===44100,layout);
    const minf=boxes(one(md,'minf'));
    const tables=boxes(one(minf,'stbl'));
    // Use the declared sample interval only after bounding the clock and table.
    // The full table, edit, decoded packet order and duration are checked below.
    const timingTable=one(tables,'stts');
    check(rowsOf(timingTable,8,timing)>0,timing);
    const step=video?u32(timingTable,12):1024;
    if(video)check((clockHz===24000 && step===1001) || step===clockHz/24 || step===clockHz/25 || step===clockHz/50 ||
        step===clockHz/60 || (clockHz===60000 && step===1001) || step===clockHz/30 || ([30000,90000].includes(clockHz) &&
        step===clockHz/30000*1001),timing);
    let shift;
    if(clockV1){
        check(edit.length===28 && u32(edit,0)===0x01000000 && u32(edit,4)===1 &&
            clock64(edit,8)===movieDuration && u32(edit,24)===65536,timing);
        shift=clock64(edit,16,true);
    }else{
        check(rowsOf(edit,12,timing)===1 && u32(edit,8)===movieDuration && u32(edit,16)===65536,timing);
        shift=u32(edit,12);
    }
    check(video?(shift===0 || shift===2*step):shift===1024,timing);
    const duration=u32(mdhd,16);
    const refs=one(boxes(one(minf,'dinf')),'dref');
    const url=one(boxes(refs,8),'url ',format);
    check(u32(refs,4)===1 && url.length===4 && u32(url,0)===1,format);
    const reordered=video && shift===2*step;
    check(all(tables,'ctts').length===Number(reordered) && !all(tables,'cslg').length,timing);
    only(tables,['stsd','stts','ctts','stss','stsz','stsc','stco','co64','sbgp','sgpd']);
    const desc=one(tables,'stsd');
    check(u32(desc,0)===0 && u32(desc,4)===1,shape);
    const entries=boxes(desc,8);
    check(entries.length===1,shape);
    const sample=one(entries,video?'avc1':'mp4a',video?shape:layout);
    check(u16(sample,6)===1,format);
    if(video){
        check(u16(sample,24)===(tall?1080:1920) && u16(sample,26)===(tall?1920:1080),
            'The video sample size and track size disagree. Check the original movie.');
        const tags=boxes(sample,78);
        only(tags,['avcC','colr','pasp','btrt'],shape);
        for(const {data} of all(tags,'pasp'))check(u32(data,0)>0 && u32(data,0)===u32(data,4),shape);
    }
    const {channels,longAAC}=video?{channels:0}:audioDescription(sample,clockHz,quickTime);
    // Original A/V only. Projected tracks still rewrite 32-bit offsets.
    const wide=all(tables,'co64').length!==0;
    check(!wide || (allowWide && !all(tables,'stco').length),malformed);
    const width=wide?8:4;
    const stsz=one(tables,'stsz'),offsetTable=one(tables,wide?'co64':'stco'),stsc=one(tables,'stsc');
    const samples=u32(stsz,8),chunks=rowsOf(offsetTable,width),runs=rowsOf(stsc,12);
    check(u32(stsz,0)===0 && !u32(stsz,4) && samples>0 && samples<=MAX_SAMPLES && stsz.length===12+4*samples,malformed);
    check(u32(stsc,8)===1 && runs<=chunks && chunks<=samples,malformed);
    if(video){
        const stss=one(tables,'stss'),keys=rowsOf(stss,4);
        check(u32(stss,8)===1 && keys<=samples,malformed);
        for(let i=0,last=0;i<keys;i++){
            const index=u32(stss,8+4*i);
            check(index>last && index<=samples,malformed);last=index;
        }
    }
    const stts=one(tables,'stts');
    const count=rowsOf(stts,8,timing);
    let total=0,ticks=0;
    for(let i=0;i<count;i++){
        const n=u32(stts,8+8*i),delta=u32(stts,12+8*i);
        check(n>0 && n<=samples-total,timing);
        const valid=video?delta===step:delta===1024 ||
            (i===count-1 && n===1 && delta>0 && delta<1024);
        check(valid,timing);
        total+=n;ticks+=n*delta;
    }
    check(samples===total && duration===ticks,timing);
    function* offsets(){
        let index=0,run=0;
        for(let c=1;c<=chunks;c++){
            if(run+1<runs && u32(stsc,8+(run+1)*12)===c)run++;
            const n=u32(stsc,12+12*run);
            check(n>0 && n<=samples-index && u32(stsc,16+12*run)===1,malformed);
            const entry=8+(c-1)*width;
            // Check the complete offset against the input budget before
            // conversion. The interval walk then verifies every payload range.
            const low=entry+width-4;
            let at;
            if(wide){
                const absolute=new DataView(offsetTable.buffer,offsetTable.byteOffset+entry,8).getBigUint64(0);
                check(absolute<BigInt(MAX_SOURCE_BYTES),malformed);
                at=Number(absolute);
            }else at=u32(offsetTable,low);
            for(let i=0;i<n;i++,index++){
                const size=u32(stsz,12+index*4);
                check(size>0 && size<=(video?4194304:8192),malformed);
                yield {at,size,chunk:i===0 && !wide?offsetTable.subarray(low,low+4):null};at+=size;
            }
        }
        check(index===samples && run===runs-1,malformed);
    }
    const code=u16(mdhd,20);
    // Classic QuickTime codes are not packed ISO-639. Only report the
    // two legacy codes checked against our independent reader here.
    const tag=quickTime && code<1024?(code===0?'eng':code===6?'spa':'unknown'):language(code);
    const composition=reordered?validateComposition(one(tables,'ctts'),samples,clockHz,step):{videoEditTicks:0,clockHz,inversions:0};
    return {video,tall,channels,longAAC,audioRate:video?0:clockHz,id,samples,duration,composition,step,lang:tag==='und'?'unknown':tag,offsets};
}
// Refusal text describes declared track types only.
function trackMessage(tracks){
    if(tracks.length===3){
        const kinds=tracks.map(({data})=>{
            const h=one(boxes(one(boxes(data),'mdia')),'hdlr');
            check(h.length>=24,malformed);
            return name(h,8);
        }).sort().join(',');
        if(kinds==='soun,tmcd,vide')
            return 'This file declares a timecode track. This export cannot carry that track. Keep the original for timecode and choose a separate copy with just H.264 video and stereo AAC.';
        if(kinds==='soun,soun,vide')
            return 'This file declares two audio tracks. Choose a copy with one stereo AAC track. Keep the original for the other track.';
    }
    return 'Extra or missing tracks. '+shape;
}
// Preserve all A/V chunk offsets and the original file identity. Only the
// index and a small pad are materialized. The media remains a File slice.
function rawBox(row){
    const b=row.data;
    return new Uint8Array(b.buffer,b.byteOffset-8,b.length+8);
}
function header(type,size){
    const bytes=new Uint8Array(8);
    new DataView(bytes.buffer).setUint32(0,size);
    for(let i=0;i<4;i++)bytes[i+4]=type.charCodeAt(i);
    return bytes;
}
function pack(type,parts){
    const bytes=new Uint8Array(8+parts.reduce((n,b)=>n+b.length,0));
    bytes.set(header(type,bytes.length));
    let at=8;
    for(const part of parts){bytes.set(part,at);at+=part.length}
    return bytes;
}
// Private bounded two-audio trial. Validate all three sample tables, even
// the one the operator will leave out. A language tag never selects audio.
// A non-default stereo alternative is eligible only within one declared
// pair. Never promote a disconnected, hidden or ungrouped disabled track.
function stereoPair(entries){
    const reason='Can’t verify this audio pair. Use a copy with one enabled stereo AAC track. Keep the original for both tracks.';
    const head=entry=>{
        const tk=one(entry.tr,'tkhd');
        check(tk.length===84 && !tk[0],reason);
        return {row:entry.row,tk,flags:u32(tk,0),group:u16(tk,34)};
    };
    const pair=entries.filter(e=>e.type==='soun').map(head);
    if(pair.every(t=>t.flags===3))return null;
    const picture=head(entries.find(e=>e.type==='vide'));
    const off=pair.find(t=>t.flags===2);
    const on=pair.find(t=>t.flags===3);
    check(off && on && off.group>0 && off.group===on.group &&
          picture.flags===3 && picture.group===0,reason);
    return off;
}
function selectSound(original,layout,entries,audioId){
    const {top,rows,media}=layout;
    const why='This two-track audio layout is not supported. Keep the original and use a separate H.264 copy with one stereo AAC track.';
    const packing=top.map(t=>t.type).join(',');
    const movie=one(rows,'mvhd');
    if(layout.quickTime){
        // Only the observed fast-start QuickTime layout. index() verifies
        // the empty wide atom. Keep the movie and track transforms upright.
        check(packing==='ftyp,moov,wide,mdat' && movie.length===100 && !u32(movie,0) &&
            [65536,0,0,0,65536,0,0,0,1073741824].every((v,i)=>u32(movie,36+4*i)===v),why);
    }else check(['ftyp,moov,free,mdat','ftyp,moov,mdat'].includes(packing) &&
        top[0].len<=256 && (top.length===3 || top[2].len<=256),why);
    only(rows.filter(r=>r.key!=='trak'),['mvhd','udta'],why);
    const length=u32(movie,16);
    const alternate=stereoPair(entries);
    // The QuickTime trial needs exactly one enabled member of one group.
    // Validate each wave/chan declaration before presenting either choice.
    if(layout.quickTime)check(alternate,why);
    const full=entries.map(({row})=>({row,...parseTrack(row.data,length,row===alternate?.row,layout.quickTime)}));
    const video=full.find(t=>t.video),audio=full.filter(t=>!t.video);
    check(video && !video.tall && audio.length===2 && full.every(t=>t.id>0) && new Set(full.map(t=>t.id)).size===3,why);
    check(audio.every(t=>t.audioRate===48000 && t.channels===2 && t.duration===audio[0].duration && t.samples===audio[0].samples &&
        BigInt(t.duration-1024)*BigInt(video.composition.clockHz)===BigInt(video.duration)*48000n),why);
    // parseTrack independently bounds each of the three tables. The view
    // holds at most two 32-bit offsets per omitted AAC unit (2 MB at the
    // 250,000-entry limit), independent of movie length in bytes.
    check(full.every(t=>t.samples>0 && t.samples<=MAX_SAMPLES),why);
    const chosen=audio.find(t=>t.id===audioId);
    const omitted=audio.find(t=>t!==chosen);
    const skips=chosen?new Uint32Array(2*omitted.samples):null;
    let cursor=media.start,removed=0,count=0;
    const pile=full.map(t=>({t,seq:t.offsets()}));
    for(const entry of pile)entry.next=entry.seq.next().value;
    for(;;){
        let first;
        for(const entry of pile){
            if(entry.next && (!first || entry.next.at<first.next.at))first=entry;
        }
        if(!first)break;
        const {at,size,chunk}=first.next;
        check(at===cursor && at+size<=media.end,why);
        if(chosen){
            if(first.t===omitted){
                const logical=at-removed;
                removed+=size;
                // Adjacent omitted packets represent a single discontinuity.
                if(!count || skips[count-2]!==logical){
                    check(count+2<=skips.length,why);
                    skips[count]=logical;
                    count+=2;
                }
                skips[count-1]=removed;
            }else if(chunk){
                // Only the private index copy is writable. Offset refers to
                // this chunk's first byte and is updated exactly once.
                new DataView(chunk.buffer,chunk.byteOffset,4).setUint32(0,at-removed);
            }
        }
        cursor+=size;
        first.next=first.seq.next().value;
    }
    check(cursor===media.end,why);
    if(audioId==null){
        const e=Error('Choose one AAC track by its source ID. Only that track will be included.');
        e.choices=audio.map(t=>({id:t.id,language:t.lang,
            state:alternate?(t.row===alternate.row?'Off':'On'):null}));
        throw e;
    }
    check(chosen && removed>0,'The audio selection changed. Check the original again.');
    // Selection is explicit and the original remains immutable. Enable
    // the alternate only in the working index that feeds the packet reader.
    const pair=alternate?{alternateId:u32(alternate.tk,12),group:alternate.group}:{};
    if(chosen.row===alternate?.row)alternate.tk[3]=3;
    const moov=pack('moov',rows.filter(r=>r!==omitted.row).map(rawBox));
    const free=media.start-8-top[0].len-moov.length;
    check(free>=8 && free<=8*1024*1024,why);
    const pad=new Uint8Array(free);
    pad.set(header('free',free));
    const head=new Blob([original.slice(0,top[0].len),moov,pad,header('mdat',media.end-media.start-removed+8)]);
    check(head.size===media.start,why);
    const file=new TrackProjection(original,head,skips.subarray(0,count));
    check(file.size===original.size-removed,why);
    return {file,layout:index(file),omit:{videoId:video.id,audioId:chosen.id,otherId:omitted.id,otherLanguage:omitted.lang,...pair}};
}

// One AVC track with no scaling, mirroring or additional movie transform.
// Substitute 36 header bytes in a file view. No changes to the sample area,
// index offsets or original file. Hash and recheck the original on confirm.
function uprightView(original,layout,tracks){
    const videos=tracks.map(({data})=>boxes(data)).filter(tr=>
        name(one(boxes(one(tr,'mdia')),'hdlr'),8)==='vide');
    if(videos.length!==1)return null;
    const tk=one(videos[0],'tkhd');
    if(tk.length!==84 || tk[0]!==0)return null;
    // Only accept an unscaled quarter turn. An origin adjustment can move
    // the rotated picture into positive coordinates, but cannot change the
    // aperture. Even a fractional extra translation needs separate review.
    const fixed=65536, width=u32(tk,76), height=u32(tk,80);
    const tx=u32(tk,64),ty=u32(tk,68);
    const turn=[1,-1].find(t=>[0,-fixed*t,0,fixed*t,0,0,tx,ty,1073741824]
        .every((v,i)=>u32(tk,40+i*4)===(v>>>0)));
    if(!turn)return null;
    const identityMovie=[fixed,0,0,0,fixed,0,0,0,1073741824];
    const mv=one(layout.rows,'mvhd');
    check(width===1920*fixed && height===1080*fixed && mv.length===100 && !u32(mv,0) &&
        identityMovie.every((v,i)=>u32(mv,36+4*i)===v) &&
        ((!tx && !ty) || (turn===1 ? !tx && ty===width : tx===height && !ty)),
        'Unverified rotation or picture offset. Choose an upright 1920 × 1080 movie.');
    const top=layout.top;
    const at=top.findIndex(r=>r.type==='moov');
    const pos=top.slice(0,at).reduce((n,r)=>n+r.len,0)+8+tk.byteOffset+40;
    const identity=new Uint8Array(36),d=new DataView(identity.buffer);
    d.setUint32(0,65536);d.setUint32(16,65536);d.setUint32(32,1073741824);
    const file=new File([original.slice(0,pos),identity,original.slice(pos+36)],original.name,
        {type:original.type,lastModified:original.lastModified});
    check(file.size===original.size,format);
    return {file,turn,layout:index(file),omit:null};
}
function prepareMovie(original,audioId){
    const layout=index(original);
    const {top,rows,media}=layout;
    const tracks=all(rows,'trak');
    if(layout.quickTime && tracks.length===2){
        const view=uprightView(original,layout,tracks);
        if(view)return view;
    }
    if(tracks.length===2)return {file:original,layout,omit:null};
    check(original.size<=3584*1024*1024,'Large input requires exactly one picture track and one sound track.');
    check(!media.extended,'Extended media headers require one picture track and one AAC track.');
    const why=trackMessage(tracks);
    if(tracks.length!==3)throw Error(why);
    const entries=tracks.map(row=>{
        const tr=boxes(row.data),md=boxes(one(tr,'mdia'));
        const type=name(one(md,'hdlr'),8);
        return {row,tr,md,type};
    });
    const find=type=>entries.find(t=>t.type===type);
    if(entries.filter(e=>e.type==='soun').length===2 && find('vide'))
        return selectSound(original,layout,entries,audioId);
    if(layout.quickTime && !find('tmcd'))
        throw Error('This MOV preset needs one picture and one AAC track. Keep the original with any extra tracks.');
    const v=find('vide'),a=find('soun'),t=find('tmcd');
    check(v && a && t,why);
    const packed=top.map(x=>x.type).join(',');
    const aligned=layout.quickTime && packed==='ftyp,moov,wide,mdat';
    check((aligned || ['ftyp,moov,mdat','ftyp,moov,free,mdat'].includes(packed)) &&
        top[0].len<=256 && (top.length===3 || top[2].len<=256),why);
    only(rows.filter(r=>r.key!=='trak'),['mvhd','udta'],why);
    const ids=entries.map(({tr})=>{
        const tk=one(tr,'tkhd');
        check(tk.length===84 && !tk[0] && u32(tk,12),why);
        return u32(tk,12);
    });
    check(new Set(ids).size===3,why);
    const id=e=>ids[entries.indexOf(e)];
    only(v.tr,['tkhd','edts','tref','mdia'],why);
    const refs=boxes(one(v.tr,'tref',why));
    check(refs.length===1 && one(refs,'tmcd',why).length===4 && u32(refs[0].data,0)===id(t),why);
    only(t.tr,['tkhd','edts','mdia'],why);
    only(t.md,['mdhd','hdlr','minf'],why);
    const edits=boxes(one(t.tr,'edts',why));
    check(edits.length===1 && rowsOf(one(edits,'elst',why),12,why)===1,why);
    const minf=boxes(one(t.md,'minf',why));
    const exact=(b,...words)=>b.length===4*words.length && words.every((n,i)=>n===u32(b,i*4));
    if(layout.quickTime){
        // Accept only the local QuickTime timecode media handler and bounded
        // display descriptors. No text, font or handler data is displayed.
        only(minf,['gmhd','hdlr','dinf','stbl'],why);
        const handler=one(minf,'hdlr',why),gm=boxes(one(minf,'gmhd',why));
        check(handler.length>=24 && name(handler,4)==='dhlr' && name(handler,8)==='url ',why);
        only(gm,['gmin','text','tmcd'],why);
        const style=boxes(one(gm,'tmcd',why));
        const tcmi=one(style,'tcmi',why);
        check(one(gm,'gmin',why).length===16 && one(gm,'text',why).length===36 &&
            style.length===1 && tcmi.length>=25 && tcmi.length===25+tcmi[24],why);
    }else{
        only(minf,['nmhd','dinf','stbl'],why);
        check(exact(one(minf,'nmhd',why),0),why);
    }
    const dinf=boxes(one(minf,'dinf',why));
    const dref=one(dinf,'dref',why);
    check(dinf.length===1 && exact(dref,0,1,12,0x75726c20,1),why); // self-contained url
    const st=boxes(one(minf,'stbl',why));
    only(st,['stsd','stts','stsc','stsz','stco'],why);
    // Recognize one declared timecode sample before the first A/V byte.
    // Its value and edit are never substituted for the picture clock.
    const desc=one(st,'stsd',why),mdhd=one(t.md,'mdhd',why);
    check(desc.length===44 && u32(desc,0)===0 && u32(desc,4)===1 && u32(desc,8)===36 &&
        name(desc,12)==='tmcd' && u16(desc,22)===1 &&
        mdhd.length===24 && !mdhd[0] && u32(mdhd,16)>0,why);
    const hz=u32(desc,32),ticks=u32(desc,36),fps=desc[40];
    check(u32(mdhd,12)===hz,why);
    const legacy=!layout.quickTime && hz===60000 && ticks===1001 && fps===60;
    const timecode={};
    if(!legacy){
        // Non-drop timecode only. Check its clock and the entire omitted
        // interval independently. Never derive an A/V timestamp from it.
        check(hz===90000 && fps===30 && ticks*fps===hz &&
            u32(desc,24)===0 && u32(desc,28)===0 && u32(desc,40)===fps*16777216,why);
        const mvhd=one(rows,'mvhd',why),tk=one(t.tr,'tkhd',why);
        const edit=one(edits,'elst',why);
        check(mvhd.length===100 && !u32(mvhd,0) && u32(mvhd,12)>0 && u32(tk,20)===u32(mvhd,16) &&
            u32(tk,0)===2 && !u32(tk,32) && !u32(tk,36) && !u32(tk,76) && !u32(tk,80) &&
            [65536,0,0,0,65536,0,0,0,1073741824].every((v,i)=>
                u32(mvhd,36+4*i)===v && u32(tk,40+4*i)===v) &&
            u32(edit,12)===0 && u32(edit,16)===65536,why);
        timecode.ticks=ticks;
        timecode.duration=u32(mdhd,16);
        timecode.edit=u32(edit,8);
        timecode.scale=u32(mvhd,12);
    }
    check(exact(one(st,'stts',why),0,1,1,u32(mdhd,16)) && exact(one(st,'stsc',why),0,1,1,1,1) &&
        exact(one(st,'stsz',why),0,4,1) && exact(one(st,'stco',why),0,1,media.start),why);
    if(!legacy){
        const frame=u32(readAt(new FileReaderSync(),original,media.start,4),0);
        check(frame<24*3600*fps,why);
        const sec=Math.floor(frame/fps);
        timecode.label=[Math.floor(sec/3600),Math.floor(sec/60)%60,sec%60,frame%fps]
            .map(n=>String(n).padStart(2,'0')).join(':');
    }
    const video=pack('trak',v.tr.filter(b=>b.key!=='tref').map(rawBox));
    const moov=pack('moov',rows.filter(r=>r!==t.row).map(r=>r===v.row?video:rawBox(r)));
    const at=media.start+4,free=at-8-top[0].len-moov.length;
    check(free>=8 && free<=8*1024*1024 && media.end>at,why);
    const pad=new Uint8Array(free);
    pad.set(header('free',free));
    const file=new File([original.slice(0,top[0].len),moov,pad,header('mdat',media.end-at+8),
        original.slice(at)],layout.quickTime?'video-audio.mov':'video-audio.mp4',
        {type:layout.quickTime?'video/quicktime':'video/mp4',lastModified:original.lastModified});
    check(file.size===original.size,why);
    const compact=index(file);
    const view=layout.quickTime && uprightView(file,compact,all(compact.rows,'trak'));
    const omit={videoId:id(v),audioId:id(a),timecodeId:id(t)};
    if(!legacy)omit.timecode=timecode;
    return {...(view || {file,layout:compact}),omit};
}
function timeline({rows,media,quickTime},allowWide=false){
    const tracks=all(rows,'trak');
    if(tracks.length!==2)throw Error(trackMessage(tracks));
    check(!all(rows,'mvex').length,format);
    const mvhd=one(rows,'mvhd');
    // Only original two-track MP4s may use a uniform v1 movie clock.
    // Media headers, timing tables and track projections retain their limits.
    const clockV1=mvhd[0]===1;
    if(clockV1){
        check(allowWide && !quickTime && mvhd.length===112 && u32(mvhd,0)===0x01000000 &&
            u32(mvhd,32)===65536 && [65536,0,0,0,65536,0,0,0,1073741824].every(
                (v,i)=>u32(mvhd,48+4*i)===v),timing);
        only(rows.filter(r=>r.key!=='trak'),['mvhd','udta'],format);
    }else check(!mvhd[0],timing);
    const duration=clockV1?clock64(mvhd,24):u32(mvhd,16),scale=u32(mvhd,clockV1?20:12);
    check(duration && scale,timing);
    const parsed=tracks.map(({data})=>parseTrack(data,duration,false,quickTime,allowWide,clockV1));
    const v=parsed.find(t=>t.video),a=parsed.find(t=>!t.video);
    check(v && a && v.id && a.id && v.id!==a.id,shape);
    if(v.tall)check(mvhd.length===100 && !u32(mvhd,0) &&
        [65536,0,0,0,65536,0,0,0,1073741824].every((v,i)=>u32(mvhd,36+4*i)===v),
        'Choose an upright movie without an additional display transform.');
    const frames=v.samples;
    const pictureTicks=v.step*90000/v.composition.clockHz;
    check(groupSize(pictureTicks)>0,timing);
    const audioRate=a.audioRate, soundSamples=frames*pictureTicks*audioRate/90000;
    // Require exact agreement of the two sample tables before considering
    // rounding in the movie header. Both track headers and both single edit
    // lengths have already been checked against this same movie duration.
    check(a.samples===expectedAudioPackets(frames,pictureTicks,audioRate) && a.duration===soundSamples+1024,timing);
    const remainder=BigInt(duration)*BigInt(audioRate)-BigInt(soundSamples)*BigInt(scale);
    const roundedMovie=scale===1000 && remainder>0n && remainder<BigInt(audioRate);
    check(remainder===0n || roundedMovie,timing);
    // No assumed order from stream index. Validate the entire physical interleave,
    // contiguous payload, offset coverage and reactor skew bound.
    const vs=v.offsets(),as=a.offsets();
    let x=vs.next().value,y=as.next().value,pos=media.start,nv=0,na=0;
    while(x || y){
        const video=!y || (x && x.at<y.at);
        const item=video?x:y;
        check(item.at===pos && pos+item.size<=media.end,malformed);
        pos+=item.size;
        if(video){nv++;x=vs.next().value}else{na++;y=as.next().value}
        // The final AAC packet can carry samples outside the movie edit.
        // Bound interleave by presented samples, matching the adapter.
        const audioSamples=Math.min((na-1)*1024,soundSamples);
        check(Math.abs((nv-v.composition.videoEditTicks/v.step)*pictureTicks*audioRate-audioSamples*90000)<=7680*audioRate,'Unsupported audio and video interleave.');
    }
    check(pos===media.end && nv===v.samples && na===a.samples,malformed);
    // An accepted MOV has one whole AAC priming unit and a possible partial final unit.
    const audioStartTrim=1024, audioEndTrim=a.samples*1024-soundSamples-audioStartTrim;
    check(Number.isInteger(audioEndTrim) && audioEndTrim>=0 && audioEndTrim<1024,timing);
    return {frames,tall:v.tall,roundedMovie,audioRate,longAAC:a.longAAC,channels:a.channels,audioPackets:a.samples,audioStartTrim,audioEndTrim,seconds:frames*pictureTicks/90000,step:v.step,pictureTicks,language:a.lang,...v.composition};
}

// A single bounded read per 256 KiB review block. Keep the existing
// block boundaries and final short block, including every source byte.
// Codec I/O and MP4 table reads retain their own smaller limits.
async function snapshot(movie,onCheck){
    const block=256*1024,reader=new FileReaderSync();
    const index=new Uint8Array(32*Math.ceil(movie.size/block));
    let percent=0;
    for(let offset=0;offset<movie.size;offset+=block){
        const end=Math.min(movie.size,offset+block);
        const raw=reader.readAsArrayBuffer(movie.slice(offset,end));
        check(raw instanceof ArrayBuffer && raw.byteLength===end-offset,malformed);
        index.set(new Uint8Array(await crypto.subtle.digest('SHA-256',raw)),32*(offset/block));
        const value=Math.floor(end*100/movie.size);
        if(onCheck && value>percent && value<100){
            percent=value;
            onCheck(percent);
        }
    }
    return Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',index)),n=>n.toString(16).padStart(2,'0')).join('');
}

// This adapter accepts length-prefixed AVC. Do not assume the first
// configuration applies if a later packet can change its headers.
export function consistentPacket(data,key){
    let p=0,seen=0,slices=0;
    const v=new DataView(data.buffer,data.byteOffset,data.byteLength);
    while(p<data.length){
        check(++seen<=256 && p+4<data.length,'Incomplete AVC packet or too many units.');
        const n=v.getUint32(p);p+=4;
        check(n>0&&p+n<=data.length&&!(data[p]&128),'Invalid AVC packet length.');
        const type=data[p]&31;
        check([1,5,6,9,12].includes(type),'In-band AVC configuration or an unsupported unit prevents this export.');
        if(type===1||type===5){
            check((type===5)===key,'Movie random-access data disagrees with the AVC picture.');
            slices++;
        }
        p+=n;
    }
    check(slices>0,'No AVC picture in this packet.');
}
export async function inspectInWorker(movie,module,output={bitrate:6000000,keySeconds:2},onCheck,onTiming,{probe=false,binary}={}){
    const {bitrate,keySeconds,bitrateMode='variable',software=false}=output;
    const {levelMax}=output;
    let availableLevels=[];
    const reduce=output.outputHeight===720;
    check(reduce || output.outputHeight===undefined,'Choose Source or 1280 × 720.');
    const target=reduce?{width:1280,height:720}:{width:1920,height:1080};
    let canReduce=false,canMain=false;
    const profileIdc=output.profileIdc===undefined?100:output.profileIdc;
    check(profileIdc===77 || profileIdc===100,'Choose High or Main profile.');
    check(software===true,'Choose the local I420 decoder explicitly.');
    check(bitrateMode==='variable' || bitrateMode==='constant','Choose variable or constant video bitrate.');
    check(Number.isSafeInteger(bitrate) && bitrate>=3e6 && bitrate<=12e6 && bitrate%1000===0 &&
          [1,2].includes(keySeconds),'Review the video rate and keyframe interval.');
    check(movie instanceof File && movie.size>=16 && movie.size<=MAX_SOURCE_BYTES &&
          module instanceof WebAssembly.Module,'Check the local file and encoder. Maximum source size is '+SOURCE_LIMIT_TEXT+'.');
    check(movie.size<=256*1024*1024,'This local decoder accepts up to 256 MiB.');
    const original=movie;
    const audioId=output.audioId??null;
    const prepared=prepareMovie(original,audioId);
    check((prepared.omit?.otherId?prepared.omit.audioId:null)===audioId,'Review the audio selection again.');
    const {omit}=prepared;
    const quickTime=prepared.layout.quickTime;
    if(quickTime)check(output.localQuickTimeI420===true,
        'This MOV needs the explicit local I420 decoder option.');
    else check(output.localQuickTimeI420===undefined,'The reviewed container changed.');
    check(!omit && !prepared.turn && prepared.file===original,
        'Use an original file with one video, one AAC track and no rotation.');
    movie=prepared.file;
    const {inputPts,longAAC,...profile}=timeline(prepared.layout,!omit);
    // This is a finite conversion budget, independent of live capture and B playback.
    const longer=!quickTime && !inputPts && profile.pictureTicks===3000 &&
        profile.channels===2 && profile.audioRate===48000 && profile.audioPackets<=84376;
    check(!profile.tall && profile.frames<=(longer?54000:18000),
        longer?'This local 1080p30 path supports up to 54,000 input pictures.':
        'Above 18,000 pictures choose a progressive 1080p30 MP4 without reordering, with one 48 kHz stereo AAC track.');
    check(profile.frames<=18000 || longAAC,
        'This AAC header is unverified for more than 18,000 input pictures. Keep the original and use a shorter copy or a 48 kHz stereo AAC-LC MP4 with a five-byte audio configuration.');
    // validateComposition already proved a complete permutation of a CFR
    // presentation timeline. Only the upright two-picture edit qualifies.
    // QuickTime also requires the explicit local software route. Its AVC
    // range, geometry and the complete edited clock walk stay mandatory.
    if(inputPts){
        check((!quickTime || (output.localQuickTimeI420===true && software)) &&
            Array.isArray(inputPts) && inputPts.length===profile.frames &&
            profile.videoEditTicks===2*profile.step && profile.inversions>0,
            'Custom fps needs a verified two-picture edit for reordered video.');
    }else check(!profile.videoEditTicks && !profile.inversions,'Missing picture timing table.');
    check(profile.channels===2&&profile.audioRate===48000,'Use one 48 kHz stereo AAC track for this path.');
    check(!omit || profile.channels===2,'Mono AAC currently needs a separate MP4 with one video and one sound track.');
    check(!omit || profile.audioRate===48000,'44.1 kHz audio needs a separate MP4 with one video and one sound track.');
    if(omit?.timecode){
        const tc=omit.timecode;
        // Some reordered sources count a final composition offset in this
        // auxiliary edit only. The declared timecode media must end with video.
        const end=profile.frames*profile.pictureTicks;
        const plusOne=inputPts && profile.clockHz===90000 && profile.videoEditTicks===2*profile.step &&
            inputPts.at(-2)===(profile.frames-1)*profile.step &&
            inputPts.at(-1)===(profile.frames-2)*profile.step;
        const validEdit=t=>BigInt(tc.edit)*90000n===BigInt(t)*BigInt(tc.scale);
        check(profile.pictureTicks===tc.ticks && tc.duration===end &&
            (validEdit(end) || (plusOne && validEdit(end+tc.ticks))),
            'Timecode and picture durations disagree. Keep the original. Use a copy with only picture and sound.');
    }else if(omit?.timecodeId)check(profile.pictureTicks===1501.5,'This timecode layout requires 59.94 fps video.');
    // Preserve the exact span and the full verified input walk. No rounding
    // of individual intervals. Round the output count once at the endpoint.
    const {targetTicks}=output;
    const pictureTicks=targetTicks??profile.pictureTicks;
    check(limit(pictureTicks,levelMax)>=minLevel(target.height,pictureTicks),
        'This H.264 level cannot carry that size and frame rate. Choose Auto, a higher limit, or a smaller picture or rate.');
    const span=deliverySpan(profile.frames,profile.pictureTicks,pictureTicks,profile.audioRate);
    check(span && span.audioPackets===profile.audioPackets,
        'Choose Source or a different rate. This choice exceeds the picture limit or cannot keep the AAC endpoint within one packet.');
    const {frames}=span;
    const converting=pictureTicks!==profile.pictureTicks;
    const interval=keySeconds*groupSize(pictureTicks);
    check(output.interval===undefined || output.interval===interval,'Keyframe interval changed. Check this source again.');
    const {review,checkDescription}=inspect(movie,prepared.layout.quickTime,profile.tall);
    if(review.movColor)check(output.localQuickTimeI420===true && quickTime,
        'Confirm local MOV decoding and review the source color before continuing.');
    prove(review);
    const source=createFileInput(movie,()=>core.memory);
    let core,description,enc,dec,constantAvailable=false,availableTicks;
    try{
        core=new WebAssembly.Instance(module,{env:{read:source.read,seek:source.seek,
          write(){throw Error('Unexpected output during inspection.')}}}).exports;
        core._initialize();
        if(converting)check(typeof core.set_rate==='function' && !core.set_rate(pictureTicks*4),'The local writer does not support this frame rate change.');
        check(core.begin()===0 && core.denials()===0 && core.frames()===profile.frames && core.video_clock()===profile.clockHz && core.picture_ticks()===profile.pictureTicks,
              'The demuxer could not verify this movie. '+shape);
        description=new Uint8Array(core.memory.buffer,core.config_data(),core.config_size()).slice();
        checkDescription(description);
        const codec='avc1.'+[...description.slice(1,4)].map(n=>n.toString(16).padStart(2,'0')).join('');
        enc={codec:avcCodec(profileIdc,pictureTicks,levelMax),...target,framerate:90000/pictureTicks,bitrate,
                   latencyMode:'realtime',bitrateMode,avc:{format:'annexb'}};
        dec={codec,description,codedWidth:profile.tall?1080:1920,codedHeight:profile.tall?1920:1080,optimizeForLatency:!profile.videoEditTicks};
        const unavailable='This browser does not support the required H.264 encoder.';
        check(typeof VideoEncoder==='function',unavailable);
        // A browser may support High 4.0 but not 4.2 or ignore a requested
        // constant mode. Check only rates that would preserve this movie's span.
        // Recheck before encoding. Never replace the operator's selected rate.
        async function accepts(ticks,mode,geometry=target,id=profileIdc,maximum=levelMax){
            if(limit(ticks,maximum)<minLevel(geometry.height,ticks))return false;
            const config={...enc,...geometry,codec:avcCodec(id,ticks,maximum),
                framerate:90000/ticks,bitrateMode:mode};
            try{
                const answer=await VideoEncoder.isConfigSupported(config);
                return answer.supported && answer.config?.codec===config.codec && answer.config.width===geometry.width && answer.config.height===geometry.height &&
                    answer.config.framerate===config.framerate && answer.config.bitrate===bitrate &&
                    (mode!=='constant' || answer.config?.bitrateMode==='constant');
            }catch{return false}
        }
        const candidates=probe?conversionTicks.filter(t=>deliverySpan(profile.frames,profile.pictureTicks,t,profile.audioRate)):[pictureTicks];
        const permitted=await Promise.all(candidates.map(t=>accepts(t,bitrateMode)));
        availableTicks=candidates.filter((t,i)=>permitted[i]);
        if(levelMax!==undefined)check(availableTicks.includes(pictureTicks),
            'This encoder cannot use that level with these settings. Choose Auto or a different output.');
        if(probe){
            const support=await Promise.all(ceilings.map(n=>accepts(pictureTicks,bitrateMode,target,profileIdc,n)));
            availableLevels=ceilings.filter((n,i)=>support[i]);
        }
        canMain=profileIdc===77 ? availableTicks.includes(pictureTicks) :
            probe && await accepts(pictureTicks,bitrateMode,target,77);
        check(profileIdc!==77 || canMain,'Main profile unavailable. Choose High or change size and rate.');
        canReduce=reduce ? availableTicks.includes(pictureTicks) :
            probe && await accepts(pictureTicks,bitrateMode,{width:1280,height:720});
        check(!reduce || canReduce,'720p unavailable with these settings. Choose Source or another rate.');
        constantAvailable=bitrateMode==='constant'?availableTicks.includes(pictureTicks):probe && await accepts(pictureTicks,'constant');
        check(probe || availableTicks.includes(pictureTicks),bitrateMode==='constant'?
            'Constant bitrate unavailable for these settings. Choose Variable to try again.':unavailable);
        // Independent libavformat walk. Inspect edited clocks and indexing before
        // allowing allocation. No packet from this pass is ever supplied to a muxer.
        check(typeof core.set_edit==='function' && !core.set_edit(profile.videoEditTicks) && !core.probe_only(),'Reordered packet proof unavailable.');
        const step=profile.step;
        let shown=0;
        for(let j=0;j<profile.frames;j++){
            const n=core.next_avc();
            check(n>0,'Cannot verify the complete reordered packet sequence.');
            check(core.packet_pts()===BigInt(inputPts?inputPts[j]:j*step) &&
                  core.packet_dts()===BigInt(j*step-profile.videoEditTicks),
                  'Demuxer and edited movie clock declarations disagree.');
            const key=!!core.packet_key();
            check(j!==0 || key,'The movie must start with a key picture.');
            consistentPacket(new Uint8Array(core.memory.buffer,core.packet_data(),n),key);
            if(j===0&&probe){
                await scan(movie,binary,profile,async row=>{
                    const f=frameFor(row);
                    try{
                        checkDecodedPicture(f);
                        const c=f.colorSpace;
                        check(f.displayWidth===1920&&f.displayHeight===1080&&c.fullRange===false&&c.primaries==='bt709'&&c.transfer==='bt709'&&c.matrix==='bt709','Missing exact decoded evidence at '+row.index);
                    }finally{f.close()}
                },true);
            }
            const percent=Math.floor((j+1)*100/profile.frames);
            if(onTiming && percent>shown && percent<100){
                shown=percent;
                onTiming(shown);
            }
        }
        check(core.next_avc()===0 && core.audio()===profile.audioPackets && !core.denials() && !core.result(),
              'Reordered packet proof incomplete.');
    }finally{source.close();core=null}
    check(typeof FileSystemSyncAccessHandle==='function','This browser lacks the required temporary file support.');
    const proof=await snapshot(original,onCheck);
    const loss=omit?.otherId?'Audio track '+omit.otherId+' ('+omit.otherLanguage+') is omitted from TS and HLS. Keep the original for both tracks. ':omit?'Timecode track '+omit.timecodeId+' is omitted from TS and HLS. Keep the original for timecode. ':'';
    const pair=omit?.alternateId?'Track '+omit.alternateId+' is off in the original. This export uses track '+omit.audioId+' only. ':'';
    const turn=prepared.turn||0;
    const fit=profile.tall?'Center the upright 1080 × 1920 picture with black side bars in 1920 × 1080. ':
        turn?'Rotate 90° '+(turn===1?'counterclockwise':'clockwise')+' and center the upright picture with black side bars in 1920 × 1080. ':'';
    const change=converting?'Convert '+displayRate(profile.pictureTicks)+' to '+displayRate(pictureTicks)+' fps. '+
        (frames===profile.frames?'':(frames>profile.frames?'Repeat ':'Skip ')+Math.abs(frames-profile.frames)+' pictures. ')+
        (span.deltaQ?'Output '+frames+' pictures over '+(span.outputQ/360000).toFixed(6)+' s. The picture ends '+
            (Math.abs(span.deltaQ)/360).toFixed(3)+' ms '+(span.deltaQ>0?'after':'before')+
            ' the original audio edit. AAC timing stays unchanged. ':'Duration stays the same. '):'';
    const control=bitrateMode==='constant'?'Constant video bitrate requested. Measured video and transport rates can differ. ':'';
    const warning=(software?'Decode locally in software. For verified limited BT.709 pictures, fill unspecified encoder color fields from the source. Stop on conflicting tags. ':'')+(reduce?'Resize 1920 × 1080 to 1280 × 720. Keep the whole 16:9 picture and square pixels. ':'')+change+control+fit+pair+loss+review.notice+(profile.roundedMovie?' The movie header rounds up to a millisecond. The video and audio tracks end together.':'')+(profile.videoEditTicks?' The input uses reordered presentation times and one video edit.':'')+' The video will be re-encoded as H.264 '+(profileIdc===77?'Main':'High')+'. '+(profile.channels===1?'Mono':'Stereo')+' AAC will be copied. '+
        'MPEG-TS omits the movie’s audio trims. Both TS and HLS keep '+
        profile.audioStartTrim+' extra samples at the start'+(profile.audioEndTrim?' and '+profile.audioEndTrim+' at the end':' only')+
        ' per channel. Players may handle these differently. Keep the original for exact cuts.';
    const decision={version:6,inputDecoder:'local-i420-v1',turn,omit,bytes:original.size,modified:original.lastModified,proof,...profile,span,seconds:span.outputQ/360000,sourceSeconds:span.sourceQ/360000,
        ...(converting?{sourceFrames:profile.frames,sourceTicks:profile.pictureTicks,frames,pictureTicks}:{}),
        warning,review,canMain,canReduce,constantAvailable,availableTicks,availableLevels,output:{...(levelMax===undefined?{}:{levelMax}),...(profileIdc===77?{profileIdc}:{}),...(reduce?{outputHeight:720}:{}),bitrate,bitrateMode,keySeconds,interval,audioId,...(quickTime?{localQuickTimeI420:true}:{}),...(software?{software:true}:{}),...(targetTicks===undefined?{}:{targetTicks})}};
    return {decision,inputPts,checkDescription,dec,enc,file:movie};
}
