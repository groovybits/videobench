// SPDX-License-Identifier: LGPL-2.1-or-later
// Private quick-encode output only. Caller supplies the verified encoder receipts.
import {readTrack} from './avc-clock.js';
import {inspectMovieAudio,nativeAppleAAC} from '../quick-encode.js';
import {packFmp4Hls} from '../hls-zip.js';

function check(ok) {
    if (!ok) throw Error('Unsupported private HEVC HLS input.');
}
const ascii=s=>new TextEncoder().encode(s);
const view=b=>new DataView(b.buffer,b.byteOffset,b.length);
const get=(b,i)=>view(b).getUint32(i);
const same=(a,b)=>a.length===b.length && a.every((x,i)=>x===b[i]);
function words(...values) {
    const b=new Uint8Array(values.length*4), v=view(b);
    values.forEach((x,i)=>v.setUint32(i*4,x));
    return b;
}
function join(...parts) {
    const b=new Uint8Array(parts.reduce((n,p)=>n+p.length,0));
    let i=0;
    for(const p of parts) { b.set(p,i); i+=p.length; }
    return b;
}
function box(type,...parts) {
    return join(words(8+parts.reduce((n,p)=>n+p.length,0)),ascii(type),...parts);
}
// Exact ordered children, including headers. Reject extra tracks and timing tables.
function split(b,layout,start=8) {
    const result=layout.split(' ').map(type=>{
        const n=get(b,start);
        check(n>=8 && start+n<=b.length && get(b,start+4)===get(ascii(type),0));
        start+=n;
        return b.subarray(start-n,start);
    });
    check(start===b.length);
    return result;
}
// Native files interleave chunks and carry Apple edits and AAC roll metadata.
function atoms(b,required,optional=[],start=8) {
    const found=Object.create(null);
    while(start<b.length) {
        check(start+8<=b.length);
        const type=String.fromCharCode(...b.subarray(start+4,start+8));
        const short=get(b,start);
        const wide=short===1 && type==='mdat';
        if(wide) check(start+16<=b.length && get(b,start+8)===0);
        const length=wide?get(b,start+12):short;
        check(length>=(wide?16:8) && length<=b.length-start && !found[type] &&
            (required.includes(type) || optional.includes(type)));
        found[type]=b.subarray(start,start+length);
        start+=length;
    }
    check(required.every(type=>found[type]));
    return found;
}
function zeroDuration(b,pos) {
    check(b[8]===0);
    const copy=b.slice();
    view(copy).setUint32(pos,0);
    return copy;
}

const selfContained=box('dinf',box('dref',words(0,1),box('url ',words(1))));
function emptyTable(sd,roll) {
    return box('stbl',sd,roll??new Uint8Array(),box('stts',words(0,0)),box('stsc',words(0,0)),
        box('stsz',words(0,0,0)),box('stco',words(0,0)));
}
function index(trak,id,offset,parsed,audio,movieHz,span) {
    const sound=id===2, edited=sound && !!audio.edit;
    const headers=split(trak,edited?'tkhd edts mdia':'tkhd mdia');
    const tkhd=headers[0], edits=edited?headers[1]:new Uint8Array();
    check(get(tkhd,20)===id && get(tkhd,28)===span);
    const [mdhd,handler,minf]=split(headers.at(-1),'mdhd hdlr minf');
    const hz=get(mdhd,20), ticks=get(mdhd,24);
    check(hz && ticks && ticks<=hz*120 && get(handler,16)===get(ascii(sound?'soun':'vide'),0));
    const [header,dinf,table]=split(minf,sound?'smhd dinf stbl':'vmhd dinf stbl');
    check(same(dinf,selfContained));
    const fields=split(table,sound?'stsd stts stsc stsz stco':'stsd stts stss stsc stsz stco');
    const [sd,ts]=fields, [sc,sz,co]=fields.slice(-3);
    const n=get(sz,16), runs=get(ts,12);
    check(n && n<=65536 && !get(sz,12) && sz.length===20+4*n &&
        get(sd,12)===1 && get(sd,16)===sd.length-16 && !get(ts,8) && ts.length===16+8*runs &&
        same(sc,box('stsc',words(0,1,1,n,1))) && same(co,box('stco',words(0,1,offset))));
    const start=edited?audio.edit.start:0;
    if(sound) {
        check(audio.hz===hz && !audio.edit?.delay && audio.sizes.length===n &&
            Number.isInteger(start) && start>=0 && start<ticks &&
            (!edited || same(edits,box('edts',box('elst',words(0,1,span,start,65536))))));
    } else check(parsed.rows.length===n);
    check(Math.round((ticks-start)*movieHz/hz)===span);
    const rows=[];
    let pts=0;
    for(let i=0;i<runs;i++) {
        const count=get(ts,16+i*8), duration=get(ts,20+i*8);
        check(count && rows.length+count<=n && duration);
        for(let j=0;j<count;j++) {
            const k=rows.length, size=get(sz,20+k*4), r=parsed.rows[k];
            check(size && (sound ? size===audio.sizes[k] && duration<=1024 && (duration===1024 || k===n-1)
                : r.pts===pts && r.offset===offset && r.size===size));
            rows.push({pts,duration,size,offset,key:sound || !!r.key});
            pts+=duration;
            offset+=size;
        }
    }
    check(rows.length===n && pts===ticks);
    const init=box('trak',zeroDuration(tkhd,28),edits,box('mdia',zeroDuration(mdhd,24),handler,
        box('minf',header,dinf,emptyTable(sd))));
    return {id,hz,ticks,start,rows,init,end:offset};
}

