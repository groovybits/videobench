// Local H.264 export and opt-in HEVC and AV1 Main MP4 from eligible AVC files. No URL
// or server. Keep the source presentation clock unless Output fps is requested.
import {readTrack,paint} from './engine/avc-clock.js?v=studio1815';

const MiB = 1024 * 1024;
const cap = 64 * MiB;
function check(ok, message) {
    if (!ok) throw new RangeError(message);
}

// readTrack validates offsets, edits, sample order and zero origin. The
// original media timescale and last sample duration aren't in its public API.
// Read only metadata, then cross-check both clocks before starting WebCodecs.
const clockHelp=' Export a continuous MOV or MP4 from the original and retry.';
const badClock = 'The movie index or track layout could not be verified.'+clockHelp;
const badTimes = 'Video frame times overlap or fall outside the track.'+clockHelp;
const badIntervals = 'The sample duration table is incomplete or invalid.'+clockHelp;
const badStart = 'The video start does not agree with the first picture.'+clockHelp;
const badSpan = 'The video duration does not agree with the frame times.'+clockHelp;
const badEdit = 'The track has an invalid edit, a gap or a speed change.'+clockHelp;
function header(view, offset, limit) {
    check(view.byteLength-offset>=8,badClock);
    const size = view.getUint32(offset);
    const prefix = size === 1 ? 16 : 8;
    check(view.byteLength-offset>=prefix,badClock);
    const length = size === 1 ? Number(view.getBigUint64(offset + 8)) : size;
    check(length >= prefix && length <= limit - offset, badClock);
    const type = String.fromCharCode(...new Uint8Array(view.buffer, view.byteOffset + offset + 4, 4));
    return {type, start:offset + prefix, end:offset + length};
}
function boxes(view, name, start = 0) {
    const matches = [];
    for (let i = start, n = 0; i < view.byteLength; n++) {
        check(n < 512, badClock);
        const box = header(view, i, view.byteLength);
        if (box.type === name) matches.push(new DataView(view.buffer, view.byteOffset + box.start, box.end - box.start));
        i = box.end;
    }
    return matches;
}
async function movieIndex(file, signal, generated = false, scanAudio = false) {
    const read = async (from, to) => {
        signal?.throwIfAborted();
        const bytes = await file.slice(from, to).arrayBuffer();
        signal?.throwIfAborted();
        return new DataView(bytes);
    };
    let moov, moovOffset, payload, brand, openMedia, mp4=false;
    const ranges=[];
    for (let i = 0, n = 0; i < file.size; n++) {
        check(n < 96, badClock);
        const prefix=await read(i,i+16);
        // A final source mdat can extend to EOF. Never infer a size for
        // nested boxes, an empty payload or an output under verification.
        const toEnd=!generated && moov && prefix.byteLength>=8 && prefix.getUint32(0)===0 &&
            prefix.getUint32(4)===0x6d646174 && file.size-i>8;
        if (toEnd) openMedia=i;
        const box = toEnd ? {type:'mdat',start:8,end:file.size-i} : header(prefix, 0, file.size - i);
        if (scanAudio) {
            check(box.type!=='moof','Use a complete, non-fragmented MOV or MP4.');
            if (box.type==='mdat') ranges.push({start:i+box.start,end:i+box.end});
        }
        // Require a single leading MP4 file type for the AV1 input path.
        // A filename alone cannot distinguish a renamed QuickTime movie.
        if (!generated && !scanAudio && box.type==='ftyp') {
            mp4=!n && box.start===8 && box.end>=20 && box.end<=1024 && !(box.end%4) &&
                /^(isom|iso[2-9]|mp4[12]|avc1)$/.test(String.fromCharCode(...new Uint8Array(prefix.buffer,8,4)));
            if (mp4) {
                const entries=await read(16,box.end);
                for (let j=0;j+4<=entries.byteLength;j+=4)
                    if (entries.getUint32(j)===0x71742020) mp4=false;
            }
        }
        if (!generated && scanAudio && box.type==='ftyp') {
            // Require a leading QuickTime major brand AND compatibility
            // entry before interpreting numeric languages. A later ftyp
            // invalidates that evidence. Bound this optional metadata read.
            brand=undefined;
            if (!n && box.start===8 && box.end>=20 && box.end<=1024 &&
                !(box.end%4) && prefix.getUint32(8)===0x71742020) {
                const compatible=await read(16,box.end);
                for (let j=0;j+4<=compatible.byteLength;j+=4)
                    if (compatible.getUint32(j)===0x71742020) brand='qt  ';
            }
        }
        if (generated) {
            check(n ? ['moov','free','mdat'].includes(box.type) : box.type==='ftyp',badClock);
            if (!n) {
                check(box.start===8 && box.end>=16,badClock);
                brand=String.fromCharCode(...new Uint8Array(prefix.buffer,8,4));
            }
            if (box.type==='mdat') {
                check(!payload && box.end>box.start,badClock);
                payload={start:i+box.start,end:i+box.end};
            }
        }
        if (box.type === 'moov') {
            check(!moov && box.end - box.start <= 8 * MiB, badClock);
            moovOffset = i + box.start;
            moov = await read(moovOffset, i + box.end);
            if (!generated && !scanAudio) break;
        }
        i += box.end;
    }
    check(moov && (!generated || payload),badClock);
    return {moov,moovOffset,payload,ranges,brand,openMedia,mp4};
}
// Decode only formats compiled into the phone worker. It still verifies
// progressive pictures, color, orientation and timestamps on every frame.
const codecs=new Map([
    ['avc1','H.264'],['avc3','H.264'],['hvc1','HEVC'],['hev1','HEVC'],
    ['dvh1','HEVC base layer'],['dvhe','HEVC base layer'],
    ['apch','ProRes 422 HQ'],['apcn','ProRes 422'],['apcs','ProRes 422 LT'],['apco','ProRes 422 Proxy']
]);
async function videoInfo(file, signal, phone = false, forCopy = false) {
    const {moov,moovOffset,ranges,openMedia,mp4}=await movieIndex(file,signal,false,phone);
    if (phone) check(ranges.length && !boxes(moov,'mvex').length,
        'Use a complete, non-fragmented MOV or MP4.');
    const tracks=boxes(moov,'trak').filter(t=>single(single(t,'mdia'),'hdlr').getUint32(8)===0x76696465);
    check(tracks.length===1,'Found '+tracks.length+' video tracks. Choose a file with one video track.');
    const media=single(tracks[0],'mdia');
    const mdhd=single(media,'mdhd');
    const table=single(single(media,'minf'),'stbl');
    const descriptions=single(table,'stsd');
    if (phone) {
        check(descriptions.getUint32(4)===1,'Video format changes within this track. Choose one continuous recording.');
        const entry=header(descriptions,8,descriptions.byteLength);
        check(entry.end===descriptions.byteLength,badClock);
        if (openMedia) {
            // An open-ended payload alone cannot prove a capture finished.
            const n=single(table,'stsz').getUint32(8), chunks=[];
            check(n>0 && n<=65536,badClock);
            collectChunks(table,n,chunks,true);
            check(chunks.every(({start,end})=>ranges.some(r=>start>=r.start && end<=r.end)),
                'Some video samples are missing from the recording. Choose the completed camera file.');
        }
        const codec=entry.type.replace(/[^a-z0-9 ._-]/gi,'?');
        check(codecs.has(codec),
            'This recording uses '+codec+'. Choose a compatible H.264, HEVC or ProRes 422 track in MOV or MP4.');
        return {mdhd,table,codec,track:tracks[0],moov,moovOffset,ranges,openMedia};
    }
    const entry = single(descriptions,'avc1',8);
    const pasp = boxes(entry, 'pasp', 78);
    let display;
    if (forCopy) {
        const hint='Cannot verify the pixel shape. Use a square-pixel copy without cropping.';
        check(!boxes(entry,'clap',78).length && pasp.length<=1,hint);
        if (pasp.length) {
            const p=pasp[0];
            check(p.byteLength===8,hint);
            const x=p.getUint32(0), y=p.getUint32(4);
            check(x>0 && y>0,hint);
            if (x!==y) display=anamorphicDisplay(entry,tracks[0],x,y);
        }
        if (!display) confirmSquareDisplay(entry,tracks[0]);
    } else check(!boxes(entry, 'clap', 78).length && pasp.length <= 1 &&
        (!pasp.length || pasp[0].getUint32(0) === pasp[0].getUint32(4)), 'Choose square pixels without cropping.');
    const tags = boxes(entry, 'colr', 78);
    let range709 = null;
    if (tags.length) {
        const c = tags[0], type = c.getUint32(0);
        check(tags.length === 1 && (type === 0x6e636c78 || type === 0x6e636c63) &&
            [1,2,5,6].includes(c.getUint16(4)) && [1,2,6,13].includes(c.getUint16(6)) &&
            [1,2,5,6].includes(c.getUint16(8)), 'Quick encode supports SDR video only.');
        if (type === 0x6e636c78 && [4,6,8].every(i => c.getUint16(i) === 1))
            range709 = Boolean(c.getUint8(10) & 128);
    }

    return {mdhd, table, entry, mp4, display, range709, untagged:!tags.length, moov, track:tracks[0]};
}

// Inspect frame_mbs_only_flag in each AVC SPS. Decoder output alone cannot
// distinguish progressive video from automatically deinterlaced fields.
function avcSignal(sps,readShape) {
    const message = 'Cannot verify progressive H.264.';
    check((sps[0] & 0x9f) === 7, message);
    const bytes = [];
    for (let i = 1; i < sps.length; i++) {
        if (sps[i] === 3 && sps[i-1] === 0 && sps[i-2] === 0) continue;
        bytes.push(sps[i]);
    }
    let pos = 0;
    function read(n = 1) {
        check(pos + n <= bytes.length * 8, message);
        let value = 0;
        while (n-- > 0) {
            value = value * 2 + ((bytes[pos >> 3] >>> (7 - (pos & 7))) & 1);
            pos++;
        }
        return value;
    }
    function ue() {
        let n = 0;
        while (!read()) check(++n <= 31, message);
        return 2 ** n - 1 + read(n);
    }
    const profile = read(8);
    check([66,77,88,100].includes(profile), message);
    read(16); ue(); // constraints, level, SPS id
    if (profile === 100) {
        check(ue() === 1 && ue() === 0 && ue() === 0, 'VMAF needs 8-bit 4:2:0 video.');
        read(); // qpprime_y_zero_transform_bypass_flag
        if (read()) for (let i = 0; i < 8; i++) {
            if (!read()) continue;
            let next = 8;
            for (let j = 0; next && j < (i < 6 ? 16 : 64); j++) {
                const code = ue();
                const delta = code % 2 ? (code + 1) / 2 : -code / 2;
                next = (next + delta + 256) & 255;
            }
        }
    }
    ue(); // log2_max_frame_num_minus4
    const poc = ue();
    check(poc <= 2, message);
    if (poc === 0) ue();
    if (poc === 1) {
        read(); ue(); ue();
        const count = ue();
        check(count <= 255, message);
        for (let i = 0; i < count; i++) ue();
    }
    ue(); read(); ue(); ue(); // reference count, gaps flag, size in macroblocks
    check(read(), 'Deinterlace this video before measuring VMAF.');
    read(); // direct_8x8_inference_flag
    if (read()) { ue(); ue(); ue(); ue(); } // cropping
    const vui=pos;
    if (!read()) return {bytes,start:vui,end:pos,absent:true};
    if (read()) {
        const sar=read(8);
        if (readShape) readShape(sar,sar===255?[read(16),read(16)]:undefined);
        else check(sar===0 || sar===1 || (sar===255 && read(16)===read(16)), 'Choose square-pixel AVC.');
    }
    if (read()) read(); // overscan
    const start=pos;
    let full, tags;
    if (read()) {
        read(3);
        full=read();
        if (read()) tags=[read(8),read(8),read(8)];
    }
    return {bytes,start,end:pos,full,tags};
}

// A missing or square pasp cannot overrule non-square AVC or track
// geometry. WebCodecs may return the coded size even when the SPS says
// otherwise. Check all declared sequences before authorizing a copy.
function confirmSquareDisplay(entry,track) {
    const fail='Conflicting or unverified picture shape. Export a square-pixel copy first.';
    const width=entry.getUint16(24), height=entry.getUint16(26);
    const tkhd=single(track,'tkhd'), start=tkhd.getUint8(0)===1?88:76;
    const w=tkhd.getUint32(start)/65536, h=tkhd.getUint32(start+4)/65536;
    if (w || h) check(w>0 && h>0 && Math.abs(w-h*width/height)<=1,fail);
    const record=single(entry,'avcC',78);
    const data=new Uint8Array(record.buffer,record.byteOffset,record.byteLength);
    const count=data[5]&31;
    check(count,fail);
    let pos=6;
    for (let i=0;i<count;i++) {
        const size=data[pos]*256+data[pos+1];
        pos+=2;
        check(size>0 && size<=4096 && pos+size<data.length,fail);
        try {
            avcSignal(data.subarray(pos,pos+size),(id,pair)=>{
                check(id===0 || id===1 || (pair && pair[0]>0 && pair[0]===pair[1]),fail);
            });
        } catch { throw new RangeError(fail); }
        pos+=size;
    }
}

// Only enable non-square AVC for an upright progressive movie whose
// sample entry, SPS and track dimensions agree. Do not guess from SD size.
// Produce a square-pixel copy. Existing review and transport rules stay separate.
function anamorphicDisplay(entry,track,x,y) {
    const fail='Conflicting or unverified anamorphic picture shape. Export a square-pixel copy first.';
    const width=entry.getUint16(24), h=entry.getUint16(26);
    const dw=width*x/y,w=2*Math.round(dw/2);
    check(dimensions(w,h) && dw/h>=.25 && dw/h<=4,fail);
    const tkhd=single(track,'tkhd'), start=tkhd.getUint8(0)===1?88:76;
    check(Math.abs(tkhd.getUint32(start)/65536-dw)<=1 &&
        tkhd.getUint32(start+4)===h*65536,fail);
    const record=single(entry,'avcC',78);
    const d=new Uint8Array(record.buffer,record.byteOffset,record.byteLength);
    const size=d[6]*256+d[7];
    check((d[5]&31)===1 && size>0 && size<=4096 && size+8<d.length,fail);
    let confirmed=false;
    avcSignal(d.subarray(8,size+8),(id,custom)=>{
        const ratios=[null,[1,1],[12,11],[10,11],[16,11],[40,33],[24,11],[20,11],
            [32,11],[80,33],[18,11],[15,11],[64,33],[160,99],[4,3],[3,2],[2,1]];
        const pair=custom || ratios[id];
        confirmed=!!pair && pair[0]>0 && pair[1]>0 && pair[0]*y===pair[1]*x;
    });
    check(confirmed,fail);
    return {w,h,dw,x,y};
}

function checkProgressive(sps) {
    const {full,tags}=avcSignal(sps);
    check(!full, 'VMAF needs limited-range video.');
    check(!tags || tags.every(v => v === 1 || v === 2), 'The AVC color description conflicts with BT.709.');
}

// WebKit can mark unchanged limited-range I420 samples as full range in
// the AVC header. Write the verified plane profile to both SPS and nclx.
// Preserve all other VUI fields, including timing and buffering parameters.
function pictureHeaders(avcc,{hlg,range709,sdrTags},decodeOnly=false) {
    const count=avcc[5]&31, result=Array.from(avcc.subarray(0,6));
    const tags=hlg ? [9,18,9] : sdrTags ?? [1,1,1];
    const binary=n=>n.toString(2).padStart(8,'0');
    const message='The encoder returned invalid picture headers.';
    check(count>0,message);
    let pos=6;
    for(let i=0;i<count;i++) {
        const length=avcc[pos]*256+avcc[pos+1];
        pos+=2;
        check(length>0 && length<=4096 && pos+length<=avcc.length,message);
        const sps=avcc.subarray(pos,pos+length);
        pos+=length;
        const {bytes,absent,start,end,full,tags:sourceTags}=avcSignal(sps);
        const bits=bytes.map(binary).join('').replace(/0+$/,'');
        check(end<bits.length && (!decodeOnly || full!==undefined),message);
        // video_signal_type_present, unspecified format, limited range, color description
        const signal=range709===null ? '110100' : '110101'+tags.map(binary).join('');
        const vui=absent ? '100'+signal+'000000' : signal;
        // For raw decode only, clear the range bit and neutralize existing
        // descriptions without adding fields or touching VUI timing.
        const updated=decodeOnly ? bits.slice(0,start+4)+'0'+(sourceTags?'1'+binary(2).repeat(3):'0')+bits.slice(end) :
            bits.slice(0,start)+vui+bits.slice(end);
        const nal=[sps[0]];
        for(let j=0;j<updated.length;j+=8) {
            const b=parseInt(updated.slice(j,j+8).padEnd(8,'0'),2);
            if(b<=3 && nal.at(-1)===0 && nal.at(-2)===0) nal.push(3);
            nal.push(b);
        }
        result.push(nal.length>>8,nal.length&255,...nal);
    }
    return Uint8Array.from(result.concat(Array.from(avcc.subarray(pos))));
}

// Require one displayed picture per MP4 sample. An input may carry
// bounded hidden inter frames. Never infer its color from the other deck.
// The scoring reader can accept per-picture screen tools on keys. Keep
// the stricter default for checking a newly encoded Mac review file.
export async function av1InputValidator(file,track,{screenKeys=false}={}) {
    const format='Choose a complete AV1 Main 8-bit MP4 with one progressive, square-pixel video track.';
    const color='AV1 needs explicit limited-range BT.709 SDR in both the MP4 and the sequence header.';
    const {moov,brand}=await movieIndex(file,undefined,true);
    const videos=boxes(moov,'trak').filter(t=>single(single(t,'mdia'),'hdlr').getUint32(8)===0x76696465);
    check(brand==='isom' && videos.length===1 && !track.turn,format);
    const video=videos[0], head=single(video,'tkhd'), start=head.getUint8(0)===1?88:76;
    const {codedWidth:w,codedHeight:h,description}=track.config;
    check(head.getUint32(start)===w*65536 && head.getUint32(start+4)===h*65536,format);
    const minf=single(single(video,'mdia'),'minf'), table=single(minf,'stbl');
    const descriptions=single(table,'stsd'), entry=single(descriptions,'av01',8);
    const dref=single(single(minf,'dinf'),'dref');
    check(header(descriptions,8,descriptions.byteLength).end===descriptions.byteLength &&
        entry.getUint16(6)===1 && dref.byteLength===20 && dref.getUint32(4)===1 &&
        single(dref,'url ',8).getUint32(0)===1,format);
    const tags=boxes(entry,'colr',78), tag=tags[0];
    check(tags.length===1 && tag.byteLength===11 && tag.getUint32(0)===0x6e636c78 &&
        [4,6,8].every(offset=>tag.getUint16(offset)===1) && tag.getUint8(10)===0,color);
    // Fail closed on HDR metadata, spatial transforms and unrecognized extensions.
    for(let pos=78,n=0;pos<entry.byteLength;n++) {
        check(n<8,format);
        const ext=header(entry,pos,entry.byteLength);
        check(['av1C','colr','pasp','fiel','btrt'].includes(ext.type),format);
        pos=ext.end;
    }
    const pasp=boxes(entry,'pasp',78), fields=boxes(entry,'fiel',78);
    check(pasp.length<=1 && fields.length<=1 &&
        pasp.every(p=>p.byteLength===8 && p.getUint32(0)>0 && p.getUint32(0)===p.getUint32(4)) &&
        fields.every(f=>f.byteLength===2 && f.getUint8(0)===1 && !f.getUint8(1)),format);
    check(track.rows.every((row,i)=>!i?row.key:row.us>track.rows[i-1].us),format);
    // Bound decoding work as well as presentation count. Each pass starts
    // from the original sequence and budget, including after a cancellation.
    return ()=>{
        const input={remaining:3600-track.rows.length,screenKeys};
        check(input.remaining>=0,'Use at most 3,600 AV1 pictures.');
        let sequence;
        return chunk=>{
            try { sequence=av1Sample(chunk,w,h,sequence,input).sequence; }
            catch {
                if (input.remaining<0) throw Error('Too many AV1 pictures including hidden frames. Choose a shorter excerpt.');
                throw Error('Unsupported AV1 picture or sequence. Use one visible picture per sample and explicit limited BT.709 SDR.');
            }
            if(chunk.type==='key') check(sequence.record.length===description.length &&
                sequence.record.every((v,i)=>v===description[i]),'The AV1 sequence differs from the MP4 configuration. Keep the original and choose a file with consistent AV1 headers.');
        };
    };
}

// Call after readTrack on the same File. Check the authored MP4 color tag,
// not a default inferred by the browser for an untagged source.
export async function checkScoringFile(file, track, assume709=false) {
    const {entry,range709,untagged} = await videoInfo(file);
    if (untagged) check(assume709, 'Missing color tags. Confirm limited BT.709 SDR only if you know the source, then retry.');
    else check(range709 === false, 'VMAF needs limited-range BT.709 SDR. Check the MP4 color tag.');
    const fields = boxes(entry, 'fiel', 78);
    check(fields.every(f => f.getUint8(0) === 1), 'Deinterlace this video before measuring VMAF.');
    const avcc = track.config.description;
    const count = avcc[5] & 31;
    check(count, 'Missing AVC sequence header for VMAF.');
    let pos = 6;
    for (let i = 0; i < count; i++) {
        const length = avcc[pos] * 256 + avcc[pos + 1];
        pos += 2;
        check(length && pos + length <= avcc.length, 'Invalid AVC sequence header for VMAF.');
        checkProgressive(avcc.subarray(pos,pos + length));
        pos += length;
    }
    return untagged;
}

// Each reviewed MediaRecorder take has a separate decode clock per track.
// Never guess the base offset or copy anything outside the adjoining mdat.
const badTake='Cannot verify this camera or screen recording. Save the original and try another take.';
function recordedTrack(moov,id,hz) {
    const entries=boxes(single(moov,'mvex'),'trex').filter(t=>t.getUint32(4)===id);
    const [trex]=entries;
    check(entries.length===1 && trex.byteLength===24 && trex.getUint32(8)===1,badTake);
    return {id,hz,trex,rows:[],deltas:[],ticks:0,last:0};
}

