// Existing bounded moov index. Nothing here authorizes a job.
import {index,boxes,all,one,u16,u32,name,check} from './index.mjs';
import {sps as hd} from './hd/file-ts/guard.mjs';
import {sps as full} from './vui.mjs';
function hint({file,localMOV}){
    check(file instanceof File && file.size>0 && file.size<=256*1024*1024,'Choose a complete local MP4 or MOV up to 256 MiB.');
    const {rows,quickTime}=index(file);
    check(quickTime===localMOV,'The file type and selected decoder do not agree. Choose the original MP4 or MOV.');
    const tracks=all(rows,'trak').map(({data})=>boxes(data));
    const media=tracks.map(t=>boxes(one(t,'mdia')));
    const kinds=media.map(m=>name(one(m,'hdlr'),8));
    check(kinds.length===2 && kinds.includes('vide') && kinds.includes('soun'),'Choose exactly one picture track and one audio track.');
    const i=kinds.indexOf('vide'), tk=one(tracks[i],'tkhd');
    check((tk[0]===0 && tk.length===84)||(tk[0]===1 && tk.length===96),'Unsupported track header.');
    const shift=tk[0]===1?12:0;
    check([65536,0,0,0,65536,0,0,0,1073741824].every((v,i)=>u32(tk,40+shift+4*i)===v),'Only upright unscaled tracks qualify.');
    const w=u32(tk,76+shift)/65536,h=u32(tk,80+shift)/65536;
    const route=w===1280&&h===720?'hd':w===1920&&h===1080?'rate':null;
    check(route,'Choose an upright 720p or 1080p source.');
    check(!quickTime || route==='rate','Local MOV conversion currently requires 1080p.');
    const table=boxes(one(boxes(one(media[i],'minf')),'stbl')), desc=one(table,'stsd');
    check(u32(desc,0)===0 && u32(desc,4)===1,'Unsupported sample table.');
    const samples=boxes(desc,8),entry=one(samples,'avc1');
    check(samples.length===1 && u16(entry,24)===w && u16(entry,26)===h,'Track and AVC sample dimensions disagree.');
    const tags=boxes(entry,78),pixel=all(tags,'pasp');
    check(pixel.length<=1 && (route!=='hd'||pixel.length===1),'Missing or ambiguous pixel shape.');
    if(pixel.length){
        const p=pixel[0].data;
        check(p.length===8 && u32(p,0)>0 && u32(p,0)===u32(p,4),'Only square pixel declarations qualify.');
    }
    const config=one(tags,'avcC'),len=u16(config,6);
    check(config[0]===1&&(config[5]&31)===1&&len>4&&len<=4096&&8+len<config.length,'Unsupported AVC configuration.');
    const unit=config.subarray(8,8+len);
    if(route==='hd')hd(unit,false,undefined,true);
    else full(unit,false);
    return route;
}
self.onmessage=({data})=>{
    self.onmessage=null;
    try{postMessage({route:hint(data)})}catch(e){postMessage({error:e?.message||'Cannot verify native raster.'})}
};
