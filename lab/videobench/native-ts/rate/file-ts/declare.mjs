// Private experiment, called only for the verified progressive limited-range I420 path.
import {sps} from './guard.mjs';
const full=t=>t?.range==='limited'&&t.primaries===1&&t.transfer===1&&t.matrix===1;
export function prove(r) {
 const c=r?.container;
 const plainMOV=c?.matrix===1 && c.range===null && r.absent?.length===0 && (
     (r.movColor==='nclc-2-2-1' && c.primaries===null && c.transfer===null) ||
     (r.movColor==='nclc-1-1-1' && c.primaries===1 && c.transfer===1 &&
      r.missingContainer?.length===1 && r.missingContainer[0]==='range'));
 if(!full(r?.source) || !full(r?.merged) || !(full(c)||plainMOV))
    throw Error('No complete original color proof');
}
// RBSP offsets exclude the NAL octet and emulation-prevention bytes.
// Replace a missing SAR flag (0) with 1 followed by aspect_ratio_idc=1.
// Exactly eight new bits, so trailing bits retain their alignment.
function squarePixels(rbsp,offset){
    const i=offset>>3,mask=128>>(offset&7),prefix=256-2*mask;
    const b=rbsp[i];
    rbsp.splice(i,1,(b&prefix)|mask,mask|(b&(mask-1)));
}
function escapeSps(header,rbsp){
    const out=[header];
    let zeros=0;
    for(const b of rbsp){
        if(zeros>=2 && b<=3){out.push(3);zeros=0}
        out.push(b);
        zeros=b===0?zeros+1:0;
    }
    if(out.length>4096)throw Error('SPS too large after signaling geometry.');
    return Uint8Array.from(out);
}
// Used only for the checked square-pixel, progressive 16:9 input and
// output path. A conflicting SAR is rejected by sps(), never overwritten.
export function declare(data,r,outputHeight=1080,profileIdc=100){
    prove(r);
    const starts=[],changes=[];
    let colors=0,squares=0,size=data.length;
    for(let i=2;i<data.length;i++)if(data[i]===1&&!data[i-1]&&!data[i-2]){
        if(starts.length===256)throw Error('NAL budget');
        starts.push(i+1);
    }
    for(const [i,start] of starts.entries()){
        if((data[start]&31)!==7)continue;
        let end=starts[i+1]?starts[i+1]-3:data.length;
        while(end>start&&data[end-1]===0)end--;
        let colorBit,aspectBit,already,rbsp;
        const current=sps(data.subarray(start,end),false,(off,a,t,m,range)=>{
            if(!range&&a===2&&t===2&&m===2)colorBit=off;
        },outputHeight,profileIdc,(pos,present,raw)=>{
            aspectBit=pos;already=present;rbsp=raw;
        });
        if(!rbsp)throw Error('Missing H.264 display information.');
        if(!full(current)){
            if(!Number.isInteger(colorBit))throw Error('Expected unspecified limited output fields');
            for(let j=0;j<24;j++){
                const bit=colorBit+j,mask=128>>(bit&7);
                if((j&7)===7)rbsp[bit>>3]|=mask;
                else rbsp[bit>>3]&=~mask;
            }
            colors++;
        }else if(already)continue;
        if(!already){squarePixels(rbsp,aspectBit);squares++}
        const unit=escapeSps(data[start],rbsp);
        changes.push({start,end,unit});
        size+=unit.length-(end-start);
    }
    if(!changes.length)return {packet:data,colors,squares};
    const packet=new Uint8Array(size);
    let src=0,dst=0;
    for(const {start,end,unit} of changes){
        packet.set(data.subarray(src,start),dst);dst+=start-src;
        packet.set(unit,dst);dst+=unit.length;src=end;
    }
    packet.set(data.subarray(src),dst);
    return {packet,colors,squares};
}