function recordedFragment(track,trafs,base,start,end) {
    const {id,hz,trex,rows,deltas,channels}=track;
    const matches=trafs.filter(t=>single(t,'tfhd').getUint32(4)===id);
    if (!matches.length) return; // Some tail fragments contain only one track.
    check(matches.length===1,badTake);
    const traf=matches[0], tfhd=single(traf,'tfhd'), flags=tfhd.getUint32(0);
    // WebKit explicitly selects audio description 1. No alternate
    // descriptions, composition offsets, external payloads or encryption.
    check((flags & ~(channels?0x3a:0x38))===0x20000 && (!(flags&2) || tfhd.getUint32(8)===1) &&
        !['senc','saiz','saio'].some(name=>boxes(traf,name).length),badTake);
    const durationOffset=flags&2?12:8;
    const sizeOffset=durationOffset+(flags&8?4:0);
    const flagOffset=sizeOffset+(flags&16?4:0);
    check(flagOffset+(flags&32?4:0)===tfhd.byteLength,badTake);
    const duration=flags&8?tfhd.getUint32(durationOffset):trex.getUint32(12);
    const size=flags&16?tfhd.getUint32(sizeOffset):trex.getUint32(16);
    const defaults=flags&32?tfhd.getUint32(flagOffset):trex.getUint32(20);
    const tfdt=single(traf,'tfdt'), wide=tfdt.getUint8(0);
    check(wide<=1 && tfdt.byteLength===(wide?12:8) && tfdt.getUint32(0)===wide*0x1000000,badTake);
    const time=wide?Number(tfdt.getBigUint64(4)):tfdt.getUint32(4);
    track.origin??=time;
    const badTime='Cannot verify the take’s fragment start times. Save the original and try another take.';
    check(Number.isSafeInteger(time) && time-track.origin<0xffffffff,badTime);
    if (rows.length) {
        // Chromium estimates the final hold of each fragment. Preserve
        // the next fragment's actual start on both clocks.
        const previous=track.ticks-deltas.at(-1);
        track.ticks=time-track.origin;
        check(track.ticks>previous,badTime);
        deltas[deltas.length-1]=track.ticks-previous;
    }
    const runs=boxes(traf,'trun');
    check(runs.length,badTake);
    for (const run of runs) {
        const mask=run.getUint32(0), n=run.getUint32(4);
        check((mask & ~0x1000704)===1 && (!(mask&4) || !(mask&1024)) && n,badTake);
        if (channels) check(rows.length+n<=6000,badTake);
        else check(rows.length+n<=3600,'This take exceeds the browser limit of 3,600 pictures. Try a shorter recording.');
        let offset=base+run.getInt32(8), pos=12;
        const word=()=>{const value=run.getUint32(pos);pos+=4;return value;};
        const first=mask&4?word():defaults;
        check(offset>=start && offset>=track.last,badTake);
        for (let i=0;i<n;i++) {
            const delta=mask&256?word():duration, bytes=mask&512?word():size;
            const sampleFlags=mask&1024?word():i?defaults:first;
            const key=!(sampleFlags&0x10000), us=Math.round(track.ticks*1e6/hz);
            check(delta && track.ticks+delta<0xffffffff && (!rows.length || us>rows.at(-1).us),
                'Cannot verify the take’s frame intervals. Save the original and try another take.');
            check(bytes && bytes<=4*MiB && offset+bytes<=end && (rows.length || key),badTake);
            if (channels) check(key && bytes>=2 && bytes<=768*channels,badTake);
            rows.push({us,key,offset,size:bytes});
            deltas.push(delta);
            track.ticks+=delta;
            offset+=bytes;
        }
        check(pos===run.byteLength,badTake);
        track.last=offset;
    }
}

function recordedAudioTrack(moov,track,videoID) {
    const tkhd=single(track,'tkhd'), wide=tkhd.getUint8(0), id=tkhd.getUint32(wide?20:12);
    const media=single(track,'mdia'), info=single(media,'minf'), table=single(info,'stbl');
    const mdhd=single(media,'mdhd'), hz=mdhd.getUint32(mdhd.getUint8(0)===1?20:12);
    const dref=single(single(info,'dinf'),'dref'), url=single(dref,'url ',8);
    // Chromium appends a single NUL to an otherwise empty local URL.
    check(wide<=1 && id && id!==videoID && mdhd.getUint8(0)<=1 && !boxes(track,'edts').length &&
        dref.getUint32(4)===1 && url.getUint32(0)===1 && dref.byteLength===16+url.byteLength &&
        (url.byteLength===4 || (url.byteLength===5 && !url.getUint8(4))) &&
        single(table,'stsz').getUint32(8)===0 &&
        !['ctts','senc','saiz','saio'].some(name=>boxes(table,name).length),badTake);
    return {...recordedTrack(moov,id,hz),...aacConfig(table,hz,true)};
}

async function recordedAudio(file,signal,video,audio) {
    const {hz,rows,deltas,channels,config,ticks:duration}=audio;
    check(rows.length && duration<=hz*120+4096,badTake);
    let end=0;
    for (const row of [...rows,...video.rows].sort((a,b)=>a.offset-b.offset)) {
        check(row.offset>=end,badTake);
        end=row.offset+row.size;
    }
    // Chrome timestamps real-time AAC packets with a little jitter. Keep
    // those PTS exactly. Reject discontinuities or cumulative drift over
    // one frame rather than inferring a constant 1024-sample spacing.
    let elapsed=0;
    const runs=[];
    for (const delta of deltas) {
        elapsed+=delta-1024;
        check(Math.abs(delta-1024)<=256 && Math.abs(elapsed)<=1024,badTake);
        if (runs.at(-1)===delta) runs[runs.length-2]++;
        else runs.push(1,delta);
    }
    // Video starts at zero on B. Preserve WebKit's AAC pre-roll in a
    // sample-accurate edit instead of shifting the sound later by a frame.
    const start=Math.round(video.origin/video.hz*hz)-audio.origin;
    const videoSpan=Math.round(video.ticks/video.hz*hz), span=duration-start;
    check(Number.isSafeInteger(start) && start>=0 && start<=4096 && span>0 &&
        Math.abs(span-videoSpan)<=Math.round(hz/4),badTake);
    const sizes=rows.map(row=>row.size), parts=rows.map(({offset,size})=>({start:offset,end:offset+size}));
    return loadAAC(file,signal,{hz,movieHz:hz,duration,span,edit:start?{start,span}:null,
        channels,config,sizes,runs,parts},videoSpan);
}

// Leave arbitrary uploaded fragments, VMAF and the general movie reader on
// their existing input profiles. Only reviewed local takes use this reader.
async function recordedAVC(file,signal,copyAudio=true) {
    const bad=badTake;
    const {moov,track,mdhd,table,entry,range709}=await videoInfo(file,signal);
    const tkhd=single(track,'tkhd'), wide=tkhd.getUint8(0), id=tkhd.getUint32(wide?20:12);
    const matrix=[65536,0,0,0,65536,0,0,0,1073741824];
    const hz=mdhd.getUint32(mdhd.getUint8(0)===1?20:12);
    const stsd=single(table,'stsd');
    check(wide<=1 && matrix.every((v,i)=>tkhd.getInt32((wide?52:40)+4*i)===v) &&
        id && hz && !boxes(track,'edts').length && boxes(moov,'mvex').length===1 &&
        single(table,'stsz').getUint32(8)===0 && stsd.getUint32(4)===1 &&
        header(stsd,8,stsd.byteLength).end===stsd.byteLength && entry.getUint16(6)===1,bad);
    const codedWidth=entry.getUint16(24), codedHeight=entry.getUint16(26);
    const avcc=single(entry,'avcC',78);
    check(avcc.byteLength>=7 && avcc.byteLength<=65536 && avcc.getUint8(0)===1,bad);
    const description=new Uint8Array(avcc.buffer,avcc.byteOffset,avcc.byteLength).slice();
    const codec='avc1.'+Array.from(description.slice(1,4),x=>x.toString(16).padStart(2,'0')).join('');
    const video=recordedTrack(moov,id,hz);
    const tracks=boxes(moov,'trak');
    const sound=tracks.filter(t=>single(single(t,'mdia'),'hdlr').getUint32(8)===0x736f756e);
    let audio, sequence=0, metadata=0;
    // Unsupported sound never prevents an explicit video-only copy.
    if (copyAudio && sound.length===1 && tracks.length===2) {
        try { audio=recordedAudioTrack(moov,sound[0],id); }
        catch (error) { if (!(error instanceof RangeError)) throw error; }
    }
    async function read(from,to) {
        signal.throwIfAborted();
        const view=new DataView(await file.slice(from,to).arrayBuffer());
        signal.throwIfAborted();
        return view;
    }
    for (let p=0,n=0;p<file.size;n++) {
        check(n<512,bad);
        const top=header(await read(p,p+16),0,file.size-p);
        if (top.type==='moof') {
            metadata+=top.end;
            check(metadata<=8*MiB,bad);
            const moof=await read(p+top.start,p+top.end), m=p+top.end;
            const data=header(await read(m,m+16),0,file.size-m);
            check(data.type==='mdat',bad);
            check(single(moof,'mfhd').getUint32(4)===++sequence,bad);
            const trafs=boxes(moof,'traf');
            recordedFragment(video,trafs,p,m+data.start,m+data.end);
            if (audio) try {
                check(trafs.every(t=>[id,audio.id].includes(single(t,'tfhd').getUint32(4))),bad);
                recordedFragment(audio,trafs,p,m+data.start,m+data.end);
            } catch (error) {
                if (!(error instanceof RangeError)) throw error;
                audio=null;
            }
            p=m+data.end;
        } else {
            check(n===0?top.type==='ftyp':n===1?top.type==='moov':top.type==='mfra' && p+top.end===file.size,bad);
            p+=top.end;
        }
    }
    const {rows,ticks,deltas}=video;
    check(rows.length,bad);
    checkLength(rows.length,ticks/hz);
    const recording={hz,ticks,order:rows,deltas,range709,hasAudio:!!sound.length};
    if (audio) try { recording.audio=await recordedAudio(file,signal,video,audio); }
    catch (error) {
        signal.throwIfAborted();
        if (!(error instanceof RangeError)) throw error;
    }
    return {rows,config:{codec,description,codedWidth,codedHeight},recording,table};
}

// Report only facts from the current take. AAC that Quick MP4 can keep
// need not have the regular presentation clock required by the TS reader.
export async function inspectCameraRecording(file,signal=new AbortController().signal) {
    check(file.type==='video/mp4' && file.size>0 && file.size<=256*MiB,badTake);
    const {moov}=await movieIndex(file,signal);
    if (!boxes(moov,'mvex').length) return {status:'movie'};
    const {recording,table}=await recordedAVC(file,signal);
    const {audio,hz,ticks}=recording;
    const result={status:!recording.hasAudio?'absent':audio?'compatible':'unsupported'};
    try {
        // A tag describes the source, not the decoded pixels or a future
        // export. Do not infer missing tags or arbitrate conflicting ones.
        const {tags,full}=avcColorInfo(table);
        result.fullSrgb=full===1 && tags[0]===1 && tags[1]===13 && tags[2]===1;
    } catch (error) {
        if (!(error instanceof RangeError)) throw error;
    }
    if (audio) {
        // span includes the recording's preroll adjustment. The final
        // packet's hold describes a track end, not a following timestamp.
        result.audioEndMs=Math.round(1000*(audio.span/audio.movieHz-ticks/hz));
        const {runs}=audio;
        result.variableAAC=runs.some((n,i)=>i%2 && n!==runs[1] &&
            (i<runs.length-1 || runs[i-1]>1));
    }
    return result;
}

export async function recordingAudioStatus(file,signal) {
    return (await inspectCameraRecording(file,signal)).status;
}

// Cut on the presentation clock. A variable-rate clip can hit either limit
// first. Keep a picture that starts before 120 s, ending its hold at the cut.
function recordingPrefix(times,hz,duration) {
    check(times[0]===0 && times.every((t,i)=>Number.isSafeInteger(t) && t<duration &&
        (!i || t>times[i-1])),badTimes);
    const ticks=Math.min(duration,120*hz,times[3600]??duration);
    let count=Math.min(3600,times.length);
    while(count && times[count-1]>=ticks) count--;
    check(count>0,badClock);
    const trim=ticks<duration ? {sourceFrames:times.length,sourceSeconds:duration/hz,
        frames:count,seconds:ticks/hz} : undefined;
    return {ticks,count,trim};
}

async function videoClock(file, rows, signal, rendered=false) {
    const {mdhd,table,track,moov,mp4,display,range709=null} = await videoInfo(file, signal, rendered,!rendered);
    const {count:samples,hz,duration:span}=sampleClock(mdhd,table,65536);
    const wide = mdhd.getUint8(0) === 1;
    const duration = wide ? Number(mdhd.getBigUint64(24)) : mdhd.getUint32(16);

    // B pictures can be presented out of decode order. Derive each output
    // interval from adjacent presentation times, including any actual gap.
    const order = [...rows].sort((a,b) => a.us - b.us);
    const base = order[0].pts;
    if (span!==duration) {
        // FFmpeg can declare one extra frame in mdhd. Prove the whole
        // presentation independently before using the sample span.
        const frame=span/samples;
        check(!rendered && mp4 && rows.length===samples && Number.isSafeInteger(frame) &&
            Number.isSafeInteger(duration) && duration-span===frame &&
            rows.some((row,i)=>i>0 && row.pts<rows[i-1].pts),badSpan);
        const stts=single(table,'stts');
        for(let i=12;i<stts.byteLength;i+=8) check(stts.getUint32(i)===frame,badSpan);
        const edit=sourceEdit(track), movieHz=movieRate(moov), times=[];
        // Allow either rounding direction by less than one movie tick.
        check(edit && edit.start===base && BigInt(frame)*BigInt(movieHz)>BigInt(hz) && BigInt(edit.span)*BigInt(hz)>BigInt(span)*BigInt(movieHz)-BigInt(hz) &&
            BigInt(edit.span)*BigInt(hz)<BigInt(span)*BigInt(movieHz)+BigInt(hz),badSpan);
        checkVideoOrigin(track,table,movieHz,span,hz,65536,times,edit);
        check(times.length===samples && times.every((pts,i)=>pts===i*frame && pts===order[i].pts-base),badSpan);
    }
    const {ticks,count,trim}=recordingPrefix(order.map(row=>row.pts-base),hz,span);
    check(ticks<0xffffffff,badClock);
    order.length=count;
    const deltas = order.map((row,i) => {
        const next = order[i + 1]?.pts ?? base + ticks;
        check(next > row.pts && Math.round((row.pts - base) * 1e6 / hz) === row.us, badTimes);
        return next - row.pts;
    });
    // A B picture inside the prefix can depend on a later-presented picture
    // earlier in decode order. Feed those references but never write them.
    let decodeCount=rows.length;
    while(rows[decodeCount-1].pts-base>=ticks) decodeCount--;
    check(decodeCount-count<24,badClock);
    const skip=new Set(rows.slice(0,decodeCount).filter(r=>r.pts-base>=ticks).map(r=>r.us));
    return {hz, ticks, order, deltas, range709,mp4,trim,decodeCount,skip,display};
}

// Use the declared sample count and duration to detect truncated decodes.
// MOV composition offsets can include preroll. Start the output clock on
// the first displayed picture and retain each actual interval in µs.
function sampleClock(mdhd,table,maximum,subtitle=false) {
    check(mdhd.byteLength>=20 && mdhd.getUint8(0)<=1 && (!mdhd.getUint8(0) || mdhd.byteLength>=32),badSpan);
    const hz=mdhd.getUint32(mdhd.getUint8(0)===1 ? 20 : 12);
    const stts=single(table,'stts'), size=single(table,'stsz');
    check(size.byteLength>=12 && stts.byteLength>=8 && !stts.getUint32(0),badIntervals);
    const count=size.getUint32(8);
    check(count>0 && count<=maximum,'The track needs between 1 and '+maximum+' samples. Try a shorter copy.');
    const n=stts.getUint32(4);
    check(hz && n && n<=count && stts.byteLength===8+n*8,badIntervals);
    let frames=0, duration=0;
    for(let i=0;i<n;i++) {
        const run=stts.getUint32(8+8*i), delta=stts.getUint32(12+8*i);
        check(run && (delta || (subtitle && i===n-1)) && frames+run<=count,badIntervals);
        frames+=run;
        duration+=run*delta;
    }
    check(frames===count && duration>0 && Number.isSafeInteger(duration),badIntervals);
    return {count,hz,duration};
}

// Use the container only to nominate a pair for local HLG decoding.
// No media samples are read here. The worker still checks each picture's
// actual transfer, geometry and clock before it can be compared.
export async function hlgPreviewCount(file, signal) {
    const {mdhd,table,codec,track,moov}=await videoInfo(file,signal,true);
    if (!['hvc1','hev1','avc1','avc3'].includes(codec)) return 0;
    const entry=single(single(table,'stsd'),codec,8);
    const tags=boxes(entry,'colr',78);
    if (tags.length!==1) return 0;
    const c=tags[0];
    if (c.byteLength!==11 || c.getUint32(0)!==0x6e636c78 || c.getUint16(4)!==9 ||
        c.getUint16(6)!==18 || c.getUint16(8)!==9 || c.getUint8(10)!==0) return 0;
    const {count,hz,duration}=sampleClock(mdhd,table,4096);
    if (count<3 || duration>300*hz) return 0;
    checkVideoOrigin(track,table,movieRate(moov),duration,hz,4096);
    return count;
}

async function phoneClock(file, signal) {
    const {mdhd,table,codec,track,moov}=await videoInfo(file,signal,true);
    const {hz,duration}=sampleClock(mdhd,table,65536);
    const times=[], movieHz=movieRate(moov), edit=sourceEdit(track,hz,movieHz,true);
    const display=checkVideoOrigin(track,table,movieHz,duration,hz,65536,times,edit);
    const prefix=recordingPrefix(times,hz,display);
    const ticks=Math.round(prefix.ticks/hz*1e6);
    const expectedUs=times.slice(0,prefix.count).map(t=>Math.round(t/hz*1e6));
    check(expectedUs.every((t,i)=>t<ticks && (!i || t>expectedUs[i-1])),badTimes);
    // The MOV reader converts an empty edit to media ticks before decoding.
    // Validate that start separately from the relative clock of the copy.
    const videoDelay=edit?.delay??0;
    const firstUs=Math.round(Math.round(videoDelay/movieHz*hz)/hz*1e6);
    if(videoDelay) {
        check(firstUs>0,badStart);
        const declared=mdhd.getUint8(0)?Number(mdhd.getBigUint64(24)):mdhd.getUint32(16);
        check(declared===duration || declared===display,badSpan);
    }
    return {codec,count:prefix.count,hz:1000000,ticks,videoDelay,firstUs,
        trim:prefix.trim,expectedUs,
        order:[],deltas:[],range709:false};
}

function checkLength(count,seconds) {
    const max=Math.max(1,Math.min(120,Math.floor(3600*seconds/count)));
    check(seconds<=120 && count<=3600,'This clip has '+count+' frames in '+seconds.toFixed(1)+
        ' s. Browser limits are 3,600 frames and 120 s. Try a trimmed copy of about '+max+' s or less.');
}

function single(view,type,start=0) {
    const hits=boxes(view,type,start);
    check(hits.length===1,'The movie index has a missing or duplicate '+type+' box.'+clockHelp);
    return hits[0];
}

// Our two MP4 writers use one contiguous payload and 32-bit chunk offsets.
// Reconcile every track against it without loading any entire media samples.
function collectChunks(table,count,chunks,source=false,samples) {
    const sizes=single(table,'stsz'), fixed=sizes.getUint32(4);
    const wide=boxes(table,'co64').length>0;
    check(!wide || (source && !boxes(table,'stco').length),badClock);
    const offsets=single(table,wide?'co64':'stco'), n=offsets.getUint32(4);
    const layout=single(table,'stsc'), changes=layout.getUint32(4);
    check(sizes.byteLength===12+(fixed?0:count*4) &&
        n>0 && n<=count && offsets.byteLength===8+n*(wide?8:4) && changes>0 &&
        changes<=n && layout.byteLength===8+changes*12,badClock);
    let pos=0, run=0, amount=0, last=0;
    for(let i=1;i<=n;i++) {
        if(run<changes && layout.getUint32(8+12*run)===i) {
            amount=layout.getUint32(12+12*run);
            check(layout.getUint32(16+12*run)===1,badClock);
            run++;
        }
        const start=wide?Number(offsets.getBigUint64(8*i)):offsets.getUint32(4+4*i);
        check(amount && pos+amount<=count && start>=last,badClock);
        last=start;
        for(let j=0;j<amount;j++,pos++) {
            const size=fixed||sizes.getUint32(12+4*pos);
            check(size && size<=cap,badClock);
            samples?.push({start:last,end:last+size});
            last+=size;
        }
        chunks.push({start,end:last});
    }
    check(pos===count && run===changes,badClock);
}

