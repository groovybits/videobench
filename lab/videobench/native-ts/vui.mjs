// Private fixed SDR target. CICP 2 means unspecified. Absence stays unknown.
const target={primaries:1,transfer:1,matrix:1,range:'limited'};
const fields=Object.keys(target);
function requireThat(ok,msg){if(!ok)throw Error(msg)}
const unknown=()=>Object.fromEntries(fields.map(k=>[k,null]));
const values=(p,t,m,r)=>({primaries:p===2?null:p,transfer:t===2?null:t,matrix:m===2?null:m,range:r?'full':'limited'});
function checkTag(info,provenance,requireComplete=false){
    if([16,18].includes(info.transfer))throw Error(provenance+' uses unsupported HDR transfer '+info.transfer);
    for(const k of fields){
        if(info[k]===null && !requireComplete)continue;
        requireThat(info[k]===target[k],provenance+' '+k+' mismatch · '+info[k]+' vs '+target[k]);
    }
}
// Parse only a narrow subset of progressive 8-bit AVC High SPS, up through
// its VUI color fields. Anything outside this subset stops the job.
export function sps(unit,tall=false,visit){
    requireThat(unit.length>4 && unit.length<=4096 && (unit[0]&159)===7,'Invalid SPS');
    const bytes=[];
    for(let i=1;i<unit.length;i++){
        if(i>=3 && !unit[i-2] && !unit[i-1] && unit[i]===3){
            requireThat(i+1<unit.length && unit[i+1]<=3,'Bad RBSP escape');continue;
        }
        bytes.push(unit[i]);
    }
    let p=0;
    function u(n){
        requireThat(p+n<=bytes.length*8,'Truncated SPS');
        let out=0;
        for(let i=0;i<n;i++,p++)out=out*2+((bytes[p>>3]>>(7-(p&7)))&1);
        return out;
    }
    function ue(){
        let leading=0;
        while(!u(1)){requireThat(++leading<24,'Unsupported Exp-Golomb length')}
        return 2**leading-1+u(leading);
    }
    requireThat(u(8)===100,'Requires High profile');
    u(16);ue();
    requireThat(ue()===1 && !ue() && !ue() && !u(1) && !u(1),'Unsupported chroma, depth or scaling');
    ue();
    const poc=ue();
    if(poc===0)ue();else requireThat(poc===2,'Unsupported POC');
    ue();u(1);
    const width=(1+ue())*16,height=(1+ue())*16;
    requireThat(u(1)===1,'Interlaced input is unsupported');
    u(1);
    const [left,right,top,bottom]=u(1)?[ue(),ue(),ue(),ue()]:[0,0,0,0];
    // Check the cropped SPS independently from the movie and sample entry.
    // The encoder output always uses the landscape check.
    requireThat(width-2*(left+right)===(tall?1080:1920) && height-2*(top+bottom)===(tall?1920:1080),
        'AVC picture size disagrees with the required dimensions.');
    if(tall)requireThat(!left && !top && width===1088 && height===1920,'Unsupported portrait crop.');
    if(!u(1))return unknown();
    if(u(1)){
        const sar=u(8);
        let square=sar===1;
        if(sar===255){const x=u(16),y=u(16);square=x>0 && x===y}
        requireThat(square,'Unexpected non-square AVC pixel shape.');
    }
    if(u(1))u(1);
    if(!u(1))return unknown();
    u(3);const r=u(1);
    if(!u(1))return values(2,2,2,r); const off=p,a=u(8),t=u(8),m=u(8);visit?.(off,a,t,m,r);return values(a,t,m,r);
}