function nativeIndex(trak,id,indexed,audio,movieHz,movieSpan,media) {
    const sound=id===2;
    const {tkhd,edts,mdia}=atoms(trak,['tkhd','mdia'],['edts']);
    const {mdhd,hdlr,minf}=atoms(mdia,['mdhd','hdlr','minf']);
    const kind=sound?'smhd':'vmhd';
    const {dinf,stbl,[kind]:header}=atoms(minf,[kind,'dinf','stbl']);
    const {stsd,stts,sgpd,sbgp,sdtp,stsz}=atoms(stbl,['stsd','stts','stsc','stsz','stco'],
        sound?['sgpd','sbgp']:['stss','sgpd','sbgp','sdtp']);
    const hz=get(mdhd,20), ticks=get(mdhd,24), span=get(tkhd,28);
    const start=sound?audio.edit.start:0;
    const n=get(stsz,16);
    check(same(dinf,selfContained) && get(tkhd,20)===id && span>0 && span<=movieSpan &&
        get(hdlr,16)===get(ascii(sound?'soun':'vide'),0) && hz>0 && ticks>0 && n>0 &&
        get(stsd,12)===1 && get(stsd,16)===stsd.length-16 && view(stsd).getUint16(30)===1);
    const edit=box('edts',box('elst',words(0,1,span,start,65536)));
    check((!sound && !edts) || (edts && same(edts,edit)));
    let rows;
    if (sound) {
        check(hz===audio.hz && ticks===audio.duration && span===audio.edit.span && n===audio.sizes.length);
        rows=[];
        let pts=0, packet=0;
        for (const {start,end} of audio.parts) {
            let offset=start;
            while (offset<end) {
                const size=audio.sizes[packet++];
                check(size && offset+size<=end);
                const duration=Math.min(1024,ticks-pts);
                check(duration>0);
                rows.push({offset,size,pts,duration,key:true});
                offset+=size;
                pts+=duration;
            }
        }
        check(pts===ticks && packet===n);
        if (sgpd || sbgp) check(sgpd && sbgp &&
            same(sgpd,box('sgpd',words(0x01000000),ascii('roll'),words(2,1),Uint8Array.of(255,255))) &&
            same(sbgp,box('sbgp',words(0),ascii('roll'),words(1,n,1))));
    } else {
        check(span===movieSpan && indexed.rows.length===n && Math.abs(ticks/hz*movieHz-span)<=1);
        const {chrm}=atoms(stsd.subarray(16),['hvcC'],['colr','pasp','clap','fiel','btrt','chrm'],86);
        check(!chrm || same(chrm,box('chrm',Uint8Array.of(0,0))));
        rows=indexed.rows.map((row,i)=>({...row,duration:(indexed.rows[i+1]?.pts??ticks)-row.pts}));
        const syncType=nativeVideoGroups(rows,sgpd,sbgp,sdtp);
        // The native writer disables frame reordering. Match each indexed PTS
        // to the decode table and confirm each advertised random access sample.
        let pts=0, sample=0;
        for(let i=16;i<stts.length;i+=8) {
            const count=get(stts,i), duration=get(stts,i+4);
            for(let j=0;j<count;j++) {
                const row=rows[sample++];
                check(row && row.pts===pts && row.duration===duration);
                if (row.key) {
                    const type=idrSample(media.subarray(row.offset,row.offset+row.size));
                    check(type && (!syncType || type===syncType));
                }
                pts+=duration;
            }
        }
        check(rows[0].key && pts===ticks && sample===n);
    }
    const init=box('trak',zeroDuration(tkhd,28),edts??new Uint8Array(),
        box('mdia',zeroDuration(mdhd,24),hdlr,box('minf',header,dinf,emptyTable(stsd,sound?sgpd:null))));
    return {id,hz,ticks,start,rows,init,roll:sound && !!sgpd};
}