// Completed Bench outputs only. Track presence says nothing about audibility,
// subtitle contents, burned-in text or captions inside the video bitstream.
export async function renditionMetadata(file,signal,container,expectedAAC) {
    check(file instanceof Blob && file.size>0 && file.size<=cap,badClock);
    const {moov,payload,brand}=await movieIndex(file,signal,true);
    if (container!==undefined) check((container==='mov' && brand==='qt  ') || (container==='mp4' && brand==='isom'),
        'The movie container did not match the recording settings.');
    const tracks=boxes(moov,'trak'), chunks=[], movie=single(moov,'mvhd');
    const movieHz=movie.getUint32(movie.getUint8(0)===1?20:12);
    check(tracks.length<=8 && !boxes(moov,'mvex').length && movie.byteLength>=100 && movieHz,badClock);
    let width,height,hasAudio=false,hasCaptions=false;
    const recording={};
    for(const track of tracks) {
        const media=single(track,'mdia'), info=single(media,'minf'), table=single(info,'stbl');
        const handler=single(media,'hdlr');
        const type=String.fromCharCode(...[8,9,10,11].map(i=>handler.getUint8(i)));
        const dref=single(single(info,'dinf'),'dref');
        check(dref.byteLength===20 && dref.getUint32(4)===1 && single(dref,'url ',8).getUint32(0)===1,badClock);
        const edits=boxes(track,'edts');
        let span;
        if(edits.length && type!=='soun') {
            const list=single(edits[0],'elst'), wide=list.getUint8(0);
            check(edits.length===1 && wide<=1 && list.getUint32(4)===1 &&
                list.byteLength===(wide?28:20) && list.getInt32(wide?16:12)>=0 &&
                list.getUint32(wide?24:16)===65536,badClock);
            span=wide?Number(list.getBigUint64(8)):list.getUint32(8);
            check(Number.isSafeInteger(span) && span>0,badClock);
        }
        const descriptions=single(table,'stsd'), box=header(descriptions,8,descriptions.byteLength);
        const entry=single(descriptions,box.type,8);
        check(descriptions.getUint32(4)===1 && box.end===descriptions.byteLength && entry.getUint16(6)===1,badClock);
        const subtitle=['sbtl','subt','text','clcp'].includes(type);
        if(type==='vide') {
            check(!width && ['avc1','hvc1','hev1','av01'].includes(box.type),badClock);
            const avc=box.type==='avc1', av1=box.type==='av01';
            const config=single(entry,avc?'avcC':av1?'av1C':'hvcC',78);
            width=entry.getUint16(24);
            height=entry.getUint16(26);
            check(width>=16 && height>=16 && width*height<=8294400 &&
                config.byteLength>=(avc || av1?7:23) && config.getUint8(0)===(av1?129:1),badClock);
        } else if(type==='soun') {
            check(!hasAudio && box.type==='mp4a' && entry.byteLength>=28,badClock);
            hasAudio=true;
        } else {
            check(subtitle && ['tx3g','text','wvtt','stpp','c608','c708'].includes(box.type),badClock);
            hasCaptions=true;
        }
        const mdhd=single(media,'mdhd'), wide=mdhd.getUint8(0);
        const {count,hz,duration}=sampleClock(mdhd,table,100000,subtitle);
        if(type==='soun') {
            const edit=sourceEdit(track,hz,movieHz);
            if (container) {
                recording.audioHz=hz;
                recording.channels=aacConfig(table,hz).channels;
                if (expectedAAC) {
                    // Compare every written packet interval, including recorder
                    // jitter and the short last packet. Equal duration alone
                    // would miss a displaced edit or a pair of opposite shifts.
                    const runs=single(table,'stts'), expected=expectedAAC.edit;
                    const span=single(track,'tkhd').getUint32(20);
                    check(movieHz===expectedAAC.movieHz && hz===expectedAAC.hz && span===expectedAAC.span &&
                        duration===expectedAAC.duration && count===expectedAAC.sizes.length &&
                        edit?.start===expected?.start && edit?.span===expected?.span && edit?.delay===expected?.delay &&
                        !boxes(table,'ctts').length && runs.byteLength===8+expectedAAC.runs.length*4 &&
                        expectedAAC.runs.every((n,i)=>n===runs.getUint32(8+i*4)),
                        'AAC timing differs from the planned copy. Both decks are unchanged.');
                    recording.audioStartMs=1000*(edit?.delay??0)/movieHz;
                    recording.audioEndMs=1000*span/movieHz;
                    recording.audioPackets=count;
                }
            }
        }
        if(type==='vide' && container) {
            recording.videoSeconds=duration/hz;
            if (expectedAAC) check(single(track,'tkhd').getUint32(20)===expectedAAC.videoSpan,
                'The recorded picture span changed. Both decks are unchanged.');
        }
        check(wide<=1 && duration===(wide?Number(mdhd.getBigUint64(24)):mdhd.getUint32(16)),badClock);
        if(type==='vide' && span!==undefined) check(Math.abs(span-duration/hz*movieHz)<=1,badClock);
        collectChunks(table,count,chunks);
    }
    let next=payload.start;
    for(const chunk of chunks.sort((a,b)=>a.start-b.start)) {
        check(chunk.start===next,badClock);
        next=chunk.end;
    }
    check(width && next===payload.end,badClock);
    return {width,height,hasAudio,hasCaptions,...recording};
}

// TS has no final sample duration table. Estimate only the last picture's
// hold from the median cadence. Every picture's start remains its decoded PTS.
function programClock(times) {
    const intervals=times.slice(1).map((time,i)=>time-times[i]).sort((a,b)=>a-b);
    const ticks=times.at(-1)+intervals[Math.floor(intervals.length/2)];
    check(Number.isSafeInteger(ticks) && ticks>times.at(-1),'Invalid TS presentation times.');
    checkLength(times.length,ticks/1000000);
    return {count:times.length,times,hz:1000000,ticks,order:[],deltas:[],range709:false};
}

// AVAssetWriter can end a QuickTime visual sample description with a
// four-byte zero after its extensions. Only recognize it at a box boundary.
// Retain the same backing bytes for the temporary decoder view.
function cameraEntry(entry) {
    const end=entry.byteLength;
    const invalid='The camera video format description is incomplete. Both decks are unchanged.';
    check(end>=78,invalid);
    let last;
    for(let pos=78,n=0;pos<end;n++) {
        if(n && end-pos===4 && entry.getUint32(pos)===0)
            return {entry:new DataView(entry.buffer,entry.byteOffset,pos),last};
        check(n<512 && end-pos>=8,invalid);
        last=pos;
        pos=header(entry,pos,end).end;
    }
    return {entry};
}

class UnsupportedColor extends RangeError {}
const colorHelp='This recording uses conflicting or unsupported color tags. Export a limited-range BT.709 SDR copy from the original, then open it on the source deck.';

// Record can preserve more SDR descriptions than the scoring decoder.
// Validate the container and AVC signal together before making a temporary
// decoder view. The raw YUV decoder does no range, matrix or transfer
// conversion. Keep the original tags separately for the encoder and muxer.
function avcColorInfo(table) {
    const {entry}=cameraEntry(single(single(table,'stsd'),'avc1',8));
    check(!['mdcv','clli','dvcC','dvvC','dvwC','sinf'].some(name=>boxes(entry,name,78).length),colorHelp);
    const colors=boxes(entry,'colr',78), c=colors[0];
    check(!colors.length || colors.length===1 && (
        c.byteLength===10 && c.getUint32(0)===0x6e636c63 ||
        c.byteLength===11 && c.getUint32(0)===0x6e636c78 && !(c.getUint8(10)&127)),colorHelp);
    const config=single(entry,'avcC',78);
    const a=new Uint8Array(config.buffer,config.byteOffset,config.byteLength);
    const length=a[6]*256+a[7];
    check(a.length<=65536 && a[0]===1 && (a[4]&3)===3 && (a[5]&31)===1 &&
        length>0 && length<=4096 && length+8<a.length,colorHelp);
    const sps=avcSignal(a.subarray(8,length+8));
    // QuickTime nclc has no range bit. If neither header supplies a
    // range, AVC infers video_full_range_flag = 0. Explicit flags must agree.
    const range=c?.byteLength===11 ? c.getUint8(10)>>7 : undefined;
    check(range===undefined || sps.full===undefined || range===sps.full,colorHelp);
    const full=range??sps.full??0;
    const tags=[4,6,8].map((offset,i)=>{
        const outer=c?.getUint16(offset)??2, inner=sps.tags?.[i]??2;
        check(outer===2 || inner===2 || outer===inner,colorHelp);
        return outer===2 ? inner : outer;
    });
    return {tags,full,range,sps,c,a};
}

const transportColorHelp='This transport preview supports BT.709 SDR. Choose an MP4 copy instead. B is unchanged.';
const transportColorMissing='This H.264 file has no color description. Choose a BT.709 SDR source for MPEG-TS, or try an MP4 copy.';

// Read headers only. The local transport route uses the planar decoder even
// for files the simple MP4 route would hand to the browser's video decoder.
export async function inspectTransportVideo(file,signal) {
    const {codec,table}=await videoInfo(file,signal,true);
    const source=codecs.get(codec)+' · Local decoder';
    if (codec!=='avc1') return source;
    let info;
    try {
        info=avcColorInfo(table);
    } catch(error) {
        if (error.message===colorHelp) throw error;
        // The header reader only handles a subset of AVC profiles. The
        // existing plane decoder still checks other profiles at encode time.
        return source+' · Color checked during encoding';
    }
    check(info.tags.some(value=>value!==2),transportColorMissing);
    check(info.tags.every(value=>value===1 || value===2),transportColorHelp);
    return source;
}

async function phoneSDR(file,count,signal,heartbeat) {
    const {table,moov,moovOffset,ranges}=await videoInfo(file,signal,true);
    const {tags,full,range,sps,c,a}=avcColorInfo(table);
    const colorSpace={primaries:({1:'bt709',5:'bt470bg',6:'smpte170m',12:'smpte432'})[tags[0]],
        transfer:({1:'bt709',6:'smpte170m',13:'iec61966-2-1'})[tags[1]],
        matrix:({1:'bt709',5:'bt470bg',6:'smpte170m'})[tags[2]],fullRange:false};
    // Keep code 2 (unspecified) in the output SPS and nclx wherever both
    // sources omit a component. Never replace a missing component with 709.
    check(tags.some(v=>v!==2) && [colorSpace.primaries,colorSpace.transfer,colorSpace.matrix]
        .every((value,i)=>value || tags[i]===2),colorHelp);

    // avc1 must keep parameter sets in the sample description. Refuse any
    // in-band replacement that could change the verified colors mid-clip.
    const samples=[], chunks=[];
    collectChunks(table,count,chunks,true,samples);
    check(chunks.every(({start,end})=>ranges.some(r=>start>=r.start && end<=r.end)),badClock);
    // Chunks are ordered and non-overlapping. Reuse a bounded read window
    // instead of making a separate file request for each phone frame.
    let windowStart, buffer;
    for(const {start,end} of samples) {
        signal.throwIfAborted();
        check(end-start<=4*MiB,colorHelp);
        if(!buffer || end>windowStart+buffer.byteLength) {
            windowStart=start;
            buffer=await file.slice(start,start+4*MiB).arrayBuffer();
            signal.throwIfAborted();
            heartbeat(true);
        }
        checkCameraSample(new DataView(buffer,start-windowStart,end-start));
    }
    // The worker copies planar bytes without scaling their range. Neutralize
    // the checked headers on a private view only. Keep all offsets identical.
    if(c) {
        for(const offset of [4,6,8]) c.setUint16(offset,2);
        if(range!==undefined) c.setUint8(10,0);
    }
    if(sps.tags || sps.full) {
        const updated=pictureHeaders(a,{},true);
        check(updated.length===a.length,colorHelp);
        a.set(updated);
    }
    const input=new File([file.slice(0,moovOffset),moov,file.slice(moovOffset+moov.byteLength)],
        file.name,{type:file.type});
    if(!full) return {input,tags,colorSpace};
    // Map full-range AVC to limited I420 exactly once before submitting it
    // to the encoder. Preserve neutral chroma, primaries, transfer and matrix.
    const y=Uint8Array.from({length:256},(_,v)=>16+Math.round(v*219/255));
    const uv=Uint8Array.from({length:256},(_,v)=>128+Math.round((v-128)*224/255));
    function toLimited(bytes,area) {
        check(bytes.length===area*3/2,colorHelp);
        for(let i=0;i<area;i++) bytes[i]=y[bytes[i]];
        for(let i=area;i<bytes.length;i++) bytes[i]=uv[bytes[i]];
    }
    return {input,tags,colorSpace,toLimited};
}

function readPicture(worker,request,onScan) {
    return new Promise((resolve,reject)=>{
        worker.onmessage=({data})=>{
            if (data.scanned) { onScan?.(data.scanned); return; }
            if (!data.error) return resolve(data);
            reject(data.error.startsWith('The color profile is unsupported.') ?
                new UnsupportedColor(colorHelp) : Error(data.error));
        };
        worker.onerror=worker.onmessageerror=()=>reject(Error('Could not open the local video decoder. Reload the player.'));
        worker.postMessage(request);
    });
}

// Fit the upright display rectangle to square pixels before encoding.
// WebCodecs scales each axis independently when given just a target size.
function pictureBox(w,h,width,height) {
    const scale=Math.min(width/w,height/h);
    const even=n=>Math.max(2,2*Math.round(n*scale/2));
    return [even(w),even(h)];
}
// Only apply an in-memory encoder rectangle to the complete decoded B
// raster. Never infer bars from the image, resolution, or a saved report.
export function activePicture(rect,sw,sh,fw,fh) {
    const fail='The decoded picture size differs from this encode. No active picture was verified.';
    check(Array.isArray(rect) && rect.length===4 && [sw,sh,fw,fh,...rect].every(n=>
        Number.isInteger(n) && n>=0 && n<=3840 && !(n%2)),fail);
    const [x,y,width,height]=rect;
    const [w,h]=pictureBox(sw,sh,fw,fh);
    check(w===width && h===height && w*sh===h*sw && (fw>w || fh>h) &&
        x===2*Math.floor((fw-w)/4) && y===2*Math.floor((fh-h)/4) && w*h>0 && fw*fh<=2073600,fail);
    const pixels=fw*fh, out=new Uint8Array(w*h*3/2);
    function plane(src,start,offset,step) {
        const stride=fw/step;
        for (let row=0;row<h/step;row++) {
            const pos=start+(y/step+row)*stride+x/step;
            out.set(src.subarray(pos,pos+w/step),offset+row*w/step);
        }
    }
    return {width,height,extract(bytes) {
        check(bytes.length===pixels*3/2,fail);
        plane(bytes,0,0,1);
        plane(bytes,pixels,w*h,2);
        plane(bytes,pixels*5/4,w*h*5/4,2);
        return out;
    }};
}

// WebCodecs can resize proportional frames internally. Software encoders
// require planes at the output resolution even when there are no bars.
function pictureFit(w,h,width,height,full=false,dw=w,dh=h,record,resizePlanes=false) {
    const [activeW,activeH]=pictureBox(dw,dh,width,height);
    if (activeW===width && activeH===height && dw===w && dh===h &&
        (!resizePlanes || (w===width && h===height))) return null;
    // Align the origin as well as the dimensions to the 4:2:0 chroma grid.
    const x=2*Math.floor((width-activeW)/4), y=2*Math.floor((height-activeH)/4);
    if (record && dw===w && dh===h && activeW*h===activeH*w)
        record(Object.freeze([x,y,activeW,activeH]));
    const pixels=width*height, source=w*h;
    const output=new Uint8Array(pixels*3/2);
    output.fill(full?0:16,0,pixels);
    output.fill(128,pixels);
    // Pixel-center sampling. Reuse the coefficients and output between pictures.
    function axis(from,to) {
        const lo=new Uint32Array(to), hi=new Uint32Array(to), weight=new Uint16Array(to);
        for(let i=0;i<to;i++) {
            const p=Math.max(0,Math.min(from-1,(i+.5)*from/to-.5));
            lo[i]=Math.floor(p);
            hi[i]=Math.min(lo[i]+1,from-1);
            weight[i]=Math.round((p-lo[i])*256);
        }
        return {lo,hi,weight};
    }
    function plane(step) {
        const stride=w/step, cols=activeW/step, rows=activeH/step;
        const u=axis(stride,cols), v=axis(h/step,rows);
        return (bytes,start,destination)=>{
            for(let j=0;j<rows;j++) {
                const a=start+v.lo[j]*stride, b=start+v.hi[j]*stride, dy=v.weight[j];
                let at=destination+(y/step+j)*(width/step)+x/step;
                for(let i=0;i<cols;i++) {
                    const l=u.lo[i], r=u.hi[i], dx=u.weight[i];
                    const top=bytes[a+l]*(256-dx)+bytes[a+r]*dx;
                    const bottom=bytes[b+l]*(256-dx)+bytes[b+r]*dx;
                    output[at++]=(top*(256-dy)+bottom*dy+32768)>>>16;
                }
            }
        };
    }
    const luma=plane(1), chroma=plane(2);
    return bytes=>{
        check(bytes.byteLength===source*3/2,'Unexpected decoded picture size.');
        luma(bytes,0,0);
        chroma(bytes,source,pixels);
        chroma(bytes,source*5/4,pixels*5/4);
        return output;
    };
}

// Keep the decoder's YUV values and presentation order. Copy only the
// visible rectangle, with an explicit planar layout even for padded frames.
function fitDecoded(w,h,width,height,fit) {
    const pixels=w*h, size=pixels*3/2;
    const y={offset:0,stride:w}, u={offset:pixels,stride:w/2};
    const i420=[y,u,{offset:pixels*5/4,stride:w/2}], nv12=[y,{offset:pixels,stride:w}];
    const src=new Uint8Array(size);
    let interleaved;
    return async frame=>{
        const nv=frame.format==='NV12';
        check(nv || frame.format==='I420','Cannot fit this decoder format without stretching. Choose Source size or use FFmpeg.');
        const dst=nv?(interleaved??=new Uint8Array(size)):src;
        const layout=nv?nv12:i420;
        const options={rect:frame.visibleRect,layout};
        check(frame.allocationSize(options)===size,'Unexpected picture layout.');
        const used=await frame.copyTo(dst,options);
        check(used.length===layout.length && used.every((p,i)=>p.offset===layout[i].offset &&
            p.stride===layout[i].stride),'The decoder changed the picture layout.');
        if (nv) {
            src.set(dst.subarray(0,pixels));
            for(let i=0;i<pixels/4;i++) {
                src[pixels+i]=dst[pixels+2*i];
                src[pixels*5/4+i]=dst[pixels+2*i+1];
            }
        }
        return new VideoFrame(fit(src),{format:'I420',codedWidth:width,codedHeight:height,
            timestamp:frame.timestamp,colorSpace:frame.colorSpace.toJSON()});
    };
}

function fitHD(w,h,long=1920,short=1080) {
    const scale=Math.min(1,long/Math.max(w,h),short/Math.min(w,h));
    return [w,h].map(n=>Math.round(n*scale/2)*2);
}

// Copy elementary AAC packets only. Never carry a source trak, URL, arbitrary
// descriptor, private metadata or padding between chunks into the new file.
const audioNotes={
    copied:'Original AAC copied without re-encoding.',
    absent:'Video only. No audio track in the original.',
    disabled:'Video only. Audio copy is off.',
    unsupported:'Video only. Could not copy this audio safely. Use one continuous mono or stereo AAC-LC track.',
    size:'Video only. Including audio would exceed 64 MiB.'
};
function aacConfig(table,hz,recording=false) {
    const stsd=single(table,'stsd'), entry=single(stsd,'mp4a',8);
    check(stsd.getUint32(4)===1 && header(stsd,8,stsd.byteLength).end===stsd.byteLength &&
        entry.getUint16(6)===1 && entry.getUint16(8)<=1 && entry.getUint32(24)===hz*65536,badClock);
    // QuickTime can wrap esds in a version-1 wave atom.
    const offset=entry.getUint16(8)===1?44:28;
    const wave=boxes(entry,'wave',offset);
    check(!boxes(entry,'sinf',offset).length && wave.length<=1 &&
        (!wave.length || (!boxes(entry,'esds',offset).length && !boxes(wave[0],'sinf').length)),badClock);
    const esds=wave.length?single(wave[0],'esds'):single(entry,'esds',offset);
    function descriptor(view,offset,tag) {
        check(view.getUint8(offset++)===tag,badClock);
        let size=0;
        for(let i=0;i<4;i++) {
            const byte=view.getUint8(offset++);
            size=size*128+(byte&127);
            if(!(byte&128)) {
                check(size>0 && offset+size<=view.byteLength,badClock);
                return new DataView(view.buffer,view.byteOffset+offset,size);
            }
        }
        throw new RangeError(badClock);
    }
    const es=descriptor(esds,4,3);
    check(esds.getUint32(0)===0 && !(es.getUint8(2)&224),badClock);
    const decoder=descriptor(es,3,4);
    // Native Apple and WebKit recordings and QuickTime wave-wrapped AAC can clear
    // the reserved low bit. Still verify the codec, rate and channel count.
    const stream=decoder.getUint8(1);
    check(decoder.getUint8(0)===0x40 && (stream===0x15 || ((recording || wave.length===1) && stream===0x14)),badClock);
    const config=descriptor(decoder,13,5);
    const flags=config.getUint16(0), channels=(flags>>3)&15;
    const rate=[96000,88200,64000,48000,44100,32000,24000,22050,16000,12000,11025,8000,7350][(flags>>7)&15];
    // AAC-LC, 1024 samples per packet, no extensions except explicit SBR-off.
    check(flags>>>11===2 && !(flags&7) && hz===rate && (channels===1 || channels===2) &&
        (config.byteLength===2 || (config.byteLength===5 && config.getUint16(2)===0x56e5 &&
        config.getUint8(4)===0)),badClock);
    return {channels,config:new Uint8Array(config.buffer,config.byteOffset,config.byteLength).slice()};
}

function sourceEdit(track,hz=0,movieHz=0,video=false) {
    if(!boxes(track,'edts').length) return null;
    const edits=single(single(track,'edts'),'elst');
    check(edits.byteLength>=8,badEdit);
    const wide=edits.getUint8(0), count=edits.getUint32(4), stride=wide?20:12;
    check(wide<=1 && edits.getUint32(0)===wide*0x1000000 && (count===1 || count===2) &&
        edits.byteLength===8+count*stride,badEdit);
    const spanAt=i=>wide?Number(edits.getBigUint64(i)):edits.getUint32(i);
    const startAt=i=>wide?Number(edits.getBigInt64(i+8)):edits.getInt32(i+4);
    const last=8+(count-1)*stride, span=spanAt(last), start=startAt(last);
    check(edits.getUint32(last+stride-4)===65536 && span>0 && span<0xffffffff &&
        start>=0 && start<0x7fffffff,badEdit);
    if(count===1) return {span,start};
    // One empty edit, then one full-speed run. Only REC may rebase video.
    // Keep the existing one-packet AAC delay limit and zero media start.
    const delay=spanAt(8);
    check(hz && movieHz && startAt(8)===-1 && edits.getUint32(8+stride-4)===65536 &&
        delay>0 && delay+span<0xffffffff,badEdit);
    if(video) {
        check(delay<=movieHz/4,'Video starts more than 250 ms into the movie.'+clockHelp);
        const tkhd=single(track,'tkhd');
        check(tkhd.byteLength>=24 && tkhd.getUint8(0)<=1 && (tkhd.getUint8(0)?
            tkhd.byteLength>=36 && Number(tkhd.getBigUint64(28))===delay+span:
            tkhd.getUint32(20)===delay+span),badSpan);
    } else check(!wide && !start && delay<=Math.round(1024*movieHz/hz) &&
        Math.round(span*hz/movieHz)>=1024,badEdit);
    return {delay,span,start};
}

