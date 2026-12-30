// Private STORE experiment. ZIP64 offsets only. Patch each CRC
// in place. One source and one destination handle, no aggregate Blob.
import {MAX_STANDALONE_BYTES,MAX_BLOCK,MAX_PARTS,maxPlaylistBytes} from './long-hls.mjs';
const insist=(ok,msg)=>{if(!ok)throw Error(msg)};
const text=new TextEncoder();
const escape32=0xffffffff;
const offsetBytes=offset=>offset>=escape32?12:0;
const endBytes=start=>start>=escape32?98:22;
const turns=()=>new Promise(resolve=>setTimeout(resolve,0));
const table=Uint32Array.from({length:256},(_,n)=>{
    for(let i=0;i<8;i++)n=n&1?0xedb88320^(n>>>1):n>>>1;
    return n;
});
function update(crc,bytes){
    for(let i=0;i<bytes.length;i++)crc=table[(crc^bytes[i])&255]^(crc>>>8);
    return crc;
}
const fields=(bytes,layout)=>{
    const view=new DataView(bytes.buffer,bytes.byteOffset,bytes.byteLength);
    let i=0;
    for(const [width,n] of layout){
        insist(Number.isSafeInteger(n)&&n>=0&&n<2**(width*8),'ZIP field overflow');
        if(width===8)view.setBigUint64(i,BigInt(n),true);
        else if(width===4)view.setUint32(i,n,true);
        else if(width===2)view.setUint16(i,n,true);
        else throw Error('Unsupported ZIP field width');
        i+=width;
    }
    return i;
};
function header(e,central){
    const name=text.encode(e.name);
    const late=e.offset>=escape32;
    const version=late?45:20;
    const extra=central?offsetBytes(e.offset):0;
    const data=new Uint8Array((central?46:30)+name.length+extra);
    const prefix=central?[[4,0x02014b50],[2,version]]:[[4,0x04034b50]];
    const tail=central?[[2,0],[2,0],[2,0],[4,0],[4,late?escape32:e.offset]]:[];
    // The relative offset exists only in the central directory. Sizes stay classic.
    const pos=fields(data,[...prefix,[2,version],[2,0],[2,0],[2,0],[2,33],[4,e.crc],
              [4,e.length],[4,e.length],[2,name.length],[2,extra],...tail]);
    insist(pos+name.length+extra===data.length,'ZIP header length');
    data.set(name,pos);
    if(extra)fields(data.subarray(pos+name.length),[[2,1],[2,8],[8,e.offset]]);
    return data;
}
function endRecord(layout){
    const {entries,start,central}=layout,n=entries.length;
    const out=new Uint8Array(endBytes(start));
    let cursor=0;
    if(start>=escape32){
        cursor=fields(out,[[4,0x06064b50],[8,44],[2,45],[2,45],[4,0],[4,0],
            [8,n],[8,n],[8,central],[8,start],
            [4,0x07064b50],[4,0],[8,start+central],[4,1]]);
    }
    cursor+=fields(out.subarray(cursor),[[4,0x06054b50],[2,0],[2,0],[2,n],[2,n],
        [4,central],[4,Math.min(start,escape32)],[2,0]]);
    insist(cursor===out.length,'ZIP end length');
    return out;
}
export function planZip(index,body){
    insist(body instanceof Uint8Array && body.length>0 && body.length<=maxPlaylistBytes(index.parts.length),'Playlist length');
    insist(index.parts.length>0 && index.parts.length<=MAX_PARTS,'Unsupported segment count');
    const entries=[{name:'index.m3u8',length:body.length,offset:0,crc:0}];
    let total=0;
    for(const [i,p] of index.parts.entries()){
        insist(p.name==='part-'+('00000'+i).slice(-5)+'.ts' && p.start===total &&
          Number.isSafeInteger(p.end) && p.end>total && !(p.end%188),'Inconsistent segment receipt');
        entries.push({name:p.name,length:p.end-p.start,source:p.start,crc:0});
        total=p.end;
    }
    insist(total===index.size && total<=MAX_STANDALONE_BYTES,'Unsealed TS total');
    let start=0,central=0;
    for(const entry of entries){
        insist(entry.length<escape32,'ZIP64 entry sizes not supported');
        entry.offset=start;
        start+=30+entry.name.length+entry.length;
        central+=46+entry.name.length+offsetBytes(entry.offset);
    }
    const size=start+central+endBytes(start);
    insist(Number.isSafeInteger(size) && central<escape32 && entries.length<65535,'ZIP capacity exceeded');
    return {size,entries,start,central};
}
export async function storeZip(zip,layout,{read,progress}){
    const {entries,size,start}=layout;
    const buf=new Uint8Array(MAX_BLOCK);
    const stats={entries:0,size,payload:0,maxRead:0,maxWrite:0,verified:0};
    let blocks=0;
    const dst=await zip.createSyncAccessHandle();
    function write(data,at){
        insist(at>=0 && at+data.length<=size && data.length<=MAX_BLOCK,'Invalid ZIP write range');
        const n=dst.write(data,{at});
        insist(n===data.length,'Short archive write');
        stats.maxWrite=Math.max(stats.maxWrite,n);
    }
    try{
        insist(!dst.getSize(),'Unexpected archive contents');
        for(const e of entries){
            const local=header(e,false);
            write(local,e.offset);
            let crc=0xffffffff;
            for(let off=0;off<e.length;off+=MAX_BLOCK){
                if(++blocks%128===0)await turns();
                const view=buf.subarray(0,Math.min(MAX_BLOCK,e.length-off));
                insist(read(e,off,view)===view.length,'Short transport read');
                stats.maxRead=Math.max(stats.maxRead,view.length);
                crc=update(crc,view);
                write(view,e.offset+local.length+off);
                stats.payload+=view.length;
            }
            e.crc=(~crc)>>>0;
            write(header(e,false).subarray(14,18),e.offset+14);
            progress(++stats.entries,stats.payload);
        }
        let at=start;
        for(const e of entries){
            const central=header(e,true);
            write(central,at);at+=central.length;
        }
        const end=endRecord(layout);
        insist(at+end.length===size,'Wrong archive length');
        write(end,at);
        dst.flush();
        insist(dst.getSize()===size,'Stored size differs');
    }finally{dst.close()}
    // Reopen the closed archive and verify every header, payload CRC,
    // central record and end marker before exposing a download.
    const source=await zip.createSyncAccessHandle();
    try{
        const original=new Uint8Array(MAX_BLOCK);
        let pos=0;
        const take=n=>{
            const view=buf.subarray(0,n);
            insist(source.read(view,{at:pos})===n,'Short ZIP reread');
            pos+=n;
            return view;
        };
        const expect=bytes=>insist(take(bytes.length).every((x,i)=>bytes[i]===x),'Bad stored ZIP structure');
        for(const e of entries){
            insist(e.offset===pos,'Incorrect offset');
            expect(header(e,false));
            let crc=0xffffffff;
            for(let left=e.length;left>0;left-=MAX_BLOCK){
                if(++blocks%128===0)await turns();
                const bytes=take(Math.min(left,MAX_BLOCK));
                const wanted=original.subarray(0,bytes.length);
                insist(read(e,e.length-left,wanted)===bytes.length,'Short verification read');
                for(let i=0;i<bytes.length;i++)if(bytes[i]!==wanted[i])throw Error('Archived bytes changed');
                crc=update(crc,bytes);
            }
            insist(((~crc)>>>0)===e.crc,'Stored ZIP CRC mismatch');
            progress(stats.entries,pos,'verify');
        }
        for(const e of entries)expect(header(e,true));
        expect(endRecord(layout));
        insist(pos===size && source.getSize()===size,'Incorrect ZIP bounds');
        stats.verified=pos;
    }finally{source.close()}
    await turns();
    const file=await zip.getFile();
    insist(file.size===size,'Archive size changed');
    return stats;
}
