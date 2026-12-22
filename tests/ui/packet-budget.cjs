// SPDX-License-Identifier: LGPL-2.1-or-later
// Narrow preflight for the generated, flat MP4 fixtures, before indexing.
// This function is also serialized into the test worker. Keep it self-contained.
async function packetBudget(file) {
  const requireBox=(valid,why)=>{ if(!valid) throw new RangeError('index budget: '+why); };
  const maxSamples=65536, maxMetadata=1024*1024;
  requireBox(Number.isSafeInteger(file.size) && file.size>=8 && file.size<=256*1024*1024,'file');
  const read=async (offset,length)=>{
    const bytes=await file.slice(offset,offset+length).arrayBuffer();
    requireBox(bytes.byteLength===length,'short read');
    return new DataView(bytes);
  };
  function name(v,p) {
    requireBox(v?.byteLength>=p+4,'type');
    return String.fromCharCode(...new Uint8Array(v.buffer,v.byteOffset+p,4));
  }
  let count=0;
  function box(v,p,room) {
    requireBox(++count<=512 && room>=8,'box count or header');
    let size=v.getUint32(p), header=8;
    if(size===1) {
      requireBox(room>=16,'large header');
      size=Number(v.getBigUint64(p+8));
      header=16;
    }
    requireBox(size>=header && size<=room,'box size');
    return {size,header,type:name(v,p+4)};
  }
  let movie, payload, fileType=false;
  for(let p=0;p<file.size;) {
    const room=file.size-p;
    const {size,header,type}=box(await read(p,Math.min(room,16)),0,room);
    if(type==='moov') {
      requireBox(!movie && size<=maxMetadata,'movie');
      movie=await read(p+header,size-header);
    } else if(type==='mdat') {
      requireBox(!payload && size>header,'payload');
      payload={start:p+header,end:p+size};
    } else if(type==='ftyp') {
      requireBox(!fileType && !p && size<=4096,'file type');
      fileType=true;
    } else requireBox(type==='free' && size<=4096,'top level');
    p+=size;
  }
  requireBox(fileType && movie && payload,'layout');
  function children(view,allowed,start=0) {
    requireBox(view?.byteLength>=start,'missing container');
    const map=new Map();
    for(let p=start;p<view.byteLength;) {
      const {size,header,type}=box(view,p,view.byteLength-p);
      requireBox(allowed.includes(type) && (type==='trak' || !map.has(type)),'structure');
      const value=new DataView(view.buffer,view.byteOffset+p+header,size-header);
      if(type==='trak') map.set(type,[...(map.get(type)||[]),value]);
      else map.set(type,value);
      p+=size;
    }
    return map;
  }
  function table(view,width,limit=maxSamples) {
    requireBox(view?.byteLength>=8,'missing table');
    const n=view.getUint32(4);
    requireBox(n>0 && n<=limit && view.byteLength===8+width*n,'table size');
    return n;
  }
  const root=children(movie,['mvhd','trak','udta']);
  const tracks=root.get('trak');
  requireBox(root.has('mvhd') && tracks?.length>=1 && tracks.length<=2,'tracks');
  let videos=0;
  for(const track of tracks) {
    const parts=children(track,['tkhd','mdia','edts']);
    const tk=parts.get('tkhd');
    requireBox(tk?.byteLength===84 && tk.getUint8(0)===0,'track header');
    // A rotated or mirrored track must not silently be painted upright.
    const identity=[65536,0,0,0,65536,0,0,0,1073741824];
    requireBox(identity.every((v,i)=>tk.getInt32(40+4*i)===v),'orientation');
    const edits=children(parts.get('edts'),['elst']).get('elst');
    table(edits,12,1);
    requireBox(edits.getUint8(0)===0 && edits.getInt32(12)>=0 && edits.getUint32(16)===65536,'edit');
    const media=children(parts.get('mdia'),['mdhd','hdlr','minf']);
    const type=name(media.get('hdlr'),8);
    requireBox(type==='vide'||type==='soun','handler');
    if(type==='vide') videos++;
    const info=children(media.get('minf'),['vmhd','smhd','dinf','stbl']);
    const st=children(info.get('stbl'),['stsd','stts','stss','ctts','stsc','stsz','stco','co64','sgpd','sbgp']);
    const sd=st.get('stsd');
    requireBox(sd?.byteLength>=16 && sd.byteLength<=65536 && sd.getUint32(4)===1,'descriptions');
    const desc=children(sd,[type==='vide'?'avc1':'mp4a'],8);
    if(type==='vide') {
      const avc=desc.get('avc1');
      const w=avc.getUint16(24),h=avc.getUint16(26);
      requireBox(w>0 && h>0 && w<=3840 && h<=3840 && w*h<=3840*2160,'dimensions');
      const cfg=children(avc,['avcC','pasp','btrt','colr'],78);
      requireBox(cfg.get('avcC')?.byteLength>=7,'decoder settings');
    }
    const sizes=st.get('stsz'),fixed=sizes.getUint32(4),n=sizes.getUint32(8);
    requireBox(n>0 && n<=maxSamples && sizes.byteLength===12+(fixed?0:n*4),'samples');
    for(const k of ['stts','ctts']) {
      if(k==='ctts' && !st.has(k)) continue;
      const t=st.get(k),entries=table(t,8,n);
      let total=0;
      for(let i=0;i<entries;i++) {
        const run=t.getUint32(8+8*i);
        requireBox(run && run<=n-total && (k!=='stts'||t.getUint32(12+8*i)>0),'timing run');
        total+=run;
      }
      requireBox(total===n,'timing total');
    }
    if(st.has('stss')) table(st.get('stss'),4,n);
    const offsets=st.get('stco')||st.get('co64'),wide=st.has('co64');
    requireBox(!wide || !st.has('stco'),'chunk table');
    const chunks=table(offsets,wide?8:4,n),sc=st.get('stsc'),groups=table(sc,12,chunks);
    let sample=0,limit=payload.start;
    for(let i=0;i<groups;i++) {
      const first=sc.getUint32(8+i*12),per=sc.getUint32(12+i*12);
      const end=i+1<groups?sc.getUint32(20+i*12):chunks+1;
      requireBox(first>0 && (i||first===1) && first<end && end<=chunks+1 &&
        sc.getUint32(16+i*12)===1 && per>0 && per<=n-sample,'chunk run');
      for(let j=first-1;j<end-1;j++) {
        let pos=wide?Number(offsets.getBigUint64(8+j*8)):offsets.getUint32(8+j*4);
        requireBox(pos>=limit && pos<payload.end && per<=n-sample,'chunk offset');
        for(let k=0;k<per;k++,sample++) {
          const size=fixed||sizes.getUint32(12+4*sample);
          requireBox(size>0 && size<=maxMetadata && size<=payload.end-pos,'packet size');
          pos+=size;
        }
        limit=pos;
      }
    }
    requireBox(sample===n,'sample coverage');
    if(st.has('sgpd')||st.has('sbgp')) {
      const g=st.get('sgpd'),m=st.get('sbgp');
      requireBox(type==='soun' && g?.byteLength===18 && g.getUint8(0)===1 && name(g,4)==='roll' &&
        g.getUint32(8)===2 && g.getUint32(12)===1 && m?.byteLength===20 && m.getUint8(0)===0 &&
        name(m,4)==='roll' && m.getUint32(8)===1 && m.getUint32(12)===n,'sample groups');
    }
  }
  return videos===1;
}
module.exports=packetBudget;