function movieRate(moov) {
    const movie=single(moov,'mvhd'), invalid='The movie time scale is invalid.'+clockHelp;
    check(movie.byteLength>=16 && movie.getUint8(0)<=1 && (!movie.getUint8(0) || movie.byteLength>=24),invalid);
    const movieHz=movie.getUint32(movie.getUint8(0)===1?20:12);
    check(movieHz>0,invalid);
    return movieHz;
}

// Some Apple MOVs write signed composition offsets with a v0 ctts.
// Require corroborating shift, extrema and timeline from cslg before
// interpreting a high bit as a negative value. Ordinary v0 stays unsigned.
function appleOffsets(table,c,duration) {
    if(c.getUint8(0)!==0) return false;
    const shifts=boxes(table,'cslg');
    if(shifts.length!==1) return false;
    const s=shifts[0];
    if(s.byteLength!==24 || s.getUint32(0)!==0 || s.getInt32(8)>=0 ||
        s.getInt32(4)!==-s.getInt32(8) || s.getInt32(16)!==0 || s.getInt32(20)!==duration) return false;
    let min=Infinity,max=-Infinity;
    for(let i=12;i<c.byteLength;i+=8) {
        const offset=c.getInt32(i);
        min=Math.min(min,offset);
        max=Math.max(max,offset);
    }
    return min===s.getInt32(8) && max===s.getInt32(12);
}

function checkVideoOrigin(track,table,movieHz,duration,hz,maximum=3600,presentation=null,edit=sourceEdit(track)) {
    const standard=!edit || Math.abs(edit.span-duration/hz*movieHz)<=1;
    if(!boxes(table,'ctts').length) {
        check(!edit?.start,badStart);
        check(standard,badSpan);
        if(presentation) {
            const stts=single(table,'stts');
            let time=0;
            for(let i=8;i<stts.byteLength;i+=8) {
                const run=stts.getUint32(i), delta=stts.getUint32(i+4);
                for(let k=0;k<run;k++) { presentation.push(time); time+=delta; }
            }
        }
        return duration;
    }
    const times=standard && !presentation ? null : [];
    const c=single(table,'ctts'), t=single(table,'stts'), n=single(table,'stsz').getUint32(8);
    const invalid='The picture offset table does not cover the video samples.'+clockHelp;
    check(n>0 && n<=maximum && c.byteLength>=8 && c.getUint8(0)<=1 &&
        !(c.getUint32(0)&0xffffff) && c.byteLength===8+c.getUint32(4)*8,invalid);
    const signed=c.getUint8(0)===1 || appleOffsets(table,c,duration);
    let pts=Infinity, dts=0, j=8, left=0, delta=0, seen=0;
    for(let i=8;i<c.byteLength;i+=8) {
        const duration=c.getUint32(i), offset=signed?c.getInt32(i+4):c.getUint32(i+4);
        seen+=duration;
        check(duration && seen<=n,invalid);
        for(let k=0;k<duration;k++) {
            if(!left) {
                left=t.getUint32(j);
                delta=t.getUint32(j+4);
                check(left && delta,invalid);
                j+=8;
            }
            times?.push({pts:dts+offset,delta});
            pts=Math.min(pts,dts+offset);
            dts+=delta;
            --left;
        }
    }
    check(seen===n && !left && j===t.byteLength,invalid);
    check(pts===(edit?.start??0),badStart);
    times?.sort((a,b)=>a.pts-b.pts);
    if(presentation) for(const frame of times) presentation.push(frame.pts-pts);
    if(standard) return duration;
    // With reordered VFR pictures the decode span can include extra preroll.
    // Accept only a full presentation from the first PTS through the last sample.
    const last=times.at(-1), display=last.pts+last.delta-pts;
    check(times.every((p,i)=>!i || p.pts>times[i-1].pts) &&
        last.pts-times.at(-2)?.pts===last.delta && display<duration && duration-display<=pts &&
        Math.abs(edit.span-display/hz*movieHz)<=1,badSpan);
    return display;
}

// The output starts at the first picture. Advance the AAC edit by the same
// amount, after accounting for priming or a late microphone. Keep one AAC
// preroll packet and the exact in-packet skip, even before a prefix cut.
function startAACAtPicture(audio,delay) {
    const {edit,hz,movieHz,sizes,runs}=audio;
    const early=delay-(edit?.delay??0);
    check(audio.span>delay,badStart);
    audio.span-=delay;
    if(early<0) {
        audio.edit={...edit,delay:-early};
        return;
    }
    const skip=(edit?.start??0)+Math.round(early/movieHz*hz);
    check(skip<audio.duration,badStart);
    const discard=Math.max(0,Math.floor(skip/1024)-1);
    audio.edit={start:skip-discard*1024,span:audio.span};
    if(!discard) return;
    audio.skipBytes=sizes.splice(0,discard).reduce((n,size)=>n+size,0);
    audio.duration-=discard*1024;
    // All packets except a possible short tail were validated as 1024.
    const last=runs.at(-1);
    audio.runs=last===1024?[sizes.length,1024]:[sizes.length-1,1024,1,last];
}

// Legacy QuickTime language IDs, Apple QuickTime File Format table 4-1.
// Only convert supported declarations on a QuickTime audio media handler.
// MP4's zero is not a declaration of English. No inference about track role.
const qtAudioTags=new Map([
    [0,'eng'],[1,'fra'],[2,'deu'],[3,'ita'],[4,'nld'],[5,'swe'],[6,'spa'],
    [7,'dan'],[8,'por'],[9,'nor'],[10,'heb'],[11,'jpn'],[12,'ara'],[13,'fin']
]);
function audioLanguage(media,mdhd,brand) {
    const version=mdhd.getUint8(0);
    if (version>1 || mdhd.byteLength<(version?36:24) || boxes(media,'elng').length) return null;
    const word=mdhd.getUint16(version?32:20);
    if (word & 0x8000) return null;
    if (brand==='qt  ' && qtAudioTags.has(word)) {
        const handler=single(media,'hdlr');
        if (handler.getUint32(4)===0x6d686c72 && handler.getUint32(8)===0x736f756e)
            return qtAudioTags.get(word);
    }
    const tag=String.fromCharCode(...[10,5,0].map(n=>96+((word>>n)&31)));
    return /^[a-z]{3}$/.test(tag) && !['und','mul','mis','zxx'].includes(tag)?tag:null;
}
// The terminal recipe uses zero-based audio ordinals, including tracks
// without labels. Never shift a later label into an empty slot.
export async function movieAudioLanguages(file,signal) {
    const {moov,ranges,brand}=await movieIndex(file,signal,false,true);
    const tracks=boxes(moov,'trak');
    check(ranges.length && !boxes(moov,'mvex').length && tracks.length<=16,badClock);
    return tracks.map(t=>single(t,'mdia')).filter(m=>single(m,'hdlr').getUint32(8)===0x736f756e)
        .map(m=>audioLanguage(m,single(m,'mdhd'),brand));
}
// A sample entry can rule out passthrough. The encoder must still verify
// the AAC configuration, edits and packet timing before anything reaches B.
// Only the native movie can establish an edit. Never infer priming from TS PTS.
export async function nativeAudioLead(file,signal,hz) {
    const {moov}=await movieIndex(file,signal,false,true);
    const tracks=boxes(moov,'trak').filter(t=>single(single(t,'mdia'),'hdlr').getUint32(8)===0x736f756e);
    check(tracks.length===1,badClock);
    const media=single(tracks[0],'mdia'), table=single(single(media,'minf'),'stbl');
    check(sampleClock(single(media,'mdhd'),table,65536).hz===hz,badClock);
    const edit=sourceEdit(tracks[0],hz,movieRate(moov));
    check(!edit?.delay && (!edit || edit.start<=4096),badClock);
    return edit?.start ?? 0;
}

export function inspectTransportAudio(file,signal) {
    return inspectMovieAudio(file,signal,true);
}

export async function inspectMovieAudio(file,signal,transport=false) {
    const {moov,brand}=await movieIndex(file,signal,false,true);
    const audio=boxes(moov,'trak').map(t=>single(t,'mdia'))
        .filter(m=>single(m,'hdlr').getUint32(8)===0x736f756e);
    if (!audio.length) return transport?{issue:'A has no audio track.'}:{absent:true};
    if (audio.length!==1) return {issue:transport?'A has multiple audio tracks. The local TS needs one AAC track.':
        'A has multiple audio tracks. This MP4 copy needs one AAC track.'};
    const table=single(single(audio[0],'minf'),'stbl'), stsd=single(table,'stsd');
    if (stsd.getUint32(4)!==1) return {issue:'The audio format could not be verified.'};
    const entry=header(stsd,8,stsd.byteLength);
    if (entry.type==='mp4a' && entry.end===stsd.byteLength) {
        const mdhd=single(audio[0],'mdhd'), language=audioLanguage(audio[0],mdhd,brand);
        // Only describe the source when its clock, sample entry and AAC
        // configuration agree. The copy itself still checks every packet.
        try {
            const {hz}=sampleClock(mdhd,table,65536);
            const {channels}=aacConfig(table,hz);
            // B has to read back the TS copy. A valid movie rate alone
            // does not imply support in the transport reader.
            if (transport && ![32000,44100,48000].includes(hz))
                return {issue:'A has '+hz/1000+' kHz AAC. The local TS needs 32, 44.1 or 48 kHz.'};
            return {language,hz,channels};
        } catch (error) {
            if (!(error instanceof RangeError)) throw error;
            return transport?{language}:{issue:'Could not verify one mono or stereo AAC-LC track on A.'};
        }
    }
    const label=['twos','sowt','lpcm','in24','in32','fl32','fl64','raw '].includes(entry.type)?'PCM':'non-AAC';
    if (transport) return {issue:'A contains '+label+' audio. The local TS can copy AAC only.'};
    const type=({'ac-3':'AC-3','ec-3':'E-AC-3',alac:'ALAC',Opus:'Opus'})[entry.type];
    return {issue:'A contains '+(type || label)+' audio. This MP4 copy needs AAC.'};
}

// The receipt comes from the native Apple HEVC encoder. Match its picture
// and audio declarations before returning the original AAC packet bytes.
export async function nativeAppleAAC(file,signal,receipt) {
    signal.throwIfAborted();
    if (!(file instanceof Blob) || file.size<=0 || file.size>cap || file.size!==receipt?.bytes ||
        receipt.hasAudio!==true || !Number.isSafeInteger(receipt.videoEndUs) ||
        receipt.videoEndUs<=0 || receipt.videoEndUs>120e6 ||
        ![32000,44100,48000].includes(receipt.audioSampleRate) ||
        ![1,2].includes(receipt.audioChannels)) return null;
    try {
        return await audioTrack(file,signal,{hz:1e6,ticks:receipt.videoEndUs},false,receipt);
    } catch (error) {
        signal.throwIfAborted();
        if (error instanceof RangeError) return null;
        throw error;
    }
}

async function audioTrack(file,signal,clock,excerpt=false,nativeReceipt) {
    const {moov,ranges,brand}=await movieIndex(file,signal,!!nativeReceipt,true);
    const tracks=boxes(moov,'trak');
    check(!boxes(moov,'mvex').length && tracks.length<=16,badClock);
    if (nativeReceipt) check(brand==='mp42' && tracks.length===2,badClock);
    if(!tracks.some(t=>single(single(t,'mdia'),'hdlr').getUint32(8)===0x736f756e)) return null;
    const movieHz=movieRate(moov);
    const chunks=[];
    let audio, videoSpan, videoEndUs, total=0;
    for(const track of tracks) {
        const media=single(track,'mdia'), type=single(media,'hdlr').getUint32(8);
        const info=single(media,'minf'), table=single(info,'stbl');
        const count=single(table,'stsz').getUint32(8);
        total+=count;
        check(count>0 && total<=65536,badClock);
        const start=chunks.length;
        collectChunks(table,count,chunks,true);
        if(type===0x76696465) {
            // Compare in the source timescale before rounding a phone clock
            // to microseconds. MOV movie clocks can run above 40 MHz.
            const maximum=clock.trim?65536:3600;
            const {duration,hz}=sampleClock(single(media,'mdhd'),table,maximum);
            if (nativeReceipt) {
                const stsd=single(table,'stsd'), entry=single(stsd,'hvc1',8);
                const config=single(entry,'hvcC',78);
                check(count===nativeReceipt.frames && stsd.getUint32(4)===1 &&
                    header(stsd,8,stsd.byteLength).end===stsd.byteLength && entry.getUint16(6)===1 &&
                    entry.getUint16(24)===nativeReceipt.width && entry.getUint16(26)===nativeReceipt.height &&
                    config.byteLength>=23 && config.getUint8(0)===1,badClock);
            }
            const edit=sourceEdit(track,hz,movieHz,!!clock.videoDelay);
            check((edit?.delay??0)===(clock.videoDelay??0),badStart);
            const display=checkVideoOrigin(track,table,movieHz,duration,hz,maximum,null,edit);
            // A review excerpt uses the validated original picture span below.
            const original=clock.trim?.sourceSeconds??clock.ticks/clock.hz;
            check(!videoSpan && (excerpt || Math.abs(display/hz-original)<=0.000000501),badClock);
            videoEndUs=Math.round(display/hz*1e6);
            videoSpan=Math.round(display/hz*movieHz);
            check(videoSpan>0 && videoSpan<0xffffffff,badClock);
        }
        if(type!==0x736f756e) continue;
        const dref=single(single(info,'dinf'),'dref');
        // Self-contained QuickTime aliases and MP4 references have no path.
        check(!audio && dref.byteLength===20 && dref.getUint32(4)===1 && dref.getUint32(8)===12 &&
            ['url ','alis'].includes(header(dref,8,20).type) && dref.getUint32(16)===1 && !boxes(table,'ctts').length &&
            !['senc','saiz','saio'].some(name=>boxes(table,name).length),badClock);
        const mdhd=single(media,'mdhd'), wide=mdhd.getUint8(0);
        const {hz,duration}=sampleClock(mdhd,table,clock.trim?65536:6000);
        const {channels,config}=aacConfig(table,hz,!!nativeReceipt);
        if (nativeReceipt) check(hz===nativeReceipt.audioSampleRate && channels===nativeReceipt.audioChannels,badClock);
        check(wide<=1 && duration===(wide?Number(mdhd.getBigUint64(24)):mdhd.getUint32(16)) &&
            (clock.trim || duration<=hz*120+4096),badClock);
        const edit=sourceEdit(track,hz,movieHz);
        const mediaSpan=edit?.span??Math.round(duration/hz*movieHz);
        const span=mediaSpan+(edit?.delay??0);
        const tail=duration-(edit?.start??0)-mediaSpan/movieHz*hz;
        check(span>0 && span<0xffffffff && (edit?.start??0)<=4096 && (edit?.start??0)<duration &&
            tail>=-Math.ceil(hz/movieHz) && tail<=2048+Math.ceil(hz/movieHz),badClock);
        const stts=single(table,'stts'), runs=[];
        for(let i=8;i<stts.byteLength;i+=8) {
            const run=stts.getUint32(i), delta=stts.getUint32(i+4);
            check(delta===1024 || (i+8===stts.byteLength && run===1 && delta<1024),badClock);
            runs.push(run,delta);
        }
        const stsz=single(table,'stsz'), fixed=stsz.getUint32(4);
        const sizes=Array.from({length:count},(_,i)=>fixed||stsz.getUint32(12+i*4));
        check(sizes.every(n=>n>=2 && n<=768*channels),badClock);
        audio={movieHz,hz,duration,edit,span,channels,config,sizes,runs,parts:chunks.slice(start),
            language:audioLanguage(media,mdhd,brand)};
    }
    check(audio && videoSpan,badClock);
    if (nativeReceipt) check(videoEndUs===nativeReceipt.videoEndUs,badClock);
    if(clock.videoDelay) startAACAtPicture(audio,clock.videoDelay);
    check(!audio.edit?.delay || audio.span===videoSpan,badClock);
    let last=0;
    for(const chunk of chunks.sort((a,b)=>a.start-b.start)) {
        check(chunk.start>=last && ranges.some(r=>chunk.start>=r.start && chunk.end<=r.end),badClock);
        last=chunk.end;
    }
    if (clock.trim) {
        // Retain complete AAC packets through the last video instant. An edit
        // preserves the original priming skip, delay and exact audible end.
        // Use a microsecond movie clock so a coarse source scale cannot move
        // the cut or round a short last frame to zero.
        const movieHz=1000000, hz=audio.hz;
        videoSpan=Math.round(clock.ticks/clock.hz*movieHz);
        const span=Math.min(videoSpan,Math.round(audio.span/audio.movieHz*movieHz));
        const delay=Math.round((audio.edit?.delay??0)/audio.movieHz*movieHz);
        const start=audio.edit?.start??0;
        const end=start+Math.ceil((span-delay)*hz/movieHz);
        const count=Math.min(audio.sizes.length,Math.ceil(end/1024));
        const duration=Math.min(audio.duration,count*1024);
        check(span>delay && count>0 && count<=6000 && duration<=hz*120+4096,badClock);
        const sizes=audio.sizes.slice(0,count);
        const runs=count===audio.sizes.length?audio.runs:[count,1024];
        const edit=delay?{delay,start,span:span-delay}:{start,span};
        const prefixBytes=sizes.reduce((sum,n)=>sum+n,0);
        // Keep the original video end for the meter only when the source
        // edit and the untrimmed media agree on the exact last audio sample.
        if (clock.wholeMovie && audio.edit && !audio.edit.delay && duration===audio.duration &&
            audio.edit.span*hz===(duration-start)*audio.movieHz)
            audio.wholeMovieEndUs=videoEndUs;
        audio={...audio,movieHz,span,edit,sizes,runs,duration,prefixBytes};
    }
    return loadAAC(file,signal,audio,videoSpan);
}

async function loadAAC(file,signal,audio,videoSpan) {
    const packets=new Blob(audio.parts.map(({start,end})=>file.slice(start,end)))
        .slice(audio.skipBytes??0).slice(0,audio.prefixBytes);
    const bytes=new Uint8Array(await packets.arrayBuffer());
    signal.throwIfAborted();
    let pos=0;
    for(const size of audio.sizes) {
        // AAC-LC starts with a channel element or a fill element (encoder info).
        const element=bytes[pos]>>>5;
        check(element===audio.channels-1 || element===6,badClock);
        pos+=size;
        // The 3-bit END element (111) precedes 0–7 alignment bits.
        const tail=(bytes[pos-2]<<8)|bytes[pos-1], bit=tail&-tail;
        check(bit>0 && bit<=128 && (tail&(7*bit))===7*bit,badClock);
    }
    check(pos===bytes.length,badClock);
    return {...audio,bytes,videoSpan};
}

// Both timestamps share the original 90 kHz program clock. The decoder
// exposes the first retained video PTS in microseconds, possibly unwrapped.
// Keep one AAC preroll block and express the exact in-block cut as an edit.
// Never move late audio to time zero or stretch a short track to fill a gap.
export function programAudioTrack(audio,clock) {
    const {hz,pts}=audio, wrap=2**33;
    const v=Math.round(clock.originUs*90000/clock.hz);
    const delta=(((v-pts)%wrap+wrap+wrap/2)%wrap)-wrap/2;
    const delay=delta<0?Math.round(-delta*clock.hz/90000):0;
    const lead=Math.max(0,Math.round(delta*hz/90000));
    const samples=Math.round((clock.ticks-delay)*hz/clock.hz);
    const end=lead+samples;
    check(Number.isSafeInteger(v) && lead>=0 && samples>0 &&
        (delta>=0 || (delay>0 && -delta*hz<=1024*90000 && samples>=1024 && end<=audio.sizes.length*1024)) &&
        end<=audio.sizes.length*1024+1023,badClock);
    const first=Math.max(0,Math.floor(lead/1024)-1);
    const sizes=audio.sizes.slice(first,Math.ceil(end/1024));
    const start=lead-first*1024, duration=sizes.length*1024;
    const span=Math.min(clock.ticks-delay,Math.round((duration-start)*clock.hz/hz));
    check(span>0 && (!delay || delay+span===clock.ticks),badClock);
    const sum=(a,b)=>a+b;
    const offset=audio.sizes.slice(0,first).reduce(sum,0);
    const bytes=audio.bytes.subarray(offset,offset+sizes.reduce(sum,0));
    return {...audio,bytes,sizes,duration,span:span+delay,edit:delay?{start,span,delay}:{start,span},movieHz:clock.hz,
        videoSpan:clock.ticks,runs:[sizes.length,1024]};
}

// Reuse the validated edit list and sample bounds for the embedded Mac
// meter. Never select an arbitrary audio track from a transport multiplex.
export async function meterAAC(file, end, signal, program, info) {
    if (!Number.isFinite(end) || end<=0) return null;
    if (program?.file===file) return selectedAudio(program,info,signal);
    if (info?.ts || end>120) return null;
    const wholeMovie=info?.wholeMovie===true && info.fileDecode && info.durationEstimated &&
        !info.remote && info.duration===end && info.analysisDuration===end;
    const clock={hz:1000000,ticks:Math.round(end*1e6),trim:true,wholeMovie};
    try {
        return await audioTrack(file,signal,clock,true);
    } catch (error) {
        signal.throwIfAborted();
        if (error instanceof RangeError) return null;
        throw error;
    }
}

