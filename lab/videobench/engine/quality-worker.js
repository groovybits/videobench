// SPDX-License-Identifier: LGPL-2.1-or-later
// This worker handles one pair of completed local files. No video is sent out.
import {readTrack} from './avc-clock.js?v=beta10';
import {checkScoringFile} from '../quick-encode.js?v=scale123';
import {createScorer} from './vmaf-wasm.js?v=scale123';

const budget=134217728;
const limit=(width,height)=>Math.min(2048,Math.floor(budget/(width*height)));
const hex=bytes=>Array.from(new Uint8Array(bytes),b=>b.toString(16).padStart(2,'0')).join('');
const digest=async bytes=>hex(await crypto.subtle.digest('SHA-256',bytes));
const status=message=>self.postMessage({status:message});
const check=(yes,msg)=>{if(!yes)throw Error(msg);};
const moduleHash='81c915504fde10220270b5df3bc4be34621a29a348f819399b26ac6478310869';

async function loadScorer(width,height) {
    const response=await fetch(new URL('./vmaf.wasm?v=scale123',import.meta.url),{
        mode:'same-origin',credentials:'omit',redirect:'error',referrerPolicy:'no-referrer',cache:'no-cache'
    });
    check(response.ok,'The local scoring engine is unavailable.');
    const bytes=await response.arrayBuffer();
    check(await digest(bytes)===moduleHash,'VMAF version mismatch. Refresh the player and try again.');
    return createScorer(bytes,width,height);
}

function checkFrame(frame,{width,height,assumed}) {
    const c=frame.colorSpace;
    check(frame.visibleRect?.width===width && frame.visibleRect?.height===height &&
        frame.displayWidth===width && frame.displayHeight===height && ['I420','NV12'].includes(frame.format),
        'Use progressive AVC with 8-bit 4:2:0. This decoder must return I420 or NV12.');
    check(c.fullRange!==true && (assumed || (c.fullRange===false && ['primaries','transfer','matrix'].every(k=>c[k]==='bt709'))),
        'VMAF needs limited-range BT.709 SDR video on both decks.');
}

async function read(file,assume709,reference) {
    let track;
    try {track=await readTrack(file);} catch {throw Error('Choose a self-contained H.264 MP4 with one video track.');}
    const {rows,config}=track;
    const {codedWidth:width,codedHeight:height}=config;
    check(!track.turn && width%2===0 && height%2===0 && width>=320 && height>=180 &&
        width<=1920 && height<=1080 && Math.max(width,height)<=4*Math.min(width,height),
        'Use an unrotated, even 320 × 180 to 1920 × 1080 picture with aspect up to 4:1.');
    const max=Math.min(limit(width,height),reference?limit(reference.width,reference.height):2048);
    check(rows.length>0 && rows.length<=max,'This file has '+rows.length+' frames. At this size use up to '+max+' per file. Choose a shorter excerpt.');
    const times=rows.map(r=>r.us).sort((a,b)=>a-b);
    check(times[0]===0 && times.at(-1)<300000000 && times.every((v,i)=>!i || v-times[i-1]>=33332),
        'Use a clip at 30 fps or less with distinct presentation times.');
    const assumed=await checkScoringFile(file,track,assume709);
    const source={width,height,assumed};
    config.hardwareAcceleration='prefer-software';
    check((await VideoDecoder.isConfigSupported(config)).supported,'This browser cannot decode the selected AVC profile.');
    const deck={file,track,times,...source,samples:[]};
    const sample=signature(width,height);
    for await (const buffer of pictures(deck,times.map((_,i)=>i))) {
        deck.samples.push({thumbnail:sample(buffer),timeUs:times[deck.samples.length]});
    }
    return deck;
}

// Integrate the entire cell in each source plane. Nearest-pixel canvas
// thumbnails can describe different details at different input resolutions.
function signature(w,h) {
    const taps=n=>Array.from({length:32},(_,i)=>{
        const start=Math.floor(i*n/32), end=Math.ceil((i+1)*n/32);
        const coeff=Array.from({length:end-start},(_,j)=>{
            const x=start+j;
            return Math.min((i+1)*n,(x+1)*32)-Math.max(i*n,x*32);
        });
        return {start,coeff};
    });
    function sampler(width,height) {
        const xs=taps(width),ys=taps(height),temp=new Int32Array(height*32);
        return (src,offset,dst,k)=>{
            for(let y=0;y<height;y++) for(let x=0;x<32;x++) {
                const {start,coeff}=xs[x];
                let sum=0;
                for(let i=0;i<coeff.length;i++) sum+=src[offset+y*width+start+i]*coeff[i];
                temp[32*y+x]=sum;
            }
            for(let y=0;y<32;y++) {
                const {start,coeff}=ys[y];
                for(let x=0;x<32;x++) {
                    let sum=0;
                    for(let i=0;i<coeff.length;i++) sum+=temp[32*(start+i)+x]*coeff[i];
                    const v=sum/(width*height);
                    dst[k++]=Math.round(offset ? v : Math.min(255,Math.max(0,(v-16)*255/219)));
                }
            }
        };
    }
    const luma=sampler(w,h), chroma=sampler(w/2,h/2);
    return src=>{
        const dst=new Uint8Array(3072);
        luma(src,0,dst,0);
        chroma(src,w*h,dst,1024);
        chroma(src,w*h*5/4,dst,2048);
        return dst;
    };
}