function nativeVideoGroups(rows,sgpd,sbgp,sdtp) {
    // Fragment sample flags replace the flat dependency table and sync group.
    if (sdtp) check(sdtp.length===12+rows.length && !get(sdtp,8) &&
        rows.every(({key},i)=>key?sdtp[12+i]===0x20:[0x10,0x18].includes(sdtp[12+i])));
    if (!sgpd && !sbgp) return 0;
    check(sgpd && sbgp && sgpd.length===25);
    const type=sgpd[24];
    check((type===19 || type===20) &&
        same(sgpd,box('sgpd',words(0x01000000),ascii('sync'),words(1,1),Uint8Array.of(type))) &&
        sbgp.length>=28 && !get(sbgp,8) && get(sbgp,12)===get(ascii('sync'),0) &&
        sbgp.length===20+8*get(sbgp,16));
    let sample=0;
    for (let i=20;i<sbgp.length;i+=8) {
        const count=get(sbgp,i), group=get(sbgp,i+4);
        check(count>0 && count<=rows.length-sample && group<=1);
        const end=sample+count;
        for (;sample<end;sample++) check(Boolean(rows[sample].key)===Boolean(group));
    }
    check(sample===rows.length);
    return type;
}

function idrSample(sample) {
    for(let i=0;i+6<=sample.length;) {
        const length=get(sample,i), type=(sample[i+4]>>1)&63;
        if (length<2 || length>sample.length-i-4) return false;
        if (type<32) return (type===19 || type===20) && length>2 && (sample[i+6]&128) ? type : false;
        i+=4+length;
    }
    return false;
}

function fragment(bytes,sequence,groups) {
    let offset=24+8; // moof + mfhd + mdat header
    for(const {rows,roll} of groups) offset+=8+16+20+20+12*rows.length+(roll?28:0);
    const trafs=groups.map(({id,rows,roll})=>{
        const entries=new Uint8Array(rows.length*12);
        rows.forEach(({duration,size,key},i)=>{
            entries.set(words(duration,size,key?0x02000000:0x01010000),12*i);
        });
        const group=roll?box('sbgp',words(0),ascii('roll'),words(1,rows.length,1)):new Uint8Array();
        const traf=box('traf',box('tfhd',words(0x020000,id)),box('tfdt',words(0x01000000,0,rows[0].pts)),group,
            box('trun',words(0x701,rows.length,offset),entries));
        offset+=rows.reduce((sum,row)=>sum+row.size,0);
        return traf;
    });
    const moof=box('moof',box('mfhd',words(0,sequence)),...trafs);
    const segment=new Uint8Array(offset);
    segment.set(moof);
    segment.set(words(offset-moof.length),moof.length);
    segment.set(ascii('mdat'),moof.length+4);
    let cursor=moof.length+8;
    for (const {rows} of groups) for (const {offset,size} of rows) {
        segment.set(bytes.subarray(offset,offset+size),cursor);
        cursor+=size;
    }
    return segment;
}

export async function prepareNativeHevcHls({enabled,movie,receipt,signal}) {
    signal.throwIfAborted();
    check(enabled===true && movie instanceof File && movie.type==='video/mp4' && movie.size<=64*1048576 &&
        receipt?.firstVideoUs===0 && receipt.audioSampleRate===48000 &&
        Number.isSafeInteger(receipt.samples) && receipt.samples>0 &&
        Math.abs(receipt.audioEndUs-receipt.samples*1e6/48000)<=1 &&
        receipt.audioEndUs<=receipt.videoEndUs && receipt.videoEndUs-receipt.audioEndUs<=250000);
    const audio=await nativeAppleAAC(movie,signal,receipt);
    check(audio?.edit?.start===2112 && !audio.edit.delay &&
        Math.abs(audio.edit.span-receipt.samples*audio.movieHz/48000)<=1);
    const indexed=await readTrack(movie,signal,true);
    check(!indexed.turn && indexed.rows.length===receipt.frames);
    const bytes=new Uint8Array(await movie.arrayBuffer());
    signal.throwIfAborted();
    const {ftyp,mdat,moov,free,wide}=atoms(bytes,['ftyp','mdat','moov'],['free','wide'],0);
    check(ftyp.byteOffset===0 && mdat.byteOffset<moov.byteOffset && (!free || free.length===8) &&
        (!wide || wide.length===8) && same(ftyp,box('ftyp',ascii('mp42'),words(1),ascii('isommp41mp42'))));
    const [mvhd,v,a]=split(moov,'mvhd trak trak');
    const hz=get(mvhd,20), span=get(mvhd,24);
    check(hz===audio.movieHz && span===audio.videoSpan && span<=120*hz);
    const tracks=[nativeIndex(v,1,indexed,null,hz,span,bytes),nativeIndex(a,2,null,audio,hz,span,bytes)];
    return packageHls(movie,bytes,mvhd,tracks,signal,true);
}