// A TS can play in a media element but stall Web Audio when connected to
// a worklet. Give the same meter a local AAC copy on the selected picture
// clock. Unsupported programs retain the browser's original playback path.
export async function transportAudioPreview(program,info,signal,choice) {
    const track=await selectedAudio(program,info,signal,choice);
    return track?mux({},{hz:track.movieHz,ticks:track.videoSpan},null,null,null,0,track):program.file;
}

async function selectedAudio({file,program,pid},{originUs,duration},signal,choice) {
    const ticks=Math.round(duration*1e6);
    if (!Number.isSafeInteger(originUs) || !Number.isSafeInteger(ticks) || ticks<1 || ticks>300000000) return null;
    const clock={hz:1000000,ticks,originUs};
    const {readTransportAAC}=await import('./transport-picture.js?v=studio1815');
    try {
        const aac=await readTransportAAC(file,program,pid,signal,choice);
        return programAudioTrack(aac,clock);
    } catch (error) {
        signal?.throwIfAborted();
        if (error.name==='TransportAudioError' || error instanceof RangeError) return null;
        throw error;
    }
}

// The TS editor needs the measured bytes even if the MP4 cannot be built.
// Keep partial encoded video distinct from a complete mux size.
function transportOverflow(bytes,seconds,partial=false) {
    const error=new RangeError('The temporary MP4 exceeds 64 MiB. Try a lower bitrate or shorter clip.');
    error.transportOverflow={bytes,seconds,partial};
    return error;
}

// One chunk per track. Video is in presentation order. Keep the movie
// timescale for AAC edits and the original video timebase for every picture.
function mux({width,height,bitrate,container,codec,transportOutput}, {hz,ticks,deltas,range709,hlg,sdrTags}, description, samples, keys, size, audio) {
    const mov=container==='mov', hevc=codec?.startsWith('hvc1.'), av1=codec?.startsWith('av01.');
    const zero = n => new Uint8Array(n);
    const text = s => new TextEncoder().encode(s);
    function join(...parts) {
        const result = zero(parts.reduce((n,p) => n + p.length, 0));
        let offset = 0;
        for (const part of parts) { result.set(part, offset); offset += part.length; }
        return result;
    }
    const u16 = n => Uint8Array.of(n >>> 8, n);
    const words = (...nums) => {
        const bytes = zero(nums.length * 4), view = new DataView(bytes.buffer);
        nums.forEach((n,i) => view.setUint32(i * 4, n));
        return bytes;
    };
    const box = (type,...parts) => join(words(8 + parts.reduce((n,p) => n + p.length, 0)), text(type), ...parts);
    const full = (type,flags,...parts) => box(type, words(flags), ...parts);
    const ftyp = mov ? box('ftyp',text('qt  '),words(512),text('qt  ')) :
        box('ftyp', text('isom'), words(512), text(av1?'isomiso6av01mp41':hevc?'isomiso6hvc1mp41':'isomiso2avc1mp41'));
    const identity = words(65536,0,0,0,65536,0,0,0,0x40000000);
    const videoSpan=audio?.videoSpan??ticks;
    const mvhd = full('mvhd', 0, words(0,0,audio?.movieHz??hz,Math.max(videoSpan,audio?.span??0),65536),
        u16(256), zero(10), identity, zero(24), words(audio?3:2));
    const tkhd = full('tkhd', 7, words(0,0,1,0,videoSpan), zero(16), identity, words(width << 16,height << 16));
    // QuickTime has separate media and data handlers with Pascal strings.
    // Both formats reference only the data in this file.
    function mediaHeader(rate,duration,language) {
        // The MP4 media header packs three lower-case ISO 639 letters into 15 bits.
        let code=mov?0x7fff:0x55c4;
        if (!mov && typeof language==='string' && /^[a-z]{3}$/.test(language))
            code=[...language].reduce((bits,c)=>(bits<<5)|(c.charCodeAt(0)-96),0);
        return full('mdhd',0,words(0,0,rate,duration),u16(code),zero(2));
    }
    function handler(kind,name) {
        if (!mov) return full('hdlr',0,zero(4),text(kind),zero(12),text(name),zero(1));
        const label=text(name+'Handler');
        return full('hdlr',0,text(kind==='url '?'dhlr':'mhlr'),text(kind),zero(12),Uint8Array.of(label.length),label);
    }
    const dataHandler=mov?handler('url ','Data'):zero(0);
    const dinf = box('dinf', full('dref', 0, words(1), full('url ',1)));
    if (samples===null) {
        const moov=box('moov',mvhd,sound(audio));
        return new Blob([ftyp,words(8+audio.bytes.length),text('mdat'),audio.bytes,moov],{type:'audio/mp4'});
    }
    const tags=hlg ? [9,18,9] : sdrTags ?? [1,1,1];
    const colr = range709 === null ? zero(0) :
        box('colr', text('nclx'), ...tags.map(u16), Uint8Array.of(range709 ? 128 : 0));
    const videoEntry = box(av1?'av01':hevc?'hvc1':'avc1', zero(6), u16(1), zero(16), u16(width), u16(height), words(72 << 16,72 << 16,0),
        u16(1), zero(32), u16(24), u16(0xffff), box(av1?'av1C':hevc?'hvcC':'avcC', description), colr);
    const runs = [];
    for (const delta of deltas) {
        if (runs.at(-1) === delta) runs[runs.length - 2]++;
        else runs.push(1, delta);
    }
    const stbl = box('stbl', full('stsd',0,words(1),videoEntry), full('stts',0,words(runs.length / 2,...runs)),
        full('stss',0,words(keys.length,...keys)), full('stsc',0,words(1,1,samples.length,1)),
        full('stsz',0,words(0,samples.length,...samples.map(x => x.length))), full('stco',0,words(1,ftyp.length + 8)));
    const minf = box('minf', full('vmhd',1,zero(8)), dataHandler, dinf, stbl);
    function sound({hz,duration,edit,span,channels,config,sizes,runs,bytes}) {
        const descriptor=(tag,...parts)=>join(Uint8Array.of(tag,parts.reduce((n,p)=>n+p.length,0)),...parts);
        const rate=Math.round(bytes.length*8*hz/duration);
        const decoder=descriptor(4,Uint8Array.of(0x40,0x15),zero(3),words(0,rate),descriptor(5,config));
        const esds=full('esds',0,descriptor(3,u16(2),zero(1),decoder,descriptor(6,Uint8Array.of(2))));
        // QuickTime version-1 compressed sound description. The wave
        // extension holds AAC's decoder configuration and a terminator.
        const mp4a=mov?box('mp4a',zero(6),u16(1),u16(1),zero(6),u16(channels),u16(16),u16(0xfffe),zero(2),
            words(hz*65536,1024,0,0,2),box('wave',box('frma',text('mp4a')),box('mp4a',zero(4)),esds,words(8,0))):
            box('mp4a',zero(6),u16(1),zero(8),u16(channels),u16(16),zero(4),words(hz*65536),esds);
        const table=box('stbl',full('stsd',0,words(1),mp4a),full('stts',0,words(runs.length/2,...runs)),
            full('stsc',0,words(1,1,sizes.length,1)),full('stsz',0,words(0,sizes.length,...sizes)),
            full('stco',0,words(1,ftyp.length+8+size)));
        const media=box('mdia',mediaHeader(hz,duration,audio.language),handler('soun',mov?'Sound':'Audio'),
            box('minf',full('smhd',0,zero(4)),dataHandler,dinf,table));
        const track=full('tkhd',7,words(0,0,2,0,span),zero(12),u16(256),zero(2),identity,zero(8));
        const edits=edit?box('edts',full('elst',0,edit.delay?
            words(2,edit.delay,0xffffffff,65536,edit.span,0,65536):words(1,span,edit.start,65536))):zero(0);
        return box('trak',track,edits,media);
    }
    const video=box('trak',tkhd,box('mdia',mediaHeader(hz,ticks),handler('vide','Video'),minf));
    const moov=box('moov',mvhd,video,audio?sound(audio):zero(0));
    const bytes=audio?.bytes??zero(0), payload=size+bytes.length;
    const total=ftyp.length+8+payload+moov.length;
    if (transportOutput && total>cap) throw transportOverflow(total,ticks/hz);
    if (audio && total>cap) return null;
    check(total<=cap, 'Output exceeds 64 MiB. Try a lower bitrate or shorter clip.');
    return new File([ftyp, words(8 + payload), text('mdat'), ...samples, bytes, moov],
        'VideoBench-' + (av1?'AV1-':hevc?'HEVC-':'') + width + 'x' + height + '-' + bitrate / 1000 + 'k.'+container,
        {type:mov?'video/quicktime':'video/mp4'});
}

function dimensions(w,h) {
    return [w,h].every(n => Number.isInteger(n) && n >= 16 && n <= 1920 && !(n % 2)) && w * h <= 2073600;
}

function checkRecordingBitrate(kbps) {
    check(Number.isInteger(kbps) && kbps>=1 && kbps<=20000, 'Choose a whole bitrate from 1 to 20,000 kb/s.');
}

const avcProfiles=new Map([['baseline',66],['main',77],['high',100]]);

// Keep explicit sizes and profiles. Only Auto size may use a smaller
// picture. Use conservative Baseline level bounds for all profiles.
const constantRateHelp='This browser could not confirm a constant H.264 video rate request. Choose Target bitrate or use External FFmpeg.';
function webSoftware() {
    return !!globalThis.document?.querySelector('meta[name="videobench-software"][content="web"]');
}

function softwareEnabled() {
    return webSoftware() || (globalThis.videoBenchHLSZip===true &&
        typeof globalThis.webkit?.messageHandlers?.videoBenchRecord?.postMessage==='function' &&
        !!globalThis.document?.querySelector('meta[name="videobench-software"][content="apple"]')) || !!globalThis.document?.querySelector('meta[name="videobench-software"][content="trial"]');
}

async function encoderSettings(width,height,bitrate,framerate,auto,wait,profile,codec,bitrateMode,explicitRate=false,probeSignal) {
    check(bitrateMode===undefined || (bitrateMode==='constant' && codec==='h264'),constantRateHelp);
    if (codec==='hevc' || codec==='av1') {
        const av1=codec==='av1';
        const web=webSoftware(), enabled=softwareEnabled();
        // Realtime requests presentation order. Reject any reordered output below.
        const settings={width,height,bitrate,framerate,latencyMode:'realtime',
            ...(av1?{codec:'av01.0.09M.08'}:{codec:'hvc1.1.6.L123.B0',hevc:{format:'hevc'}})};
        // For a marked Apple bundle or trial, use the bundled software encoder. Web tries the requested raster first.
        const supported=(web || !enabled) && await wait(async()=>{
            if (!globalThis.VideoEncoder?.isConfigSupported) return false;
            try {
                const result=await VideoEncoder.isConfigSupported(settings);
                if (!result.supported || (explicitRate && result.config?.framerate!==framerate)) return false;
                // Rate enumeration only queries support. A real job can expose
                // unusable native output even after a positive capability check.
                if (web && probeSignal) await probeMain(settings,probeSignal,VideoEncoder);
                return true;
            }
            catch(error) {
                probeSignal?.throwIfAborted();
                if (web || error instanceof TypeError || error?.name==='NotSupportedError') return false;
                throw error;
            }
        });
        if (!supported && enabled) {
            if (auto) [width,height]=fitHD(width,height,width>=height?1280:720,720);
            check(width<=1280 && height<=720 && dimensions(width,height),
                'Software encoding supports up to 1280 × 720. Choose a smaller frame size or use Custom for portrait video.');
            const {SoftwareEncoder}=await wait(()=>import('./software-encoder.js'));
            check(typeof SoftwareEncoder==='function','Software encoder unavailable.');
            return {settings:{...settings,width,height},Encoder:SoftwareEncoder,software:true};
        }
        check(supported,(av1?'AV1':'HEVC')+' Main encoding is unavailable here at '+width+' × '+height+
            (explicitRate?' at '+Number(framerate.toFixed(3))+' fps. Try Source or a lower rate.':'. Choose H.264 MP4 or use FFmpeg.')+
            ' Both decks are unchanged.');
        return {settings,Encoder:VideoEncoder};
    }
    check(globalThis.VideoEncoder?.isConfigSupported,'H.264 encoding needs a browser with WebCodecs encoding.');
    const id=avcProfiles.get(profile)??66;
    const sizes=[[width,height]];
    if (auto && (Math.max(width,height)>1280 || Math.min(width,height)>720))
        sizes.push(fitHD(width,height,1280,720));
    for (const [w,h] of sizes) {
        if (!dimensions(w,h)) continue;
        const blocks=Math.ceil(w/16)*Math.ceil(h/16);
        const levels=[[31,3600,108000,14000000],[32,5120,216000,20000000],
            [40,8192,245760,20000000],[41,8192,245760,50000000],[42,8704,522240,50000000]];
        const prefix='avc1.'+id.toString(16);
        const candidates=[prefix+'002a'];
        for (const [level,frame,rate,bps] of levels) {
            if (blocks<=frame && blocks*framerate<=rate && bitrate<=bps)
                candidates.push(prefix+(id===66?'e0':'00')+level.toString(16));
        }
        for (const latencyMode of ['quality','realtime']) for (const codec of candidates) {
            const settings={codec,width:w,height:h,bitrate,framerate,avc:{format:'avc'},latencyMode};
            if (bitrateMode) settings.bitrateMode=bitrateMode;
            // Older implementations may silently discard unsupported dictionary members.
            // Never retry a constant request in the default mode.
            const supported=await wait(async()=>{
                try {
                    const {supported,config}=await VideoEncoder.isConfigSupported(settings);
                    return supported && (!bitrateMode || config?.bitrateMode===bitrateMode);
                }
                catch(error) {
                    if (error instanceof TypeError || error?.name==='NotSupportedError') return false;
                    throw error;
                }
            });
            if (supported) return {settings,Encoder:VideoEncoder};
        }
    }
    if (bitrateMode) throw new RangeError(constantRateHelp);
    throw new RangeError('No H.264 encoder accepted '+width+' × '+height+' at '+framerate.toFixed(1)+
        ' fps.'+(profile==='auto'?' Try a smaller size or a lower bitrate.':' Try Automatic profile or use FFmpeg.'));
}

// For an SDR camera file with inconsistent color descriptions, let the platform
// interpret the coded pictures and render to sRGB. This route is for making a
// viewing copy only. It never feeds the scoring decoder or rewrites the source.
async function cameraDisplay(file,signal) {
    const {moov,moovOffset,table,track,codec,openMedia}=await videoInfo(file,signal,true);
    check(codec==='avc1' && globalThis.VideoDecoder && globalThis.EncodedVideoChunk,colorHelp);
    const raw=single(single(table,'stsd'),codec,8), {entry,last}=cameraEntry(raw);
    const width=entry.getUint16(24), height=entry.getUint16(26);
    const aspect=boxes(entry,'pasp',78);
    check(dimensions(width,height) && aspect.length<=1 &&
        (!aspect.length || (aspect[0].byteLength===8 && aspect[0].getUint32(0)>0 &&
            aspect[0].getUint32(0)===aspect[0].getUint32(4))) &&
        !['mdcv','clli','dvcC','dvvC','sinf'].some(name=>boxes(entry,name,78).length),colorHelp);
    const clearSDR=([p,t,m])=>[1,2,5,6,12].includes(p) && [1,2,4,5,6,13].includes(t) && [1,2,5,6].includes(m);
    const colors=boxes(entry,'colr',78);
    check(colors.length<=1,colorHelp);
    for (const c of colors) {
        check((c.byteLength===10 && c.getUint32(0)===0x6e636c63) ||
            (c.byteLength===11 && c.getUint32(0)===0x6e636c78 && !(c.getUint8(10)&127)),colorHelp);
        const tags=[4,6,8].map(i=>c.getUint16(i));
        check(clearSDR(tags),'MOV color tags '+tags.join('-')+' cannot be safely converted to SDR. Both decks are unchanged.');
    }
    // The shared sample reader handles pure rotations. iPhone also shifts
    // the rotated raster back to (0,0). Accept only that exact translation.
    const tkhd=single(track,'tkhd'), pos=tkhd.getUint8(0)?52:40;
    const x=tkhd.getInt32(pos+24),y=tkhd.getInt32(pos+28);
    // readTrack accepts standard MP4 extensions and signed ctts v1. Give
    // it a private index of exactly the same size, only after checking the
    // original color, geometry and timing. Never edit source samples.
    let adjusted=false, descriptionLength;
    if (last!==undefined) {
        const config=single(entry,'avcC',78);
        check(config.byteLength>=7 && config.byteLength<=65536,colorHelp);
        // Absorb the zero terminator into the last extension only in the
        // reader's view. Give WebCodecs exactly the original avcC bytes.
        const length=raw.byteLength-last;
        if(raw.getUint32(last)===1) raw.setBigUint64(last+8,BigInt(length));
        else raw.setUint32(last,length);
        descriptionLength=config.byteLength;
        adjusted=true;
    }
    const offsets=boxes(table,'ctts')[0];
    if(offsets && appleOffsets(table,offsets,sampleClock(single(single(track,'mdia'),'mdhd'),table,65536).duration)) {
        offsets.setUint8(0,1);
        adjusted=true;
    }
    if (x || y) {
        const corner=(i,j)=>Math.max(0,-tkhd.getInt32(pos+i)*width)+Math.max(0,-tkhd.getInt32(pos+j)*height);
        check(x===corner(0,12) && y===corner(4,16),
            'The camera image has a custom position. Export an upright copy without cropping.');
        tkhd.setInt32(pos+24,0);
        tkhd.setInt32(pos+28,0);
        adjusted=true;
    }
    let movie=adjusted ? new File([file.slice(0,moovOffset),moov,file.slice(moovOffset+moov.byteLength)],'camera.mov') : file;
    if (openMedia) {
        const size=new DataView(new ArrayBuffer(4));
        size.setUint32(0,movie.size-openMedia);
        movie=new File([movie.slice(0,openMedia),size,movie.slice(openMedia+4)],'camera.mov');
    }
    const result=await readTrack(movie,signal);
    if (descriptionLength) result.config.description=result.config.description.slice(0,descriptionLength);
    const a=result.config.description, length=a[6]*256+a[7];
    check((a[5]&31)===1 && length>0 && length<=4096 && length+8<a.length && (a[4]&3)===3,colorHelp);
    const {tags}=avcSignal(a.subarray(8,length+8));
    if (tags) check(clearSDR(tags),'H.264 color tags '+tags.join('-')+' cannot be safely converted to SDR. Both decks are unchanged.');
    check((await VideoDecoder.isConfigSupported(result.config)).supported,'This device cannot decode the H.264 camera profile. Both decks are unchanged.');
    return result;
}

function checkCameraSample(data) {
    const bytes=data instanceof DataView ? data : new DataView(data);
    for(let i=0,n=0;i<bytes.byteLength;n++) {
        check(i+4<bytes.byteLength,colorHelp);
        const size=bytes.getUint32(i);
        check(n<4096 && size>0 && size<=bytes.byteLength-i-4 &&
            [1,5,6,9,12].includes(bytes.getUint8(i+4)&0x9f),colorHelp);
        i+=4+size;
    }
}

class ColorMismatch extends RangeError {}
function verifyColor(color, range709) {
    if (!color) return;
    check([null,undefined,'bt709','bt470bg','smpte170m'].includes(color.primaries) &&
        [null,undefined,'bt709','smpte170m','iec61966-2-1'].includes(color.transfer) &&
        [null,undefined,'bt709','bt470bg','smpte170m'].includes(color.matrix), 'Quick encode supports SDR video only.');
    if (range709 !== null && (![color.primaries, color.transfer, color.matrix].every(c => c == null || c === 'bt709') ||
        (color.fullRange != null && color.fullRange !== range709))) {
        // Only a tagged, limited-range source can be re-decoded as limited 709.
        if (!range709) throw new ColorMismatch('The codec changed the color tags or range.');
        throw new RangeError('The codec changed the color tags or range.');
    }
}

// One operation is pending at a time. Wake it on a user cancellation, codec
// error or stalled pipeline. Never return partial output on any of these.
export async function encodeBrowser(file, settings, signal, onProgress = () => {}, onStage = () => {}) {
    try {
        return await encodeAttempt(file,settings,signal,onProgress,onStage,false);
    } catch (error) {
        signal?.throwIfAborted();
        if (error instanceof UnsupportedColor && !settings.transportOutput && !['hevc','av1'].includes(settings.codec) && settings.displayFallback && !settings.transport && !settings.deviceTake) {
            onStage('decoding','Checking camera colors for an SDR copy on this device…');
            return encodeAttempt(file,settings,signal,onProgress,onStage,false,null,true);
        }
        if (settings.codec==='av1' && !softwareEnabled() && error instanceof ColorMismatch)
            throw new RangeError('AV1 needs a decoder that preserves limited BT.709. Choose H.264 MP4 or use FFmpeg.');
        if (!(error instanceof ColorMismatch)) throw error;
        // Some browser decoders return sRGB/full range for a limited BT.709
        // movie. Discard that attempt and decode the original planes once.
        onStage('decoding','Retrying with the original color range');
        return encodeAttempt(file,settings,signal,onProgress,onStage,true);
    }
}