// Planar bicubic interpolation on sample centres. Normalize each row of taps,
// widen the kernel for reduction and extend edge samples. No RGB round trip.
function taps(input,output) {
    const scale=input/output, radius=Math.max(1,scale);
    const table=[];
    for(let d=0;d<output;d++) {
        const centre=(d+.5)*scale-.5;
        const weights=new Map();
        let total=0;
        for(let n=Math.ceil(centre-2*radius);n<=centre+2*radius;n++) {
            const x=Math.abs(centre-n)/radius, i=Math.min(input-1,Math.max(0,n));
            const v=x<1 ? (1.4*x-2.4)*x*x+1 : ((-.6*x+3)*x-4.8)*x+2.4;
            weights.set(i,(weights.get(i)||0)+v);
            total+=v;
        }
        table.push({start:weights.keys().next().value,coeff:Float64Array.from(weights.values(),w=>w/total)});
    }
    return table;
}

function plane(w,h,dw,dh,stride,origin) {
    const horizontal=taps(w,dw), vertical=taps(h,dh);
    const temp=new Float32Array(dw*h);
    return (src,offset,dst)=>{
        for(let y=0;y<h;y++) for(let x=0;x<dw;x++) {
            const {start,coeff}=horizontal[x];
            let v=0;
            for(let i=0;i<coeff.length;i++) v+=src[offset+y*w+start+i]*coeff[i];
            temp[y*dw+x]=v;
        }
        for(let y=0;y<dh;y++) {
            const {start,coeff}=vertical[y];
            for(let x=0;x<dw;x++) {
                let v=0;
                for(let i=0;i<coeff.length;i++) v+=temp[(start+i)*dw+x]*coeff[i];
                dst[origin+y*stride+x]=Math.max(0,Math.min(255,Math.round(v)));
            }
        }
    };
}

function fit({width:w,height:h},{width,height}) {
    if(w===width && h===height) return {pad:[0,0,0,0],apply:src=>src};
    const even=n=>2*Math.round(n/2);
    const cw=Math.min(width,even(height*w/h)), ch=Math.min(height,even(width*h/w));
    const x=2*Math.floor((width-cw)/4), y=2*Math.floor((height-ch)/4);
    const area=width*height, dst=new Uint8Array(area*3/2);
    dst.fill(16,0,area);
    dst.fill(128,area);
    const luma=plane(w,h,cw,ch,width,y*width+x);
    const chroma=plane(w/2,h/2,cw/2,ch/2,width/2,y*width/4+x/2);
    const u=dst.subarray(area),v=dst.subarray(area*5/4);
    return {pad:[x,y,width-cw-x,height-ch-y],apply(src) {
        luma(src,0,dst);
        chroma(src,w*h,u);
        chroma(src,w*h*5/4,v);
        return dst;
    }};
}

