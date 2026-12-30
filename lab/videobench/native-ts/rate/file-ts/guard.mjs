import {validLevel} from '../../levels.mjs';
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
export function sps(unit,tall=false,visit,outputHeight=1080,profileIdc=100,aspect){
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
    requireThat((profileIdc===100 || profileIdc===77) && u(8)===profileIdc,
        'H.264 profile mismatch. Keep High input and check the output encoder.');
    u(16);ue();
    // Main omits the high-profile chroma and bit-depth extension.
    if(profileIdc===100)requireThat(ue()===1 && !ue() && !ue() && !u(1) && !u(1),'Unsupported chroma, depth or scaling');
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
    requireThat(outputHeight===720 || outputHeight===1080,'Unexpected output geometry');
    requireThat(outputHeight===720 ?
        (!tall && width===1280 && height===720 && !(left||right||top||bottom)) :
        width-2*(left+right)===(tall?1080:1920) && height-2*(top+bottom)===(tall?1920:1080),
        'AVC picture size disagrees with the required dimensions.');
    if(tall)requireThat(!left && !top && width===1088 && height===1920,'Unsupported portrait crop.');
    if(!u(1))return unknown();
    const aspectBit=p,hasAspect=u(1);
    if(hasAspect){
        const sar=u(8);
        let square=sar===1;
        if(sar===255){const x=u(16),y=u(16);square=x>0 && x===y}
        requireThat(square,'The encoded picture must have square pixels.');
    }
    aspect?.(aspectBit,hasAspect,bytes);
    if(u(1))u(1);
    if(!u(1))return unknown();
    u(3);const r=u(1);
    if(!u(1))return values(2,2,2,r); const off=p,a=u(8),t=u(8),m=u(8);visit?.(off,a,t,m,r);return values(a,t,m,r);
}
function isSame(a,b){return a.length===b.length && a.every((v,i)=>v===b[i])}

// Read just the large-size field. Compare in 64 bits before converting
// to a Number. The enclosing source and output budgets remain separate.
export function extendedMediaSize(type,remaining,read){
    requireThat(type==='mdat' && Number.isSafeInteger(remaining) && remaining>=16,'Unsupported large box');
    const bytes=read();
    const size=new DataView(bytes.buffer,bytes.byteOffset,8).getBigUint64(0);
    requireThat(size>=16n && size<=BigInt(remaining),'Invalid media length');
    return Number(size);
}
// No full movie read. Skip mdat by length and read only box headers,
// colr and a small avcC. Accept one ordinary AVC sample entry.
export function inspect(movie,quickTime=false,tall=false){
    const reader=new FileReaderSync();
    let boxes=0,entries=0,record=null,container=null;
    const read=(at,n)=>{
        requireThat(n>0 && n<=4096 && at>=0 && at+n<=movie.size,'Invalid MP4 range');
        const b=new Uint8Array(reader.readAsArrayBuffer(movie.slice(at,at+n)));
        requireThat(b.length===n,'Short MP4 range');return b;
    };
    const word=(b,i)=>b[i]*256+b[i+1];
    function walk(start,end,level){
        requireThat(start<=end,'Invalid child box');
        for(let at=start;at<end;){
            requireThat(++boxes<=512 && end-at>=8,'Unverified box structure');
            const h=read(at,8),short=new DataView(h.buffer).getUint32(0);
            const name=String.fromCharCode(...h.subarray(4));
            const size=!level && short===1?extendedMediaSize(name,end-at,()=>read(at+8,8)):short;
            requireThat(size>=8 && at+size<=end,'Unsupported box size');
            if(name===['moov','trak','mdia','minf','stbl','stsd','avc1'][level]){
                const skip=name==='stsd'?8:name==='avc1'?78:0;
                if(name==='avc1')entries++;
                walk(at+8+skip,at+size,level+1);
            }else if(level===7 && name==='avcC'){
                requireThat(!record,'Multiple AVC records');
                record=read(at+8,size-8);
            }else if(level===7 && name==='colr'){
                const v=read(at+8,size-8);
                const kind=String.fromCharCode(...v.slice(0,4));
                requireThat(!container,'Multiple color records');
                if(quickTime && kind==='nclc' && v.length===10){
                    // nclc carries no range bit. Leave it unknown and require
                    // the AVC header to independently establish limited range.
                    container={...values(word(v,4),word(v,6),word(v,8),0),range:null};
                }else{
                    requireThat(v.length===11 && kind==='nclx' && !(v[10]&127),'Unsupported color record');
                    container=values(word(v,4),word(v,6),word(v,8),v[10]>>7);
                }
            }else if(['mdcv','clli','dvcC','dvvC','moof','mvex'].includes(name)){
                throw Error('Unsupported HDR metadata or fragmented input');
            }
            at+=size;
        }
    }
    walk(0,movie.size,0);
    requireThat(entries===1 && record?.[0]===1 && (record[4]&3)===3 && (record[5]&31)===1,'Unverified video description');
    const len=word(record,6);
    requireThat(8+len<record.length,'Incomplete sequence parameters');
    const source=sps(record.slice(8,8+len),tall);
    checkTag(source,'Source AVC');
    if(quickTime)requireThat(fields.every(k=>source[k]===target[k]),
        'The MOV needs explicit limited-range BT.709 in its H.264 video. Keep the original and verify the source colors.');
    if(container)checkTag(container,quickTime?'MOV':'MP4');
    const merged=unknown();
    for(const k of fields)merged[k]=source[k]??container?.[k]??null;
    const absent=fields.filter(k=>merged[k]===null);
    const missingContainer=container?fields.filter(k=>container[k]===null && source[k]!==null):[];
    const notice=absent.length?
      'The source leaves '+absent.join(', ')+' unspecified. This encoder will add BT.709 color tags and limited range. The missing source values cannot be verified. Continue only if that output is intended.':
      missingContainer.length?
      (quickTime?'MOV':'MP4')+' leaves '+missingContainer.join(', ')+' unspecified. The AVC header declares limited-range BT.709. The export will signal these explicitly.':
      'The source declares limited-range BT.709. The encoded color tags must agree before saving.';
    const review={source,container,merged,absent,missingContainer,notice};
    // Only nclc can reach this state here. A missing box stays undefined.
    // nclx has an explicit range. Do not infer any color from the suffix.
    if(quickTime && container?.range===null &&
       container.matrix===1 && container.primaries===null && container.transfer===null){
        review.movColor='nclc-2-2-1';
    }else if(quickTime && container?.range===null &&
       container.matrix===1 && container.primaries===1 && container.transfer===1){
        // Standard nclc tags identify all three BT.709 fields but carry no
        // range bit. Only the complete original AVC header can supply it.
        review.movColor='nclc-1-1-1';
    }
    return {review,checkDescription:b=>requireThat(isSame(record,b),'Stale or changed AVC description')};
}

