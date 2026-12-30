// Dedicated local worker. Only the parent owns or removes the ZIP stage.
// Read the same immutable TS File for the scan, copy and verification passes.
import {writerProfile} from './profile.mjs';
import {indexRecording,playlist,MAX_BLOCK} from './long-hls.mjs';
import {planZip,storeZip} from './archive.mjs';

const check=(ok,reason)=>{if(!ok)throw Error(reason)};
async function pack({id,handle,file,source,size,channels,audioRate,frames,pictureTicks,gop,sourceFrames,sourceTicks,audio,packets,keys}){
    check(file instanceof File && file.name==='studio-stage-'+source+'.ts' && file.size===size &&
        handle.name==='studio-hls-'+id+'.zip','Wrong output identity');
    const reader=new FileReaderSync();
    let total=0,previous=-1;
    const read=(at,view)=>{
        check(view.length<=MAX_BLOCK && at>=0 && at+view.length<=size,'Bad source range');
        const bytes=reader.readAsArrayBuffer(file.slice(at,at+view.length));
        check(bytes.byteLength===view.length,'Incomplete TS read');
        total+=bytes.byteLength;
        view.set(new Uint8Array(bytes));
        return view.length;
    };
    function report(step,n){
        const pc=Math.min(100,Math.floor(100*n/size));
        const code=step+Math.floor(pc/5);
        if(code!==previous){
            previous=code;
            postMessage({id,kind:'progress',step,pc});
        }
    }
    const index=await indexRecording({size,channels,audioRate,frames,pictureTicks,gop,sourceFrames,sourceTicks},{writerProfile,read,
        poll:(step,n)=>report('scan',n)});
    // Only the final segment may stop short of the keyframe interval.
    // Use measured presentation time, preserving the exact last picture.
    check(keys===Math.ceil(frames/gop) && index.parts.length===keys && index.audio===audio &&
        index.packets===packets && index.parts.every((p,i)=>
            p.frames===Math.min(gop,frames-i*gop) && p.ticks===p.frames*pictureTicks),
        'Unexpected segment coverage');
    const body=playlist(index);
    const layout=planZip(index,body);
    const stats=await storeZip(handle,layout,{
        read(entry,at,view){
            if(entry.source!==undefined)return read(entry.source+at,view);
            check(entry.name==='index.m3u8' && at+view.length<=body.length,'Unexpected ZIP entry');
            view.set(body.subarray(at,at+view.length));
            return view.length;
        },
        progress:(count,n,step='write')=>report(step,n)
    });
    check(total===3*size && stats.payload===size+body.length && stats.verified===layout.size,
        'Incomplete archive check');
    return {...stats,total,source,playlistBytes:body.length};
}
self.onmessage=async({data})=>{
    self.onmessage=null;
    try{postMessage({id:data.id,kind:'done',stats:await pack(data)})}
    catch(error){postMessage({id:data.id,kind:'failed',quota:error?.name==='QuotaExceededError',reason:error?.message})}
};