export async function preparePrivateHevcHls({enabled,movie,track,audio,signal}) {
    signal.throwIfAborted();
    check(enabled===true && movie instanceof File && movie.type==='video/mp4' &&
        movie.size===track.bytes && movie.size<=64*1048576 && track.container==='mp4' &&
        track.copiedAudio===Boolean(audio));
    const parsed=await readTrack(movie,signal,true);
    check(!parsed.turn && parsed.config.codec===track.codec && parsed.rows.length===track.frames);
    const bytes=new Uint8Array(await movie.arrayBuffer());
    const [brand,mdat,moov]=split(bytes,'ftyp mdat moov',0);
    check(same(brand,box('ftyp',ascii('isom'),words(512),ascii('isomiso6hvc1mp41'))));
    const [mvhd,v,a]=split(moov,audio?'mvhd trak trak':'mvhd trak');
    const hz=get(mvhd,20), span=get(mvhd,24);
    check(hz && span && span<=120*hz);
    const video=index(v,1,brand.length+8,parsed,null,hz,span);
    const tracks=[video];
    if(audio) {
        const info=await inspectMovieAudio(movie,signal);
        check(info.hz===audio.hz && info.channels===audio.channels);
        tracks.push(index(a,2,video.end,parsed,audio,hz,span));
        check(same(bytes.subarray(video.end,moov.byteOffset),audio.bytes));
    }
    check(tracks.at(-1).end===moov.byteOffset);
    return packageHls(movie,bytes,mvhd,tracks,signal);
}

function packageHls(movie,bytes,mvhd,tracks,signal,keepAudioTail=false) {
    const [video,sound]=tracks;
    const init=join(box('ftyp',ascii('iso6'),words(1),ascii('iso6mp41hvc1')),
        box('moov',zeroDuration(mvhd,24),...tracks.map(t=>t.init),
            box('mvex',...tracks.map(t=>box('trex',words(0,t.id,1,0,0,0))))));
    const segments=[], durations=[], lines=[];
    const rows=video.rows;
    let cursor=0;
    for(let i=0;i<rows.length;) {
        signal.throwIfAborted();
        let j=i+1;
        while(j<rows.length && (!rows[j].key || rows[j].pts-rows[i].pts<2*video.hz)) j++;
        const end=rows[j]?.pts??video.ticks;
        const groups=[{id:1,rows:rows.slice(i,j)}];
        if(sound) {
            const from=cursor;
            while(cursor<sound.rows.length &&
                (sound.rows[cursor].pts-sound.start)*video.hz<end*sound.hz) cursor++;
            // Preserve verified AAC padding packets in the last native fragment.
            // The edit still declares the audible end.
            if (keepAudioTail && j===rows.length) cursor=sound.rows.length;
            if(cursor>from) groups.push({id:2,rows:sound.rows.slice(from,cursor),roll:sound.roll});
        }
        const duration=(end-rows[i].pts)/video.hz;
        durations.push(duration);
        lines.push('#EXTINF:'+duration.toFixed(6)+',','part-'+String(segments.length).padStart(5,'0')+'.m4s');
        segments.push(fragment(bytes,segments.length+1,groups));
        i=j;
    }
    check(!sound || cursor===sound.rows.length);
    const playlist=['#EXTM3U','#EXT-X-VERSION:7','#EXT-X-TARGETDURATION:'+Math.ceil(Math.max(...durations)),
        '#EXT-X-PLAYLIST-TYPE:VOD','#EXT-X-MAP:URI="init.mp4"',...lines,'#EXT-X-ENDLIST',''].join('\n');
    signal.throwIfAborted();
    const zip=packFmp4Hls(playlist,init,segments);
    return Object.freeze({reviewB:movie,playlist,init,segments,saveHLS(currentB,saveCopy) {
        check(currentB===movie);
        return saveCopy(new File([zip],movie.name.replace(/\.mp4$/i,'')+'.zip',{type:zip.type}));
    }});
}