// Only complete AAC packets inside the chosen interval can leave the deck.
// An edit alone would leave pre-roll and out-of-range bytes in the file.
// Retain the first included packet's position with a short empty edit.
async function reviewSound({file,selection,originUs,startUs},clock,signal) {
    const hint='Choose Silent or a continuous excerpt with one compatible AAC track.';
    check(file instanceof File && file.size>0 && file.size<=256*MiB &&
        Number.isSafeInteger(startUs) && startUs>=0 && startUs<=Number.MAX_SAFE_INTEGER-clock.ticks,hint);
    let audio, firstSample, limit;
    if (selection) {
        check(selection.file===file && Number.isSafeInteger(originUs),hint);
        const {readTransportAAC}=await import('./transport-picture.js?v=studio1815');
        audio=await readTransportAAC(file,selection.program,selection.pid,signal);
        const wrap=2**33;
        const delta=((Math.round(originUs*.09)-audio.pts)%wrap+wrap*1.5)%wrap-wrap/2;
        firstSample=(delta/90000+startUs/1e6)*audio.hz;
        limit=audio.sizes.length*1024;
    } else {
        try { audio=await audioTrack(file,signal,clock,true); }
        catch (error) {
            signal.throwIfAborted();
            if (error instanceof RangeError) throw Error(hint);
            throw error;
        }
        check(audio,'No AAC track on this tape. Choose the other tape or Silent.');
        const {movieHz,hz,videoSpan,span,edit,duration}=audio;
        const skip=edit?.start??0, delay=edit?.delay??0;
        firstSample=skip+(startUs/1e6-delay/movieHz)*hz;
        limit=Math.min(duration,skip+(Math.min(videoSpan,span)-delay)/movieHz*hz);
    }
    const {hz,bytes,sizes}=audio;
    const length=clock.ticks*hz/1e6;
    const lastSample=Math.min(firstSample+length,limit);
    // Tolerate floating-point roundoff at an exact packet boundary only.
    const first=Math.max(0,Math.ceil((firstSample-1e-6)/1024));
    const stop=Math.min(sizes.length,Math.floor((lastSample+1e-6)/1024));
    const delay=Math.round((first*1024-firstSample)*1e6/hz);
    const duration=(stop-first)*1024;
    const span=Math.min(clock.ticks-delay,Math.round(duration*1e6/hz));
    check(hz<=65535 && first<stop && delay>=0 && delay<=Math.round(1024*1e6/hz) &&
        firstSample+length-stop*1024<=1024+1 && Math.round(span*hz/1e6)===duration,hint);
    const sum=(a,b)=>a+b;
    const begin=sizes.slice(0,first).reduce(sum,0), count=sizes.slice(first,stop);
    const end=begin+count.reduce(sum,0);
    check(end<=bytes.length,hint);
    return {...audio,bytes:bytes.subarray(begin,end),sizes:count,runs:[count.length,1024],duration,
        movieHz:1000000,videoSpan:clock.ticks,span:delay+span,edit:delay?{start:0,delay,span}:null};
}

// Draw one annotated picture or gap slate at a time. The caller supplies the
// exclusive end on the same clock, so even the last hold has a known length.
export async function encodeReviewCopy({canvas,events,endUs,draw,signal,sound,onProgress=()=>{}}) {
    signal?.throwIfAborted();
    const {width,height}=canvas;
    const start=events[0]?.timeUs;
    const timing='Use increasing review times with a positive final interval.';
    check(Number.isSafeInteger(start) && Number.isSafeInteger(endUs) && endUs>start,timing);
    const hz=1000000, ticks=endUs-start;
    checkLength(events.length,ticks/hz);
    const order=Array.from(events,event=>{
        check(Number.isSafeInteger(event?.timeUs),timing);
        return {us:event.timeUs-start};
    });
    const deltas=order.map(({us},i)=>(order[i+1]?.us??ticks)-us);
    check(deltas.every(delta=>delta>0),timing);
    const clock={hz,ticks,order,deltas,range709:null};
    const output=await encodeAttempt(null,{width,height,kbps:3000,copyAudio:false},
        signal,onProgress,()=>{},false,{canvas,draw,clock,sound});
    signal?.throwIfAborted();
    return new File([output],'VideoBench-review.mp4',{type:output.type});
}

function checkRecordingSource(file,deviceTake,review,codec) {
    check(globalThis.isSecureContext && (globalThis.VideoEncoder?.isConfigSupported ||
        ((codec===undefined || codec==='hevc' || codec==='av1') && softwareEnabled())) && globalThis.VideoFrame,
        'Browser encoding needs WebCodecs. Open the player over HTTPS or localhost in a supported browser, or use FFmpeg.');
    if (!review) {
        check(file instanceof File && file.size > 0, 'Choose a local MOV or MP4 file.');
        if (deviceTake) check(file.type==='video/mp4',
            'This browser recorded WebM. You can play and analyze it here. To encode, load an H.264 MP4 take.');
        check(file.size <= 256 * MiB, 'This file is '+Math.ceil(file.size/MiB)+' MiB. Choose a recording up to 256 MiB or use the Mac app.');
    }
}

// Share the actual decoder choice with Encode. An unavailable native AVC
// decoder can still use the local decoder for a supported movie.
async function recordingDecoder(file,deviceTake,copyAudio,signal,wait) {
    if (/[.]mov$/i.test(file.name) || file.type==='video/quicktime')
        return {hevcReason:'Browser HEVC needs an MP4 source. For this MOV, choose H.264 or use FFmpeg.'};
    const noDecoder='Browser HEVC needs a compatible WebCodecs H.264 decoder. Use H.264 output or FFmpeg.';
    if (!globalThis.VideoDecoder || !globalThis.EncodedVideoChunk) return {hevcReason:noDecoder};
    let track;
    try { track=await wait(()=>readTrack(file,signal)); }
    catch (error) {
        signal.throwIfAborted();
        if(error.message==='display transform') return {hevcReason:hevcGeometryHelp};
        if(error.message==='ambiguous time') throw new RangeError(badTimes);
        if(['timing count','decode interval','missing timing'].includes(error.message))
            throw new RangeError(badIntervals);
        if (error.message==='fragment' || error.message==='fragmented') {
            check(deviceTake,'Use a non-fragmented MOV or MP4.');
            track=await wait(()=>recordedAVC(file,signal,copyAudio));
        } else if (!['dimensions','avc1','multiple payloads','sample bytes','edit list',
            'nonzero start','trim or delay','presentation range'].includes(error.message))
            throw new RangeError('Choose a complete MOV or MP4 with one video track ('+error.message+').');
    }
    // WebCodecs can report support for High 10, High 4:2:2 and High 4:4:4
    // even when the direct path cannot encode the resulting pixel format.
    // The local decoder checks the actual planes before making an I420 copy.
    if (track && !deviceTake) {
        const profile=({110:'High 10',122:'High 4:2:2',244:'High 4:4:4'})[track.config.description[1]];
        if (profile) return {profile,hevcReason:'Browser HEVC cannot use '+profile+' input. Choose H.264 or FFmpeg.'};
    }
    if (track?.turn) return {hevcReason:hevcGeometryHelp};
    if (track) {
        try {
            if ((await wait(()=>VideoDecoder.isConfigSupported(track.config))).supported) return {track};
        } catch(error) {
            signal.throwIfAborted();
            if (!(error instanceof TypeError) && error?.name!=='NotSupportedError') throw error;
        }
        return {hevcReason:noDecoder};
    }
    return {};
}

function nativeClock(file,track,signal) {
    const {codedWidth,codedHeight,description}=track.config;
    check(dimensions(codedWidth,codedHeight),
        'The H.264 picture is '+codedWidth+' × '+codedHeight+'. Choose even dimensions up to 1080p.');
    check([66,77,88,100].includes(description[1]),
        'H.264 profile '+description[1]+' cannot use the direct decoder. Choose a supported local file.');
    return track.recording??videoClock(file,track.rows,signal);
}

function compressorRate({count,hz,ticks,deltas}) {
    const nominal=count ? ticks/count : [...deltas].sort((a,b)=>a-b)[Math.floor(deltas.length/2)];
    return Math.max(1,Math.min(60,hz/nominal));
}

const browserRates=new Set(['24000/1001','24','25','30000/1001','30','50','60000/1001','60']);
export function requestedRate(fps,codec) {
    if (fps==null || fps==='source') return;
    check(['h264','hevc','av1'].includes(codec) && browserRates.has(fps),
        'Choose Source or a supported frame rate for H.264, HEVC or AV1.');
    const [numerator,denominator=1]=fps.split('/').map(Number);
    // Every supported interval, including 1001/60000, is integral on this clock.
    const hz=3000000, step=hz*denominator/numerator;
    return {hz,step,rate:numerator/denominator};
}
function outputCount(seconds,rate) {
    const count=Math.max(1,Math.round(seconds*rate));
    check(count<=3600,'This rate would need '+count+' pictures. Choose a lower frame rate or a shorter clip for the 3,600-picture browser limit.');
    return count;
}

// Sample the source presentation intervals, including VFR, rather than resizing
// the old sample durations. Keep the source end with a shorter or longer final
// hold. Retain only the index map, never a queue of duplicate picture planes.
function pictureSchedule(clock,{hz,step,rate}) {
    const times=clock.expectedUs ?? clock.times ?? clock.order.map(row=>row.us);
    const seconds=clock.ticks/clock.hz, ticks=Math.round(seconds*hz);
    const count=outputCount(seconds,rate);
    check(times.length && times[0]===0 && times.every((t,i)=>Number.isSafeInteger(t) &&
        (!i || t>times[i-1])) && ticks>0 && ticks<0xffffffff,badTimes);
    const order=[], deltas=[];
    let source=0, repeated=0;
    for(let i=0;i<count;i++) {
        const start=i*step, end=i+1<count?start+step:ticks;
        const us=Math.round(start*1e6/hz);
        while(source+1<times.length && times[source+1]<=us) source++;
        if (order.at(-1)?.source===source) repeated++;
        const duration=Math.round(end*1e6/hz)-us;
        check(duration>0,badTimes);
        order.push({us,duration,source});
        deltas.push(end-start);
    }
    return {order,deltas,hz,ticks,repeated,dropped:times.length-(count-repeated)};
}

// Metadata and capability queries only. No decoder, camera, worker or
// encoder starts here. TS timing and the worker's upright raster require
// actual pictures, so leave those checks to the recording itself.
export async function inspectRecordingInput(file,{deviceTake,transport},signal) {
    checkRecordingSource(file,deviceTake);
    const {track,profile,hevcReason}=transport ? {} : await recordingDecoder(file,deviceTake,false,signal,operation=>operation());
    if (track) {
        const clock=await nativeClock(file,track,signal);
        const d=clock.display;
        const conversion=d?'Anamorphic '+d.x+':'+d.y+' pixels → '+d.w+' × '+d.h+' square pixels.':'';
        return {source:'H.264 · WebCodecs decoder'+(conversion?' · '+conversion:''),conversion,mainSource:eligibleForMain(track,clock),
            mp4:clock.mp4,videoSeconds:clock.ticks/clock.hz,width:d?.w??track.config.codedWidth,
            height:track.config.codedHeight,rate:compressorRate(clock),...(clock.trim?{trim:clock.trim}:{})};
    }
    check(globalThis.Worker && globalThis.WebAssembly,
        'This input needs the local decoder. Enable Web Workers and WebAssembly or use FFmpeg.');
    if (transport) return {source:'Selected TS program · Local decoder'};
    const clock=await phoneClock(file,signal);
    const conversion=profile?'H.264 '+profile+' · Output uses 8-bit 4:2:0.':'';
    return {source:conversion?conversion+' Local decoder':codecs.get(clock.codec)+' · Local decoder',
        conversion,hevcReason,videoSeconds:clock.ticks/clock.hz,rate:compressorRate(clock),
        ...(clock.trim?{trim:clock.trim}:{})};
}

// Simple deck copies only. Keep the plan independent of File handles, UI
// callbacks and device state. checkRecordingEncoder still probes WebCodecs
// with the selected input before Record can report encoder support.
export function localRecordRecipe(request) {
    const keys=['from','to','codec','container','bitrate_kbps','width','height','copyAudio'];
    check(request && Object.getPrototypeOf(request)===Object.prototype &&
        Reflect.ownKeys(request).every(key=>keys.includes(key) &&
            Object.hasOwn(Object.getOwnPropertyDescriptor(request,key),'value')),
        'Use only local recording settings.');
    const {from,to,codec,container,bitrate_kbps,width,height,copyAudio}=request;
    check(['a','b'].includes(from) && ['a','b'].includes(to) && from!==to,
        'Choose A to B or B to A for a local copy.');
    check(codec==='h264' && container==='mp4','Choose H.264 in MP4 for a simple local copy.');
    check(typeof copyAudio==='boolean','Choose whether to keep compatible AAC.');
    checkRecordingBitrate(bitrate_kbps);
    check((width===undefined)===(height===undefined),'Set both dimensions or clear both for automatic sizing.');
    if (width!==undefined) check(dimensions(width,height),
        'Enter two even dimensions from 16 to 1920, up to 2,073,600 pixels.');
    return Object.freeze({from,to,codec,container,bitrate_kbps,copyAudio,
        ...(width===undefined?{}:{width,height})});
}

// Menu hints only. Do not open encoders for unselected rates. A selected
// plan still has to pass the normal preflight and saved-file checks.
export async function recordingRateLimits(input,variant,signal) {
    const {codec='h264',bitrate_kbps,profile='auto'}=variant;
    const w=variant.width??input.width,h=variant.height??input.height;
    const main=codec==='hevc' || codec==='av1';
    const limits=new Map();
    await Promise.all([...browserRates].map(async fps=>{
        const {rate}=requestedRate(fps,codec);
        try {
            if (input.videoSeconds) outputCount(input.videoSeconds,rate);
            if (main && input.mainSource && w && h)
                await encoderSettings(w,h,bitrate_kbps*1000,rate,!variant.sourceSize && variant.width==null,
                    operation=>{signal.throwIfAborted();return operation();},profile,codec,undefined,true);
        } catch(error) {
            signal.throwIfAborted();
            if (error instanceof RangeError) limits.set(fps,error.message);
        }
    }));
    return limits;
}

export async function checkRecordingEncoder(input,variants,signal) {
    const sizes=[],framing=new Set();
    let usesSoftware=false,usesNative=false,autoFit=false;
    for (const {width,height,bitrate_kbps,sourceSize,profile='auto',codec='h264',fps,bitrateMode} of variants) {
        const rate=requestedRate(fps,codec)?.rate;
        if (rate && input.videoSeconds) outputCount(input.videoSeconds,rate);
        if (codec==='hevc') check(input.mainSource,input.hevcReason || hevcSourceHelp);
        if (codec==='av1') check(input.mainSource && input.mp4,av1SourceHelp);
        checkRecordingBitrate(bitrate_kbps);
        check((width==null)===(height==null),'Set both dimensions or clear both for automatic sizing.');
        const w=width??input.width,h=height??input.height;
        if (bitrateMode!==undefined) check(input.rate && w && h,constantRateHelp);
        if (!input.rate || !w || !h) return input.source+' · Picture size and H.264 settings checked during recording.';
        check(dimensions(w,h),'Enter two even dimensions from 16 to 1920, up to 2,073,600 pixels.');
        const {settings,Encoder,software}=await encoderSettings(w,h,bitrate_kbps*1000,rate??input.rate,!sourceSize && width==null,
            operation=>{signal.throwIfAborted();return operation();},profile,codec,bitrateMode,!!rate,signal);
        if (software || (!webSoftware() && (codec==='hevc' || codec==='av1')))
            await probeMain(settings,signal,Encoder);
        if (software) {
            usesSoftware=true;
            if (settings.width!==w || settings.height!==h) autoFit=true;
        } else usesNative=true;
        if (input.width && input.height) {
            const [aw,ah]=pictureBox(input.width,input.height,settings.width,settings.height);
            if (aw<settings.width) framing.add('Black bars on the sides keep the full picture.');
            if (ah<settings.height) framing.add('Black bars above and below keep the full picture.');
        }
        sizes.push(settings.width+' × '+settings.height);
    }
    const label=variants[0].codec==='av1'?'AV1 Main':variants[0].codec==='hevc'?'HEVC Main':'H.264';
    const path=usesSoftware?(usesNative?' · Browser and software encoding':' · Software encoding'):'';
    const fit=autoFit?' · Auto fit included':'';
    return [input.source+' · '+label+path+fit+' · '+[...new Set(sizes)].join(' and ')+'.',...framing].join(' ');
}

const av1SourceHelp='Browser AV1 needs an upright, progressive H.264 MP4 tagged limited-range BT.709. Choose H.264 MP4 or use FFmpeg.';
const hevcGeometryHelp='Browser HEVC needs an upright MP4 without a display transform. Choose H.264 for rotation or use FFmpeg.';
const hevcSourceHelp='For browser HEVC, start with a progressive limited-range BT.709 H.264 MP4. Choose H.264 output for other inputs.';

// Some devices accept an HEVC configuration but report full range or sRGB
// for known limited BT.709 samples. Never relabel that result in the MP4.
function checkHEVCColor(color) {
    check(color?.fullRange===false && color.primaries==='bt709' && color.transfer==='bt709' && color.matrix==='bt709',
        'This HEVC encoder cannot confirm limited-range BT.709 color. Choose H.264 MP4 or use FFmpeg. Both decks are unchanged.');
}

// The browser may emit low-overhead AV1 with no decoderConfig. Derive av1C
// from the in-band sequence header. Only one ordinary Main operating point,
// explicit limited BT.709, no super-resolution or film grain.
const av1HeaderHelp='Could not verify AV1 Main 8-bit BT.709 output. Choose H.264 MP4 or use FFmpeg.';
function av1Sequence(data,width,height,reading) {
    let at=0;
    function read(n=1) {
        check(at+n<=data.length*8,av1HeaderHelp);
        let value=0;
        while(n--) {
            value=value*2+((data[at>>3]>>(7-(at&7)))&1);
            at++;
        }
        return value;
    }
    // Profile 0, moving pictures, no timing info, one operating point.
    // The initial display delay is a decoder buffer hint, never a PTS offset.
    check(!read(5) && !read(),av1HeaderHelp);
    const delay=read();
    check((reading || !delay) && !read(5) && !read(12),av1HeaderHelp);
    const level=read(5);
    check([0,1,4,5,8,9].includes(level) && (level<8 || !read()),av1HeaderHelp);
    if (delay && read()) read(4);
    const w=1+read(4),h=1+read(4);
    check(1+read(w)===width && 1+read(h)===height && !read(),av1HeaderHelp);
    read(7); // superblock size and intra/inter prediction tools
    const hint=read();
    if (hint) read(2);
    const screen=read()?2:read();
    const integerPerFrame=!!screen && !!read();
    if (screen && !integerPerFrame) read();
    if (hint) read(3);
    check(!read(),av1HeaderHelp);
    read(2); // CDEF and restoration
    // 8-bit, color, explicit 709 primaries, transfer and matrix, limited.
    check(!read(2) && read() && read(24)===0x010101 && !read(),av1HeaderHelp);
    const position=read(2);
    read(); // separate_uv_delta_q
    check(position<3 && !read() && read() && data.length*8-at<8,av1HeaderHelp);
    while (at<data.length*8) check(!read(),av1HeaderHelp);
    return {level,position,screen,integerPerFrame};
}

// The encoder still emits one ordinary shown picture. Only the input
// validator passes a budget for additional decode dependencies.
function av1Sample(chunk,width,height,previous,input) {
    check(chunk.byteLength>0 && chunk.byteLength<=4*MiB,av1HeaderHelp);
    const bytes=new Uint8Array(chunk.byteLength);
    chunk.copyTo(bytes);
    let pos=0,sequence=previous;
    function obu(type) {
        // No extension or reserved bits. Require an explicit, bounded length.
        check(bytes[pos++]===((type<<3)|2),av1HeaderHelp);
        let size=0;
        for (let shift=0;;shift+=7) {
            check(shift<=21 && pos<bytes.length,av1HeaderHelp);
            const b=bytes[pos++];
            size+=(b&127)*2**shift;
            if (!(b&128)) break;
        }
        check(pos+size<=bytes.length,av1HeaderHelp);
        const start=pos;
        pos+=size;
        return bytes.subarray(start,pos);
    }
    if (bytes[0]===0x12) check(!obu(2).length,av1HeaderHelp);
    const start=pos, key=chunk.type==='key';
    if (key) {
        const payload=obu(1);
        check(payload.length<=256,av1HeaderHelp);
        const {level,position,screen,integerPerFrame}=av1Sequence(payload,width,height,!!input);
        const header=bytes.subarray(start,pos);
        const record=Uint8Array.of(0x81,level,12|position,0,...header);
        if (previous) check(record.length===previous.record.length &&
            record.every((b,i)=>b===previous.record[i]),'The AV1 sequence changed. Both decks are unchanged.');
        sequence={record,screen,integerPerFrame};
    }
    check(sequence,av1HeaderHelp);
    if (input && !key && bytes[pos]===0x1a) {
        // FRAME_HEADER with show_existing_frame, a three-bit slot and
        // trailing bits. The decoder resolves the slot on the original clock.
        const show=obu(3);
        check(show.length===1 && (show[0]&0x8f)===0x88,av1HeaderHelp);
    } else {
        for (let i=0;;i++) {
            const frame=obu(6);
            check(frame.length>=2,av1HeaderHelp);
            const hidden=!!input && !key && (frame[0]>>3)===5; // showable hidden inter
            if (hidden) {
                check(i<7,av1HeaderHelp);
                input.remaining--;
                check(input.remaining>=0,av1HeaderHelp);
            } else check((frame[0]>>4)===(key?1:3),av1HeaderHelp);
            // Hidden frames have an extra showable_frame bit. Only accept
            // screen tools on input keys with both selectors per picture.
            // AV1 §5.9.2 puts force_integer_mv before frame_size_override_flag.
            const prefix=(frame[0]<<8)|frame[1];
            let flag=key?10:hidden?8:9;
            if (sequence.screen===2) {
                const allowScreen=prefix & (1<<flag);
                flag--;
                if (allowScreen) {
                    check(key && input?.screenKeys && sequence.integerPerFrame,av1HeaderHelp);
                    flag--; // force_integer_mv, read even for intra frames
                }
            } else check(!sequence.screen,av1HeaderHelp);
            check(!(prefix & (1<<flag)),av1HeaderHelp);
            if (!hidden) break;
        }
    }
    check(pos===bytes.length,av1HeaderHelp);
    return {sample:bytes.subarray(start),sequence};
}

