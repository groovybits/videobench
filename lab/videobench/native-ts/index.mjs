import {extendedMediaSize} from './rate/file-ts/guard.mjs';
export {index,boxes,all,one,u16,u32,name,check};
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