// On the second pass decode prediction dependencies in order. Ask for the
// next selected frame only when both decks can advance. No canvas conversions.
async function* pictures(source,ids) {
    const {file,track,times,width,height}=source, area=width*height;
    const i420=[{offset:0,stride:width},{offset:area,stride:width/2},{offset:area*5/4,stride:width/2}];
    const nv12=[{offset:0,stride:width},{offset:area,stride:width}];
    let uv;
    const ready=[], buffer=new Uint8Array(area*3/2);
    let error,notify,issued=0,out=0,selected=0;
    const decoder=new VideoDecoder({
        output(frame){ready.push(frame);notify?.();},
        error(e){error=e;notify?.();}
    });
    decoder.ondequeue=()=>notify?.();
    try {
        decoder.configure(track.config);
        let flushed=false;
        while(true) {
            if(error) throw error;
            if (ready.length) {
                const frame=ready.shift();
                let send=false;
                try {
                    checkFrame(frame,source);
                    check(frame.timestamp===times[out],'Presentation order changed during scoring.');
                    if(out===ids[selected]) {
                        const rect=frame.visibleRect, layout=frame.format==='NV12'?nv12:i420;
                        const actual=await frame.copyTo(buffer,{rect,layout});
                        check(actual.length===layout.length && actual.every((p,i)=>p.offset===layout[i].offset &&
                            p.stride===layout[i].stride),'Could not read the original YUV planes.');
                        if (layout===nv12) {
                            uv??=new Uint8Array(area/2);
                            uv.set(buffer.subarray(area));
                            for(let i=0;i<area/4;i++) {
                                buffer[area+i]=uv[2*i];
                                buffer[area*5/4+i]=uv[2*i+1];
                            }
                        }
                        selected++;
                        send=true;
                    }
                    out++;
                } finally { frame.close(); }
                if(send) yield buffer;
            } else if (issued<track.rows.length) {
                if(decoder.decodeQueueSize>=3) {
                    await new Promise(resolve=>{notify=resolve;});
                    notify=null;
                    continue;
                }
                const {key,offset,size,us}=track.rows[issued++];
                const data=await file.slice(offset,offset+size).arrayBuffer();
                check(data.byteLength===size,'An input changed during the second pass.');
                decoder.decode(new EncodedVideoChunk({timestamp:us,type:key?'key':'delta',data}));
            } else if (!flushed) {
                await decoder.flush();
                flushed=true;
            } else break;
        }
        check(out===times.length && selected===ids.length,'Not all matched pictures were decoded.');
    } finally {
        if(decoder.state!=='closed')decoder.close();
        ready.forEach(f=>f.close());
    }
}

async function score(decks,pairs) {
    const counts=decks.map(d=>d.times.length);
    check(pairs.length && pairs.length<=Math.min(...counts) && pairs.every((p,i)=>p.length===3 &&
        p.every(Number.isInteger) && p[2]>=0 && p[2]<=64 && counts.every((n,s)=>p[s]>=0 && p[s]<n &&
        (!i || p[s]>pairs[i-1][s]))),'The pair list is invalid.');
    const hashes=[];
    for(const deck of decks) hashes.push(await digest(await deck.file.arrayBuffer()));
    status('Starting local VMAF…');
    const {width,height}=decks[0];
    const transforms=decks.map(d=>fit(d,decks[0]));
    const scorer=await loadScorer(width,height);
    const streams=decks.map((d,i)=>pictures(d,pairs.map(p=>p[i])));
    try {
        for(let i=0;i<pairs.length;i++) {
            status('Scoring pair '+(i+1)+' of '+pairs.length+'…');
            const [a,b]=await Promise.all(streams.map(s=>s.next()));
            check(!a.done && !b.done,'An input ended before its last match.');
            scorer.add(transforms[0].apply(a.value),transforms[1].apply(b.value));
        }
        check((await Promise.all(streams.map(s=>s.next()))).every(step=>step.done),'Unexpected extra output.');
    } finally {await Promise.all(streams.map(s=>s.return()));}
    const frames=scorer.finish();
    check(frames.length===pairs.length,'Incomplete VMAF result.');
    return {version:'3.2.1',engine:'videobench-web-vmaf/2',frames,source_sha256:hashes,
        working:{target:[width,height],sources:decks.map(d=>[d.width,d.height]),kernel:'bicubic',
            pad:transforms.map(t=>t.pad),assumed709:decks.map(d=>d.assumed)},
        models:{neg:'vmaf_v0.6.1neg',v1:'vmaf_v1.0.16_3d0h',legacy:'vmaf_v0.6.1'},vmaf_alias:'neg',
        alignment:{reference_count:counts[0],candidate_count:counts[1],pairs}};
}

let inputs;
self.onmessage=async ({data})=>{
    try {
        if (data.files && !inputs) {
            check(self.VideoDecoder,'This browser needs WebCodecs for VMAF.');
            inputs=[];
            for(const [i,file] of data.files.entries()) {
                status('Checking deck '+'AB'[i]+'…');
                try {inputs.push(await read(file,data.assume709===true,inputs[0]));}
                catch(e) {throw Error('Deck '+'AB'[i]+' · '+e.message);}
            }
            self.postMessage({samples:inputs.map(d=>d.samples)});
        } else {
            self.onmessage=null;
            self.postMessage({report:await score(inputs,data.pairs)});
        }
    } catch(e) {self.postMessage({error:String(e.message||'Scoring failed.').slice(0,220)});}
};