// Check the actual first compressed access unit and every later SPS before mux.
// A known mismatched declaration never reaches the TS sink.
export function outputChecker(outputHeight=1080,profileIdc=100,codec,ticks){
    // For a level request the encoder may choose a lower compatible level.
    // Keep checking every repeated SPS, even on keys after the first GOP.
    requireThat(typeof codec==='string' && /^avc1\.(?:4d00|6400)(?:1f|20|28|2a)$/i.test(codec)
        && Number.parseInt(codec.slice(5,7),16)===profileIdc,'Unverified H.264 profile or level request.');
    const ceiling=Number.parseInt(codec.slice(-2),16);
    let verified=false,levelIdc;
    return (bytes,key)=>{
        const starts=[];
        for(let i=2;i<bytes.length;i++){
            if(bytes[i]===1 && !bytes[i-1] && !bytes[i-2]){
                starts.push([i-2,i+1]);
                requireThat(starts.length<=256,'Too many NAL units');
            }
        }
        let got=null;
        for(let i=0;i<starts.length;i++){
            const pos=starts[i][1];
            if((bytes[pos]&31)!==7)continue;
            let declared=false;
            const found=sps(bytes.subarray(pos,starts[i+1]?.[0]??bytes.length),false,undefined,
                outputHeight,profileIdc,(_,present)=>{declared=!!present});
            requireThat(declared,'Missing encoded square-pixel declaration.');
            checkTag(found,'Encoded AVC',true);
            const level=bytes[pos+3];
            requireThat(validLevel(level,outputHeight,ticks,ceiling),
                'The encoder returned an incompatible H.264 level. Choose Auto or another size or rate.');
            requireThat(level>0 && (levelIdc===undefined || level===levelIdc),'The coded AVC level changed.');
            levelIdc=level;
            verified=true;got={...found,levelIdc,profileIdc};
        }
        requireThat(verified && (!key || got),'Missing encoded color evidence');
        return got;
    };
}

// Decoders may expand limited-range YUV before delivering a frame. A new
// color tag would leave those expanded samples in place. Never label them
// limited. A partial description still needs a source review and output SPS.
export function checkDecodedPicture(frame){
    const c=frame.colorSpace;
    if(c?.fullRange===true)
        throw Error('The browser decoded full-range video. This preset needs limited-range BT.709. Try the original file in another browser.');
    for(const field of ['primaries','transfer','matrix']){
        if(c?.[field]!=null && c[field]!=='bt709')
            throw Error('Decoded '+field+' differs from BT.709 at '+(frame.timestamp/1e6).toFixed(6)+' s. Try the original file in another browser.');
    }
}