// Test only an explicit HEVC or AV1 choice with one generated gray picture.
// The existing preflight timer and every change of source or plan abort it.
async function probeMain(settings,signal,Encoder) {
    const av1=settings.codec.startsWith('av01.');
    signal.throwIfAborted();
    let encoder,frame,verified=false,failure,av1Codec;
    const close=()=>{if (encoder && encoder.state!=='closed') encoder.close();};
    signal.addEventListener('abort',close,{once:true});
    try {
        const {width,height}=settings;
        encoder=new Encoder({
            error:error=>{failure=error;},
            output(chunk,metadata) {
                try {
                    if (av1) {
                        const {record}=av1Sample(chunk,width,height).sequence;
                        av1Codec='av01.0.'+String(record[1]).padStart(2,'0')+'M.08';
                    }
                    else {
                        const cfg=metadata?.decoderConfig;
                        checkHEVCColor(cfg?.colorSpace);
                        checkHEVCRecord(new Uint8Array(cfg.description),width,height);
                        if (Encoder!==globalThis.VideoEncoder) {
                            check(chunk.byteLength<=4*MiB,'HEVC test picture is too large.');
                            const data=new Uint8Array(chunk.byteLength);
                            chunk.copyTo(data);
                            checkHEVCSample(data);
                        }
                    }
                    verified=chunk.type==='key' && chunk.byteLength>0;
                } catch (error) {failure=error;}
            }
        });
        encoder.configure(settings);
        const bytes=new Uint8Array(width*height*3/2).fill(128);
        frame=new VideoFrame(bytes,{format:'I420',codedWidth:width,codedHeight:height,timestamp:0,
            colorSpace:{primaries:'bt709',transfer:'bt709',matrix:'bt709',fullRange:false}});
        encoder.encode(frame,{keyFrame:true});
        await encoder.flush();
        signal.throwIfAborted();
        if (failure) throw failure;
        if (av1 && verified) {
            const reader=Encoder!==globalThis.VideoEncoder?(await import('./software-read.js')).SoftwareDecoder:globalThis.VideoDecoder;
            const support=await reader?.isConfigSupported?.({
                codec:av1Codec,codedWidth:width,codedHeight:height
            }).catch(()=>null);
            signal.throwIfAborted();
            check(support?.supported,'This browser cannot verify AV1 playback. Choose H.264 MP4 or use FFmpeg.');
        }
        check(verified,(av1?'AV1':'HEVC')+' did not return a test picture. Choose H.264 MP4 or use FFmpeg.');
    } finally {
        signal.removeEventListener('abort',close);
        frame?.close();
        close();
    }
}

// The container must explicitly declare limited-range BT.709. Every source
// SPS must also be progressive AVC, with no contradictory color signals.
function eligibleForMain(track,clock) {
    if (track.recording || clock.range709!==false) return false;
    const d=track.config.description, count=d[5]&31;
    let pos=6;
    try {
        for (let i=0;i<count;i++) {
            const n=d[pos]*256+d[pos+1];
            pos+=2;
            if (!n || pos+n>d.length) return false;
            const {full,tags}=avcSignal(d.subarray(pos,pos+n));
            if (full || tags?.some(value=>value!==1 && value!==2)) return false;
            pos+=n;
        }
        return count>0;
    } catch {return false;}
}

// Check the single-layer Main SPS prefix, including the conformance window.
// The MP4 sample entry and hvcC alone cannot establish the coded format.
function checkHEVCSPS(sps,width,height,fail) {
    check(sps.length<=65535 && sps[0]===0x42 && sps[1]===1,fail);
    const bytes=[];
    for (let i=2;i<sps.length;i++) {
        if (!sps[i-2] && !sps[i-1]) {
            check(sps[i]>2,fail);
            if (sps[i]===3) {
                check(sps[i+1]<=3,fail);
                continue;
            }
        }
        bytes.push(sps[i]);
    }
    let pos=0;
    function read(n=1) {
        check(pos+n<=bytes.length*8,fail);
        let value=0;
        while (n--) {
            value=value*2+((bytes[pos>>3]>>(7-(pos&7)))&1);
            pos++;
        }
        return value;
    }
    function ue() {
        let n=0;
        while (!read()) check(++n<=15,fail);
        return 2**n-1+read(n);
    }
    const layers=(read(8)>>1)&7; // sps_max_sub_layers_minus1
    check(layers<=6 && (read(8)&0xdf)===1,fail); // Main, either tier
    pos+=88; // compatibility flags, constraints and level
    if (layers) {
        const flags=Array.from({length:layers},()=>read(2));
        check(read(16-2*layers)===0,fail);
        for (const f of flags) pos+=(f&2?88:0)+(f&1?8:0);
    }
    check(ue()<=15 && ue()===1,fail); // SPS id, chroma_format_idc
    let w=ue(), h=ue();
    if (read()) { // 4:2:0 crop units are two luma samples on both axes.
        w-=2*(ue()+ue());
        h-=2*(ue()+ue());
    }
    check(w===width && h===height && ue()===0 && ue()===0,fail);
}

// A hvc1 track needs stable parameter sets outside the samples. An Annex B
// byte stream or an in-band parameter change cannot be labelled as hvc1.
function checkHEVCRecord(d,width,height) {
    const fail='Could not verify HEVC Main headers. Use H.264 or FFmpeg.';
    check(d.length>=23 && d.length<=65536 && d[0]===1 && (d[1]&0xdf)===1 && (d[16]&3)===1 &&
        !(d[17]&7) && !(d[18]&7) && (d[21]&3)===3,fail);
    let pos=23;
    const present=new Set();
    for(let i=0;i<d[22];i++) {
        check(pos+3<=d.length,fail);
        const kind=d[pos++]&63, count=d[pos]*256+d[pos+1];
        pos+=2;
        for(let j=0;j<count;j++) {
            check(pos+2<=d.length,fail);
            const length=d[pos]*256+d[pos+1];
            pos+=2;
            check(length>=3 && pos+length<=d.length && d[pos]>>1===kind && (d[pos+1]&7),fail);
            if (kind===33) checkHEVCSPS(d.subarray(pos,pos+length),width,height,fail);
            present.add(kind);
            pos+=length;
        }
    }
    check(pos===d.length && [32,33,34].every(type=>present.has(type)),fail);
}

function checkHEVCSample(data) {
    const view=new DataView(data.buffer,data.byteOffset,data.byteLength);
    const fail='The browser returned incompatible HEVC samples. Choose H.264 or FFmpeg.';
    let picture=false;
    for (let pos=0;pos<data.length;) {
        check(pos+6<=data.length,fail);
        const size=view.getUint32(pos);
        pos+=4;
        const kind=data[pos]>>1;
        check(size>=3 && pos+size<=data.length && kind<64 && (data[pos+1]&7) &&
            (kind<32 || kind>34),fail);
        if (kind<32) picture=true;
        pos+=size;
    }
    check(picture,fail);
}

