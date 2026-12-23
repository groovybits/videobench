// One-second fixture only. Single chunk per track, AVC in presentation order,
// constant 24 fps and 48 kHz AAC-LC. Deliberately not a general-purpose muxer.
window.fixtureMux = function(V,A,delay) {
    const cat=(...items)=>new Uint8Array(items.flatMap(x=>typeof x==='number'?[x]:Array.from(x)));
    const txt=s=>new TextEncoder().encode(s);
    const zero=n=>new Uint8Array(n);
    const u16=n=>cat(n>>>8,n);
    const u32=n=>cat(n>>>24,n>>>16,n>>>8,n);
    const words=(...nums)=>cat(...nums.map(u32));
    function box(type,...items) {
        const b=cat(txt(type),...items);
        return cat(u32(4+b.length),b);
    }
    const full=(type,flags,...items)=>box(type,u32(flags),...items);
    const desc=(tag,...items)=>{
        const b=cat(...items);
        if(b.length>127)throw Error('descriptor too large for fixture');
        return cat(tag,b.length,b);
    };
    const mediaEnd=48000+delay;
    const a=A.slice(0,Math.ceil(mediaEnd/1024));
    if(V.length!==24||a.length<2||a.length*1024<mediaEnd||!V.config?.length||!A.config?.length)throw Error('unusable chunks');
    const ftyp=box('ftyp',txt('isom'),u32(512),txt('isomiso2avc1mp41'));
    const video=cat(...V.map(r=>r.bytes)),audio=cat(...a.map(r=>r.bytes));
    const base=ftyp.length+8;
    const identity=words(65536,0,0,0,65536,0,0,0,0x40000000);
    const movie=full('mvhd',0,words(0,0,48000,48000,65536),u16(256),zero(10),identity,zero(24),u32(3));
    const sampleEntry=cat(zero(6),u16(1));
    const avc=box('avc1',sampleEntry,zero(16),u16(320),u16(180),words(72<<16,72<<16,0),
        u16(1),zero(32),u16(24),u16(0xffff),box('avcC',V.config));
    const es=desc(3,u16(2),0,desc(4,0x40,0x15,zero(3),words(128000,128000),desc(5,A.config)),desc(6,2));
    const aac=box('mp4a',sampleEntry,zero(8),u16(2),u16(16),zero(4),u32(48000*65536),full('esds',0,es));
    function track(sound) {
        const list=sound?a:V, id=sound?2:1;
        const tkhd=full('tkhd',7,words(0,0,id,0,48000),zero(12),u16(sound?256:0),zero(2),identity,
            words(sound?0:320<<16,sound?0:180<<16));
        const edit=sound?box('edts',full('elst',0,words(1,48000,delay,65536))):zero(0);
        const mdhd=full('mdhd',0,words(0,0,48000,sound?mediaEnd:48000),u16(0x55c4),zero(2));
        const handler=full('hdlr',0,zero(4),txt(sound?'soun':'vide'),zero(12),txt(sound?'Audio':'Video'),0);
        const head=sound?full('smhd',0,zero(4)):full('vmhd',1,zero(8));
        const dinf=box('dinf',full('dref',0,u32(1),full('url ',1)));
        const keys=V.flatMap((r,i)=>r.type==='key'?[i+1]:[]);
        const stbl=box('stbl',full('stsd',0,u32(1),sound?aac:avc),
            full('stts',0,sound?words(2,a.length-1,1024,1,mediaEnd-1024*(a.length-1)):words(1,24,2000)),
            sound?zero(0):full('stss',0,words(keys.length,...keys)),
            full('stsc',0,words(1,1,list.length,1)),
            full('stsz',0,words(0,list.length,...list.map(r=>r.bytes.length))),
            full('stco',0,words(1,base+(sound?video.length:0))));
        return box('trak',tkhd,edit,box('mdia',mdhd,handler,box('minf',head,dinf,stbl)));
    }
    return cat(ftyp,box('mdat',video,audio),box('moov',movie,track(false),track(true)));
};
