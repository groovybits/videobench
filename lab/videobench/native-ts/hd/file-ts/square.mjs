// Private generated 720p control. Only add a missing square-pixel VUI field
// after the original MP4, source SPS, decoded and encoder rasters have passed.
import {sps} from './guard.mjs';
import {prove} from './declare.mjs';
function check(ok,why){if(!ok)throw Error(why)}
function plain(unit){
    for(let i=2;i<unit.length;i++){
        check(unit[i]>3 || unit[i-1] || unit[i-2],'AVC escaping not supported by this isolated tag test.');
    }
}
export function tagSquare(data,review,encoder){
    prove(review);
    check(review.nativeSquare===true && encoder.width===1280 && encoder.height===720,
        'Missing verified square 720p geometry.');
    const starts=[];
    for(let i=2;i<data.length;i++){
        if(data[i]!==1||data[i-1]||data[i-2])continue;
        check(starts.length<256 && i+1<data.length,'Invalid AVC unit count.');
        starts.push(i+1);
    }
    const found=starts.filter(p=>(data[p]&31)===7);
    check(found.length<=1,'More than one AVC declaration in this picture.');
    if(!found.length)return data;
    const pos=found[0],next=starts[starts.indexOf(pos)+1];
    let end=next?next-3:data.length;
    while(end>pos && data[end-1]===0)end--;
    const unit=data.subarray(pos,end);
    let offset;
    const original=sps(unit,false,undefined,false,bit=>{offset=bit});
    check(Number.isInteger(offset),'No readable AVC VUI for square pixels.');
    // Reject escaped RBSP instead of guessing a byte offset. Preserve the NAL
    // header and every other syntax bit, including profile and level.
    plain(unit);
    const i=1+(offset>>3),flag=128>>(offset%8);
    check(i<unit.length,'AVC aspect offset out of bounds.');
    if(unit[i]&flag)return data; // sps() already rejected a contrary declaration.
    const replace=new Uint8Array(unit.length+1);
    replace.set(unit.subarray(0,i));
    // Replace 0 with 1 followed by aspect_ratio_idc = 00000001.
    replace[i]=(unit[i]&~(2*flag-1))|flag;
    replace[i+1]=flag|(unit[i]&(flag-1));
    replace.set(unit.subarray(i+1),i+2);
    plain(replace);
    const tags=sps(replace,false,undefined,true);
    check(JSON.stringify(tags)===JSON.stringify(original),'Unexpected color change on square tag.');
    check(data.length+1<=4*1024*1024,'Output packet too large.');
    const output=new Uint8Array(data.length+1);
    output.set(data.subarray(0,pos));
    output.set(replace,pos);
    output.set(data.subarray(end),end+1);
    return output;
}