async function encodeAttempt(file, {kbps,width,height,sourceSize=false,gop,fps,bitrateMode,container='mp4',profile='auto',codec='h264',
    onSchedule,onVerified,onTransportTrack,onPlayback,copyAudio=true,onAudio,onTransportAudio,transportOutput=false,transport=false,deviceTake=false}, signal, onProgress, onStage, originalPlanes, review, rendered=false) {
    signal?.throwIfAborted();
    checkRecordingSource(file,deviceTake,review,codec);
    checkRecordingBitrate(kbps);
    check(container==='mp4' || container==='mov','Choose MP4 or QuickTime MOV for browser recording.');
    const hevc=codec==='hevc', av1=codec==='av1', main=hevc || av1;
    const rate=requestedRate(fps,codec);
    check(!review || !rate,'Keep the original frame rate for a review.');
    const sourceHelp=av1?av1SourceHelp:hevcSourceHelp;
    check(codec==='h264' || (main && container==='mp4' && ['main','auto'].includes(profile) &&
        !review && !transport && !transportOutput && !rendered),sourceHelp);
    check(profile==='auto' || avcProfiles.has(profile),'Choose Automatic, Baseline, Main or High for H.264.');
    check(typeof sourceSize==='boolean' && (!sourceSize || (width==null && height==null)),
        'Choose either Source size or explicit dimensions.');
    check(gop===undefined || (Number.isInteger(gop) && gop>=1 && gop<=600),
        'Choose a whole GOP length from 1 to 600 frames.');
    const controller = new AbortController();
    const stop = error => controller.abort(error);
    const aborted = () => stop(signal.reason);
    signal?.addEventListener('abort', aborted, {once:true});
    const job = controller.signal;
    let timer, decoder, encoder, worker, proxy;
    // A repeating source picture and the upstream decoder can both be waiting.
    const waiting=new Set();
    function wake() {
        for (const resolve of waiting) resolve();
        waiting.clear();
    }
    async function progress() {
        let resume;
        try { await wait(()=>new Promise(resolve=>{waiting.add(resolve);resume=resolve;})); }
        finally { waiting.delete(resume); }
    }
    function heartbeat(opening=false) {
        clearTimeout(timer);
        timer = setTimeout(() => stop(Error(opening?
            'The local decoder could not start. Check your connection and reopen the recording.':
            'The browser codec stopped responding. Try a shorter clip.')), opening?60000:20000);
        wake();
    }
    async function wait(operation) {
        job.throwIfAborted();
        let cancel;
        try {
            const value = await new Promise((resolve,reject) => {
                cancel = () => reject(job.reason);
                job.addEventListener('abort', cancel, {once:true});
                Promise.resolve(operation()).then(resolve,reject);
            });
            job.throwIfAborted();
            return value;
        } finally { job.removeEventListener('abort', cancel); }
    }

    heartbeat();
    try {
        let clock, picture, w, h, audio, sdr, detail, status;
        if (rendered) onStage('decoding','Checking camera color and orientation');
        else onStage('timing');
        const auto=!sourceSize && width==null && height==null;
        const track=rendered ? await wait(()=>cameraDisplay(file,job)) : review || transport || transportOutput || originalPlanes ? null :
            (await recordingDecoder(file,deviceTake,copyAudio,job,wait)).track;
        if (main && !originalPlanes) check(track && !track.recording,sourceHelp);
        const {rows,config}=track || {};
        if (review) {
            clock=review.clock;
            if (review.sound) {
                heartbeat(true);
                audio=await wait(()=>reviewSound(review.sound,clock,job));
            }
        }
        else if (!track) {
            const startWorker=()=>new Worker(new URL('./engine/quality-worker.js?v=studio1815',import.meta.url),{type:'module'});
            if (transport) {
                onStage('timing','Reading the selected TS video');
                heartbeat(true);
                worker=startWorker();
                const {times}=await wait(()=>readPicture(worker,{transportClock:file},n=>{
                    heartbeat();
                    onStage('timing','Read '+n+' TS pictures');
                }));
                worker.terminate();
                worker=null;
                clock=programClock(times);
            } else clock=await wait(()=>phoneClock(file,job));
            onStage('decoding',originalPlanes?'Preserving the original color range':'Opening the recording on this device');
            heartbeat(true);
            worker=startWorker();
            try { picture=await wait(()=>readPicture(worker,{encode:file})); }
            catch(error) {
                job.throwIfAborted();
                if (transport) throw error;
                const reason=codecs.get(clock.codec)+' ('+clock.codec+') · '+error.message;
                const failure=error instanceof UnsupportedColor?new UnsupportedColor(reason):Error(reason);
                if (!(error instanceof UnsupportedColor) || originalPlanes || clock.codec!=='avc1') throw failure;
                worker.terminate();
                onStage('decoding','Checking the original SDR color profile');
                try { sdr=await wait(()=>phoneSDR(file,clock.trim?.sourceFrames??clock.count,job,heartbeat)); }
                catch { job.throwIfAborted(); throw failure; }
                clock.sdrTags=sdr.tags;
                worker=startWorker();
                picture=await wait(()=>readPicture(worker,{encode:sdr.input}));
            }
            heartbeat();
            check(!picture.end,'No complete video frames were found.');
            // Transport playback requires known limited-range planes. Preserve
            // partial AVC descriptions without filling in missing components.
            if (transportOutput && picture.assumed && !sdr && clock.codec==='avc1') {
                sdr=await wait(()=>phoneSDR(file,clock.trim?.sourceFrames??clock.count,job,heartbeat));
                check(!sdr.toLimited,colorHelp);
                clock.sdrTags=sdr.tags;
            }
            if (transportOutput && sdr) check(sdr.tags.every(n=>n===1 || n===2),transportColorHelp);
            if (transport) clock.originUs=picture.originUs;
            // The first retained picture supplies the program time origin.
            // Check the selected audio before feeding any frame to the encoder.
            if (transport && copyAudio) {
                const {file:original,program,pid,audioChoice}=transport;
                heartbeat(true);
                onStage('timing','Checking AAC for the selected TS program');
                const {readTransportAAC}=await wait(()=>import('./transport-picture.js?v=studio1815'));
                try {
                    const aac=await wait(()=>readTransportAAC(original,program,pid,job,audioChoice));
                    audio=programAudioTrack(aac,clock);
                    detail='Program '+program+' · AAC PID '+aac.pid+' copied without re-encoding.';
                } catch (error) {
                    job.throwIfAborted();
                    if (error.name!=='TransportAudioError' && !(error instanceof RangeError)) throw error;
                    const reason=error.name==='TransportAudioError'?error.message:'Check AAC timing and coverage.';
                    if (audioChoice) throw new RangeError('Cannot copy AAC PID '+audioChoice.pid+'. '+reason+
                        ' Choose another track or turn off audio. Both decks are unchanged.');
                    detail='Video only. '+reason;
                }
                heartbeat();
            }
            if (clock.videoDelay) check(Math.abs(picture.originUs-clock.firstUs)<=1,badStart);
            if (originalPlanes) check(!picture.hlg && !picture.assumed,'The decoder could not verify the original BT.709 color range.');
            clock.hlg=picture.hlg;
            w=picture.width;
            h=picture.height;
        } else {
            w=config.codedWidth;
            h=config.codedHeight;
            if (rendered && track.turn%2) [w,h]=[h,w];
            clock=await wait(()=>rendered?videoClock(file,rows,job,true):nativeClock(file,track,job));
            if (clock.display) {
                w=clock.display.w;
                onStage('preparing','Converting anamorphic input to square pixels');
            }
        }
        // The worker returns upright pictures. Source keeps the displayed raster
        // exactly, even when Auto would shrink it to fit this device.
        if (sourceSize) {
            check(dimensions(w,h),'Source size '+w+' × '+h+' exceeds browser limits. Choose even dimensions up to 1920 per side and 2,073,600 pixels, or use FFmpeg.');
            [width,height]=[w,h];
        } else if (auto) [width,height]=worker?fitHD(w,h):[w,h];
        check(dimensions(width,height), 'Enter two even dimensions from 16 to 1920, up to 2,073,600 pixels.');
        const {order,deltas,range709}=clock;
        const sourceCount=worker ? clock.count : order.length;
        const schedule=rate && pictureSchedule(clock,rate);
        const outputOrder=schedule?.order ?? order;
        const count=schedule ? outputOrder.length : sourceCount;
        const colorProfile=rendered?'Device-rendered SDR':sdr ? (sdr.toLimited?'Full to limited SDR · ':'Original SDR · ')+sdr.tags.join('-') : picture?.hlg ? '8-bit HLG base layer' :
            picture?.assumed ? 'Assumed limited BT.709' : 'BT.709';
        onStage('preparing',picture || rendered ? width+' × '+height+' · '+colorProfile : '');
        // The decoder retry uses this same File and only runs after a verified
        // native AVC source returned a different color range or transfer.
        if (av1) check(originalPlanes && softwareEnabled() ? (await wait(()=>videoInfo(file,job,false,true))).mp4 : clock.mp4,av1SourceHelp);
        if (main) check(originalPlanes ? range709===false : eligibleForMain(track,clock),sourceHelp);
        // An MP4 entry can look compatible while edits, channel elements
        // or packet boundaries prevent copying it. Check the original before
        // spending the video encode or preparing any replacement.
        if (main && copyAudio && !transport) {
            onStage('timing','Checking source AAC');
            try {
                audio=await wait(()=>audioTrack(file,job,clock));
            } catch (error) {
                job.throwIfAborted();
                if (!(error instanceof RangeError)) throw error;
                throw new RangeError('Could not keep the original AAC. Choose No audio or use FFmpeg. Both decks are unchanged.');
            }
        }
        const {settings,Encoder,software}=await encoderSettings(width,height,kbps*1000,rate?.rate??compressorRate(clock),auto,wait,profile,codec,bitrateMode,!!rate,webSoftware()?job:undefined);
        const smaller=width!==settings.width || height!==settings.height;
        const realtime=settings.latencyMode==='realtime';
        ({width,height}=settings);
        if (smaller || realtime) onStage('preparing',width+' × '+height+(smaller?' · Auto fit':'')+
            (software?' · Software encoding':realtime?' · Low latency':'')+(picture || rendered?' · '+colorProfile:''));
        const samples = [], keys = [];
        let description, sequence, size = 0, decoded = 0, submitted = 0, lastKey = -Infinity, color;
        onProgress(0, count);
        job.throwIfAborted();
        encoder = new Encoder({
            error:stop,
            output(chunk, metadata) {
                if (job.aborted) return;
                try {
                    const index = samples.length, expected = outputOrder[index];
                    check(chunk.timestamp === (review || rendered || schedule ? expected?.encoderUs : expected?.us) && (index || chunk.type === 'key'),
                        'The browser encoder dropped or reordered a frame. No file was saved.');
                    const cfg = metadata?.decoderConfig;
                    if (!av1 && cfg) {
                        // The original-plane retry can correct a decoder conversion.
                        // It cannot fix HEVC output tags. Check them on every path.
                        if (hevc) checkHEVCColor(cfg.colorSpace);
                        else if (!worker) verifyColor(cfg.colorSpace, range709);
                        const bytes = new Uint8Array(cfg.description);
                        check(bytes.length >= 7 && bytes.length <= 65536 && bytes[0] === 1 &&
                            (!description || (description.length === bytes.length && bytes.every((b,i) => b === description[i]))),
                            'The encoder changed the '+(hevc?'HEVC':'AVC')+' configuration.');
                        if (hevc && !description) checkHEVCRecord(bytes,width,height);
                        description = bytes;
                    }
                    if (transportOutput && size+chunk.byteLength>cap)
                        throw transportOverflow(size+chunk.byteLength,clock.ticks/clock.hz,true);
                    check(chunk.byteLength>0 && chunk.byteLength<=4*MiB && size+chunk.byteLength<=cap,
                        'The encode is too large. Try a lower bitrate or shorter clip.');
                    let data;
                    if (av1) {
                        const parsed=av1Sample(chunk,width,height,sequence);
                        sequence=parsed.sequence;
                        description=sequence.record;
                        data=parsed.sample;
                    } else {
                        check(description,'The encoder did not provide '+(hevc?'HEVC':'AVC')+' headers.');
                        data=new Uint8Array(chunk.byteLength);
                        chunk.copyTo(data);
                        if (hevc) checkHEVCSample(data);
                    }
                    size+=data.length;
                    samples.push(data);
                    if (chunk.type === 'key') keys.push(samples.length);
                    heartbeat();
                    if (samples.length < count) onProgress(samples.length, count);
                } catch (error) { stop(error); }
            }
        });
        encoder.ondequeue = wake;
        encoder.configure(settings);
        let rectangle;
        const remember=box=>{rectangle=box;};
        const encodedFrom=[], sourceUs=[];
        // The MP4 reader verifies the saved sample table for each codec
        // before issuing an order. AV1 also reopens every saved picture.
        const recordOrder=onSchedule && (codec==='h264' || main) && container==='mp4' &&
            !transport && !review && !clock.trim && !clock.videoDelay;
        const sourceFit=recordOrder && !schedule;
        function submit(frame) {
            const keyFrame = gop===undefined ? frame.timestamp - lastKey >= 2000000 : submitted%gop===0;
            if (keyFrame) lastKey = frame.timestamp;
            encoder.encode(frame, {keyFrame});
            if (onSchedule && schedule) encodedFrom.push(decoded);
            else if (sourceFit && (rectangle || av1)) {
                // Source fps has no rate plan. Retain the actual accepted frame.
                encodedFrom.push(decoded);
                sourceUs.push(frame.timestamp);
            }
            submitted++;
            heartbeat();
        }
        async function encoderReady() {
            while (encoder.encodeQueueSize>=(realtime?1:4) || submitted-samples.length>=48) await progress();
        }
        async function submitPicture(frame) {
            if (!schedule) submit(frame);
            else {
                while (outputOrder[submitted]?.source===decoded) {
                    await encoderReady();
                    job.throwIfAborted();
                    const row=outputOrder[submitted];
                    const copy=new VideoFrame(frame,{timestamp:row.us,duration:row.duration});
                    try {
                        check(Math.abs(copy.timestamp-row.us)<=1 &&
                            (!submitted || copy.timestamp>outputOrder[submitted-1].encoderUs),badTimes);
                        row.encoderUs=copy.timestamp;
                        submit(copy);
                    } finally { copy.close(); }
                }
            }
            decoded++;
            // A discarded picture still releases a slot on the decode side.
            if (schedule) heartbeat();
        }
        if (review) {
            for (let i=0;i<count;i++) {
                await encoderReady();
                await wait(()=>review.draw(i));
                check(review.canvas.width===width && review.canvas.height===height,'Review picture size changed.');
                const frame=new VideoFrame(review.canvas,{timestamp:order[i].us,duration:deltas[i]});
                try {
                    // WebKit can round a canvas timestamp by one microsecond.
                    // Match the encoder to the actual frame, keeping exact MP4 times.
                    check(Math.abs(frame.timestamp-order[i].us)<=1 && (!i || frame.timestamp>order[i-1].encoderUs),
                        'The browser changed the order or timing of review pictures.');
                    order[i].encoderUs=frame.timestamp;
                    await submitPicture(frame);
                } finally { frame.close(); }
            }
        } else if (worker) {
            const colorSpace=sdr?.colorSpace ?? (clock.hlg ?
                {primaries:'bt2020',transfer:'hlg',matrix:'bt2020-ncl',fullRange:false} :
                {primaries:'bt709',transfer:'bt709',matrix:'bt709',fullRange:false});
            const fit=pictureFit(w,h,width,height,colorSpace.fullRange,w,h,remember,software);
            if (fit) onStage('preparing',software?'Fitting the full picture':'Fitting the full picture with black bars');
            while (!picture.end) {
                await encoderReady();
                const {bytes}=picture;
                // Subtract timestamps before rounding. Rounding the two
                // endpoints separately can move a delayed picture by 1 µs.
                const us=clock.expectedUs?.[decoded]??picture.us;
                if (transport) check(us===clock.times[decoded],'The TS picture times changed between reads. Reopen the program.');
                if (clock.expectedUs) check(Number.isSafeInteger(picture.us) && Math.abs(us-picture.us)<=1,
                    'Decoded frame '+(decoded+1)+' disagrees with its timestamp.'+clockHelp);
                check(picture.width===w && picture.height===h && picture.hlg===clock.hlg,
                    'The picture size or color changed within the recording.'+clockHelp);
                check(decoded<sourceCount && Number.isSafeInteger(us) && us<clock.ticks &&
                    (decoded ? us>order.at(-1).us : us===0),badTimes);
                // Leave unspecified SDR color tags unset in the copy too.
                if(sdr) {
                    check(picture.assumed && !picture.hlg,colorHelp);
                    sdr.toLimited?.(bytes,w*h);
                }
                else if(picture.assumed) clock.range709=null;
                if(decoded) deltas.push(us-order.at(-1).us);
                order.push({us});
                const frame=new VideoFrame(fit?fit(bytes):bytes,{format:'I420',
                    codedWidth:fit?width:w,codedHeight:fit?height:h,timestamp:us,colorSpace});
                try { await submitPicture(frame); } finally { frame.close(); }
                if (clock.trim && decoded===sourceCount) break;
                picture=await wait(()=>readPicture(worker,{next:true}));
            }
            deltas.push(clock.ticks-order.at(-1).us);
        } else {
            const surface=rendered ? document.createElement('canvas') : null;
            if (surface) {surface.width=width;surface.height=height;}
            const ctx=surface?.getContext('2d',{alpha:false,colorSpace:'srgb'});
            if (rendered) check(ctx,'This device could not render the camera picture.');
            const {codedWidth:sourceW,codedHeight:sourceH}=config;
            const dw=clock.display?.dw??w;
            const [visibleW,visibleH]=pictureBox(dw,h,width,height);
            const bars=visibleW!==width || visibleH!==height;
            const needsFit=(bars || !!clock.display || (software && (sourceW!==width || sourceH!==height))) && !rendered;
            let convert,pending=Promise.resolve();
            if (bars) onStage('preparing','Fitting the full picture with black bars');
            if (rendered && bars) {
                ctx.fillStyle='black';
                ctx.fillRect(0,0,width,height);
                ctx.translate((width-visibleW)/2,(height-visibleH)/2);
                ctx.scale(visibleW/width,visibleH/height);
            }
            async function accept(frame) {
                try {
                    if (job.aborted || clock.skip?.delete(frame.timestamp)) return;
                    const displayOK=frame.displayHeight===sourceH && (frame.displayWidth===sourceW ||
                        (clock.display && Math.abs(frame.displayWidth-dw)<=1));
                    check(frame.timestamp === order[decoded]?.us && displayOK &&
                        frame.visibleRect?.width === sourceW && frame.visibleRect.height === sourceH &&
                        frame.codedWidth <= Math.ceil(sourceW / 16) * 16 && frame.codedHeight <= Math.ceil(sourceH / 16) * 16,
                        'The decoded dimensions or timestamps changed.');
                    if (rendered) check(!['pq','hlg'].includes(frame.colorSpace?.transfer),colorHelp);
                    else verifyColor(frame.colorSpace, range709);
                    const tag = JSON.stringify(frame.colorSpace);
                    check(!decoded || color === tag, 'The source color format changed mid-clip.');
                    color = tag;
                    if (needsFit) {
                        convert??=fitDecoded(sourceW,sourceH,width,height,
                            pictureFit(sourceW,sourceH,width,height,frame.colorSpace.fullRange??range709,dw,h,remember,software));
                        const fitted=await convert(frame);
                        try {
                            job.throwIfAborted();
                            check(fitted.timestamp===frame.timestamp,badClock);
                            await submitPicture(fitted);
                        } finally { fitted.close(); }
                        return;
                    }
                    if (!rendered) { await submitPicture(frame); return; }
                    paint(ctx,frame,track.turn);
                    const output=new VideoFrame(surface,{timestamp:frame.timestamp});
                    try {
                        check(Math.abs(output.timestamp-frame.timestamp)<=1,badClock);
                        order[decoded].encoderUs=output.timestamp;
                        await submitPicture(output);
                    } finally { output.close(); }
                } catch (error) { stop(error); }
                finally { frame.close(); }
            }
            decoder = new VideoDecoder({
                error:stop,
                output(frame) {
                    // The decode loop bounds outstanding pictures. Keep one
                    // asynchronous plane copy in flight and drain it at EOF.
                    if (needsFit || schedule) pending=pending.then(()=>accept(frame));
                    else void accept(frame);
                }
            });
            decoder.configure(config);
            for (let i = 0; i < (clock.decodeCount??sourceCount); i++) {
                // Bound both decoder lookahead for B pictures and encoder backlog.
                while (i - decoded >= 24 || encoder.encodeQueueSize >= (realtime ? 1 : 6) || submitted - samples.length >= 48)
                    await progress();
                const {offset, size, us, key} = rows[i];
                const data = await wait(() => file.slice(offset, offset + size).arrayBuffer());
                check(data.byteLength === size, 'The source file changed. Please reopen it.');
                if (rendered) checkCameraSample(data);
                decoder.decode(new EncodedVideoChunk({timestamp:us, type:key ? 'key' : 'delta', data}));
            }
            await wait(() => decoder.flush());
            await wait(() => pending);
        }
        check(decoded === sourceCount, 'The decoder missed a frame.');
        check(submitted === count, 'The requested frame rate could not be completed.');
        await wait(() => encoder.flush());
        check(samples.length === count, 'The encoder missed a frame.');
        onStage('checking');
        if (worker && !main) description=pictureHeaders(description,clock);
        status=audio?'copied':detail?'unsupported':'disabled';
        if (copyAudio && !transport) {
            if (main) status=audio?'copied':'absent';
            else if (track?.recording) {
                audio=clock.audio;
                status=audio?'copied':clock.hasAudio?'unsupported':'absent';
                if (status==='unsupported') detail='Video only. Could not copy the microphone or shared audio.';
            } else {
                try {
                    audio=await wait(()=>audioTrack(file,job,clock));
                    status=audio?'copied':'absent';
                } catch(error) {
                    job.throwIfAborted();
                    if (!(error instanceof RangeError)) throw error;
                    if (clock.videoDelay) throw new RangeError('Could not verify AAC with the delayed video start. '+
                        'Turn off audio copying or export a continuous MOV or MP4 from the original.');
                    status='unsupported';
                }
            }
        }
        const format={...settings,container,transportOutput};
        // AAC was inspected against the source clock. Its packets and edits
        // stay untouched while the video sample table changes independently.
        const outputClock=schedule ? {...clock,...schedule} : clock;
        let output=mux(format,outputClock,description,samples,keys,size,audio);
        if(!output) {
            check(!transport?.audioChoice,'The selected audio would exceed 64 MiB. Choose a lower bitrate or a shorter clip.');
            check(!review?.sound,'The review with sound exceeds 64 MiB. Choose a shorter excerpt or Silent.');
            status='size';
            detail=undefined;
            output=mux(format,outputClock,description,samples,keys,size);
        }
        const verify = await wait(()=>readTrack(output,job,av1?'av01':hevc));
        const info=await wait(()=>renditionMetadata(output,job,container,status==='copied'?audio:null));
        check(info.hasAudio===(status==='copied') && (!info.hasAudio ||
            (info.audioHz===audio.hz && info.channels===audio.channels)),'AAC track verification failed.');
        check(!info.hasCaptions && verify.rows.length === outputOrder.length && verify.rows.every((r,i) => r.us === outputOrder[i].us) &&
            info.videoSeconds===outputClock.ticks/outputClock.hz && verify.config.codedWidth === width &&
            verify.config.codedHeight === height, 'Movie verification failed.');
        let actualProfile;
        if (main) {
            const saved=verify.config.description;
            check(saved.length===description.length && saved.every((v,i)=>v===description[i]),
                'Saved '+(av1?'AV1':'HEVC')+' headers changed. Both decks are unchanged.');
            actualProfile='main';
        } else {
            // Some encoders report a requested codec string even when the AVC
            // payload uses another profile. Read every SPS from the saved file.
            const avcc=verify.config.description, id=avcc[1], countSPS=avcc[5]&31;
            actualProfile=[...avcProfiles].find(([,value])=>value===id)?.[0];
            check(actualProfile && countSPS && (profile==='auto' || profile===actualProfile),
                'The browser did not honor the H.264 profile. Try Automatic or use FFmpeg.');
            let pos=6;
            for (let i=0;i<countSPS;i++) {
                const length=avcc[pos]*256+avcc[pos+1];
                pos+=2;
                check(length>1 && pos+length<=avcc.length && avcc[pos+1]===id,'Inconsistent AVC profile headers.');
                avcSignal(avcc.subarray(pos,pos+length));
                pos+=length;
            }
        }
        if (av1) {
            // The first picture alone cannot establish that the rest of a new
            // AV1 file is usable. Reopen the saved samples before offering B.
            encoder.close();
            decoder?.close();
            samples.length=0;
            const failure='Could not decode all saved AV1 pictures. Choose H.264 MP4 or use FFmpeg. Both decks are unchanged.';
            let seen=0;
            // The local AV1 decoder verifies the saved samples. On WebKit only
            // the video element needs a separate, disposable playback movie.
            const reviewBytes=[], reviewKeys=[];
            let reviewSize=0, reviewConfig, reviewDesc;
            if (software && onPlayback) {
                reviewConfig=(await encoderSettings(width,height,4000000,settings.framerate,false,wait,'auto','h264')).settings;
                reviewConfig.latencyMode='realtime';
                proxy=new VideoEncoder({error:stop,output(chunk,meta) {
                    try {
                        const d=meta?.decoderConfig?.description;
                        if (d) {
                            const bytes=new Uint8Array(d);
                            check(bytes.length>=7 && (!reviewDesc || (reviewDesc.length===bytes.length && bytes.every((x,j)=>reviewDesc[j]===x))),failure);
                            reviewDesc=bytes;
                        }
                        check(chunk.timestamp===verify.rows[reviewBytes.length]?.us && chunk.byteLength>0 && reviewSize+chunk.byteLength<=cap,failure);
                        const bytes=new Uint8Array(chunk.byteLength);
                        chunk.copyTo(bytes);
                        reviewBytes.push(bytes);
                        reviewSize+=bytes.length;
                        if (chunk.type==='key') reviewKeys.push(reviewBytes.length);
                    } catch(error) {stop(error);}
                }});
                proxy.ondequeue=wake;
                proxy.configure(reviewConfig);
            }
            const callbacks={
                error:()=>stop(Error(failure)),
                output(frame) {
                    try {
                        check(frame.timestamp===verify.rows[seen]?.us &&
                            frame.displayWidth===width && frame.displayHeight===height,failure);
                        proxy?.encode(frame,{keyFrame:verify.rows[seen].key});
                        seen++;
                        heartbeat();
                        if (seen===1 || seen%15===0 || seen===count)
                            onStage('checking','Verifying AV1 picture '+seen+' of '+count);
                    } catch (error) {stop(error);}
                    finally {frame.close();}
                }
            };
            decoder=software?await (await import('./software-read.js')).SoftwareDecoder.create(callbacks):new VideoDecoder(callbacks);
            decoder.configure(verify.config);
            for (let i=0;i<count;i++) {
                while (i-seen>=48 || decoder.decodeQueueSize>=24 || proxy?.encodeQueueSize>=12) await progress();
                const {offset,size,us,key}=verify.rows[i];
                const data=await wait(()=>output.slice(offset,offset+size).arrayBuffer());
                check(data.byteLength===size,failure);
                decoder.decode(new EncodedVideoChunk({timestamp:us,type:key?'key':'delta',data}));
            }
            await wait(()=>decoder.flush());
            check(seen===count,failure);
            if (proxy) {
                await wait(()=>proxy.flush());
                check(reviewDesc && reviewBytes.length===count && reviewKeys[0]===1,failure);
                const copy=mux({...reviewConfig,container:'mp4'},outputClock,reviewDesc,reviewBytes,reviewKeys,reviewSize,info.hasAudio?audio:null);
                check(copy,'Could not fit the AV1 playback copy.');
                const track=await wait(()=>readTrack(copy,job));
                check(track.rows.length===count && track.rows.every((r,i)=>r.us===verify.rows[i].us) &&
                    track.config.codedWidth===width && track.config.codedHeight===height,failure);
                onPlayback(output,copy,{bytes:copy.size,codec:track.config.codec,width,height,frames:count});
            }
        }
        let maxGop;
        if (gop!==undefined) {
            // Measure the sync samples actually written, including the last
            // group, because a codec can insert keys or ignore a request.
            let length=0;
            maxGop=0;
            for (const row of verify.rows) {
                length=row.key?1:length+1;
                maxGop=Math.max(maxGop,length);
            }
            check(maxGop<=gop,'The browser encoder exceeded the requested GOP of '+gop+' frames. Try a longer GOP or use FFmpeg.');
        }
        onProgress(count, count);
        job.throwIfAborted();
        // Save the actual browser settings and verified track, separately from
        // the x264 recipe that can be exported for the Mac or command line.
        const videoBps=verify.rows.reduce((bytes,r)=>bytes+r.size,0)*8/info.videoSeconds;
        onVerified?.({codec:verify.config.codec,container,profile:actualProfile,width,height,targetKbps:settings.bitrate/1000,
            ...(software && hevc?{softwareHEVC:true,firstVideoUs:verify.rows[0].us}:{}),
            ...(settings.bitrateMode?{requestedBitrateMode:settings.bitrateMode}:{}),
            videoKbps:Math.round(videoBps/1000),videoBps,fps:verify.rows.length/info.videoSeconds,
            ...(schedule?{requestedFps:fps,dropped:schedule.dropped,repeated:schedule.repeated}:{}),
            ...(av1?{av1Level:verify.config.description[1]}:{}),
            ...(transportOutput?{videoSeconds:info.videoSeconds}:{}),
            ...(clock.trim?{trim:clock.trim}:{}),
            ...(info.hasAudio?{audioHz:info.audioHz,channels:info.channels,audioPackets:info.audioPackets,
                audioStartMs:info.audioStartMs,audioEndMs:info.audioEndMs}:{}),
            frames:verify.rows.length,bytes:output.size,...(gop===undefined?{}:{maxGop})});
        // Packet navigation also needs the verified B track when no frame-rate
        // conversion was requested. It does not establish A/B correspondence.
        if (transportOutput && codec==='h264') onTransportTrack?.(output,verify);
        // The local TS path checks every copied access unit against this
        // exact sequence, including any deliberate cut made by the encoder.
        // Issue an in-memory receipt only for the exact movie just read back.
        // Each index was captured at a successful submission, never inferred from fps.
        // No receipt from equal nominal rates or counts. Require every accepted
        // source timestamp and index to agree with the complete output sample table.
        const exactFit=sourceFit && (rectangle || av1) && count===sourceCount && sourceUs.length===count &&
            encodedFrom.every((source,i)=>source===i && sourceUs[i]===order[source]?.us &&
                sourceUs[i]===verify.rows[i]?.us);
        if (recordOrder && (exactFit || (schedule && (schedule.repeated || schedule.dropped || rectangle))) &&
            (w*height===h*width || rectangle) && order.length===sourceCount &&
            encodedFrom.length===count && (exactFit || encodedFrom.every((source,i)=>source===outputOrder[i].source))) {
            const times=[order,verify.rows].map(rows=>Object.freeze(rows.map(row=>row.us)));
            if (times.every(rows=>rows[0]===0 && rows.every((t,i)=>Number.isSafeInteger(t) && (!i || t>rows[i-1]))))
                onSchedule(Object.freeze({file,output,rectangle,...(av1?{av1:true}:{}),times:Object.freeze(times),provenance:Object.freeze({
                    schema:'videobench.encode-order.v1',sources:Object.freeze(encodedFrom),
                    ...(av1 && exactFit && !rectangle?{sameClock:true}:{}),
                    repeated:exactFit?0:schedule.repeated,dropped:exactFit?0:schedule.dropped
                })}),transportOutput ? verify : undefined);
        }
        if (status==='copied') onTransportAudio?.(audio);
        onAudio?.({status,message:(rendered?'Camera colors rendered by this device. The copy may differ from the original. ':'')+
            (detail??audioNotes[status])});
        return output;
    } finally {
        clearTimeout(timer);
        signal?.removeEventListener('abort', aborted);
        worker?.terminate();
        if (proxy && proxy.state !== 'closed') proxy.close();
        if (decoder && decoder.state !== 'closed') decoder.close();
        if (encoder && encoder.state !== 'closed') encoder.close();
    }
}

// Catalyst quick recorder. Reuse the exact source sample clock and AAC edits.
// The caller supplies the bundled movie reader and checks the saved file again
// through that same reader before installing the take on B.
// Keep the original movie clock and AAC edits when the picture uses the
// embedded reader. An audio-only MP4 lets WebKit open sound independently.
export async function catalystSourcePreview(file,signal) {
    if (file.size>cap) return null;
    try {
        const track=await readTrack(file,signal);
        const {codedWidth:w,codedHeight:h}=track.config;
        if (track.turn || Math.min(w,h)<180 || Math.max(w,h)<320 || (w|h)&1 ||
            Math.max(w,h)>4*Math.min(w,h) || track.rows.length<3 || track.rows.length>3600) return null;
        const clock=await nativeClock(file,track,signal);
        if (!clock.mp4 || clock.trim || clock.display || clock.ticks>120*clock.hz || !eligibleForMain(track,clock)) return null;
        const audio=await audioTrack(file,signal,clock);
        signal.throwIfAborted();
        return {audio:audio && mux({},clock,null,null,null,0,audio)};
    } catch (error) {
        signal.throwIfAborted();
        if (error instanceof RangeError) return null;
        throw error;
    }
}

export async function catalystAV1(source,{bitrateKbps,keepAudio},signal,readMovie,progress) {
    const help='Use an upright square-pixel H.264 MP4, limited BT.709, 24 fps, 320×180 to 1280×720, up to 10 seconds.';
    signal.throwIfAborted();
    check([1500,4000,8000].includes(bitrateKbps) && source.size<=cap,help);
    const track=await readTrack(source,signal);
    const {codedWidth:width,codedHeight:height}=track.config;
    const clock=await nativeClock(source,track,signal);
    const count=clock.order.length;
    check(clock.mp4 && !clock.trim && !clock.display && eligibleForMain(track,clock) &&
        width>=320 && width<=1280 && height>=180 && height<=720 && width<=4*height &&
        count>=3 && count<=240 && clock.deltas.every(d=>d*24===clock.hz),help);
    const {moov}=await movieIndex(source,signal);
    const kinds=boxes(moov,'trak').map(t=>single(single(t,'mdia'),'hdlr').getUint32(8));
    check(kinds.every(k=>k===0x76696465 || k===0x736f756e) && kinds.length<=2,
        'Choose a video with at most one audio track and no other tracks.');
    const audio=keepAudio?await audioTrack(source,signal,clock):null;
    // At 24 fps the picture-size limit determines the minimum level for
    // these dimensions. Keep the existing level handling up to 640 × 360.
    const pixels=width*height;
    const minLevel=width<=640 && height<=360?0:pixels<=147456?0:pixels<=278784?1:pixels<=665856?4:5;
    const settings={codec:`av01.0.0${minLevel}M.08`,width,height,bitrate:bitrateKbps*1000,framerate:24};
    const {withAV1Packets}=await import('./software-encoder.js');
    const samples=[],keys=[];
    let sequence,size=0;
    await withAV1Packets(settings,signal,async encode=>{
        await readMovie(source,{movie:true,mime:'video/mp4',signal,onPicture:async frame=>{
            const i=samples.length;
            check(frame.width===width && frame.height===height && !frame.assumed && !frame.hlg &&
                frame.bytes?.length===pixels*3/2 && frame.us===clock.order[i]?.us,help);
            const packet=await encode(frame.bytes,frame.us,i%48===0);
            const parsed=av1Sample(packet,width,height,sequence);
            sequence=parsed.sequence;
            check(sequence.record[1]>=minLevel,'The software AV1 encoder signalled a level too low for these dimensions.');
            size+=parsed.sample.length;
            check(size<=cap,'AV1 output exceeds 64 MiB.');
            samples.push(parsed.sample);
            if (packet.type==='key') keys.push(i+1);
            progress(samples.length,count);
        }});
    });
    signal.throwIfAborted();
    check(samples.length===count,help);
    const file=mux({...settings,container:'mp4'},clock,sequence.record,samples,keys,size,audio);
    check(file,'AV1 and AAC exceed 64 MiB.');
    const saved=await readTrack(file,signal,'av01');
    const info=await renditionMetadata(file,signal,'mp4',audio);
    const desc=saved.config.description;
    check(desc.length===sequence.record.length && desc.every((v,i)=>v===sequence.record[i]) &&
        info.width===width && info.height===height && info.videoSeconds===clock.ticks/clock.hz &&
        saved.rows.length===count && saved.rows.every((r,i)=>r.us===clock.order[i].us) &&
        info.hasAudio===!!audio && (!audio || info.audioHz===audio.hz && info.channels===audio.channels),
        'Could not verify AV1 movie timing, headers or audio.');
    signal.throwIfAborted();
    return {file,receipt:{width,height,frames:count,bytes:file.size,codec:saved.config.codec,
        av1Times:saved.rows.map(r=>r.us),firstVideoUs:0,videoEndUs:Math.round(info.videoSeconds*1e6),
        videoKbps:size*8/info.videoSeconds/1000,hasAudio:info.hasAudio,audioChannels:info.channels,
        audioSampleRate:info.audioHz,audioPackets:info.audioPackets,audioEndUs:Math.round((info.audioEndMs??0)*1000)}};
}
