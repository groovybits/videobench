// SPDX-License-Identifier: LGPL-2.1-or-later
// This worker handles one pair of completed local files. No video is sent out.
import {readTrack} from './avc-clock.js?v=beta10';
import {checkScoringFile} from '../quick-encode.js?v=scale123';
import {createScorer} from './vmaf-wasm.js?v=inputs12';

const budget=134217728;
const limit=(width,height)=>Math.min(2048,Math.floor(budget/(width*height)));
const hex=bytes=>Array.from(new Uint8Array(bytes),b=>b.toString(16).padStart(2,'0')).join('');
const digest=async bytes=>hex(await crypto.subtle.digest('SHA-256',bytes));
const status=message=>self.postMessage({status:message});
const check=(yes,msg)=>{if(!yes)throw Error(msg);};
const moduleHash='3c62336d8d40aa12218dedcad3641a876100a897c0f7bc35961d9352291be8ae';

// Decode only a user-selected File, in the disposable scoring worker. The
// module can request byte ranges of this file and has no host filesystem.
const decoderHash='0520480fc6cd96c7cadd1833d01a71f2e86965396caf4f5a08e65781ec6a4c51';
const reasons=[
    '', 'Choose a nonempty recording up to 256 MiB.',
    'Unrecognized container. Choose a self-contained movie or recording.',
    'Choose one video track. Extract the desired program first for a multiplex.',
    'The local decoder does not support this codec or pixel format.',
    'Use even dimensions from 320 × 180 to 1920 × 1080, square pixels and no rotation.',
    'Deinterlace fields before measuring picture quality.',
    'The color profile is unsupported. Use BT.709 SDR or two limited-range BT.2020 HLG clips.',
    'Missing color tags. Confirm limited BT.709 SDR only if known, then retry.',
    'The video needs distinct, increasing presentation times up to 120 fps.',
    'The decoder could not read a complete video sequence.',
    'The decoder reached its memory or picture limit.',
    'The local file could not be read. Select it again.'
];
let decoderModule;
function checked(code) {
    if(code<0) throw Error(reasons[-code]||'The local video decoder stopped.');
    return code;
}
async function openLocal(file,assume709) {
    if(!decoderModule) {
        const response=await fetch(new URL('./decoder.wasm?v=inputs12',import.meta.url),{
            mode:'same-origin',credentials:'omit',redirect:'error',referrerPolicy:'no-referrer'
        });
        check(response.ok,'The extended decoder is unavailable. Refresh the player.');
        const bytes=await response.arrayBuffer();
        check(await digest(bytes)===decoderHash,'The decoder and player versions differ. Refresh the player.');
        decoderModule=await WebAssembly.compile(bytes);
    }
    const reader=new FileReaderSync();
    let e;
    const instance=await WebAssembly.instantiate(decoderModule,{env:{
        read_at(offset,dest,count) {
            if(offset<0 || count<=0 || count>131072 || offset+count>file.size || dest<0 ||
               dest+count>e.memory.buffer.byteLength) return -1;
            try {
                const data=reader.readAsArrayBuffer(file.slice(offset,offset+count));
                new Uint8Array(e.memory.buffer,dest,data.byteLength).set(new Uint8Array(data));
                return data.byteLength;
            } catch { return -1; }
        }
    }});
    e=instance.exports;
    e._initialize();
    const rc=e.video_open(file.size,assume709?1:0);
    if(rc<0) { e.video_close(); checked(rc); }
    return e;
}
function codecName(e) {
    const pos=e.video_codec();
    const s=new Uint8Array(e.memory.buffer,pos,Math.min(48,e.memory.buffer.byteLength-pos));
    return new TextDecoder().decode(s.subarray(0,s.indexOf(0)<0?s.length:s.indexOf(0)));
}
function planeData(e,pos,deck) {
    check(e.video_width()===deck.original[0] && e.video_height()===deck.original[1] &&
        !!e.video_hlg()===deck.hlg && e.video_depth()===deck.depth && e.video_chroma()===deck.chroma,
        'The picture size, color or pixel format changed within this recording.');
    return new Uint8Array(e.memory.buffer,pos,deck.width*deck.height*3/2);
}
async function decodeLocal(file,assume709,side) {
    const e=await openLocal(file,assume709);
    try {
        const w=e.video_width(), h=e.video_height(), hint=e.video_count_hint();
        check(hint<=4096,'Choose a clip with up to 4,096 frames.');
        const scale=w===1920 && h===1080 && hint*w*h>943718400 ? 3:1;
        if(scale!==1) checked(e.video_output_scale(scale));
        const times=[], samples=[];
        let sample, deck;
        for(;;) {
            const pos=checked(e.video_next());
            if(!pos)break;
            check(times.length<4096,'Choose a clip with up to 4,096 frames.');
            const time=e.video_time_us();
            if(!deck) {
                const original=[e.video_width(),e.video_height()];
                const [width,height]=original.map(n=>n/scale);
                check(original.every(n=>n>0 && !(n%2)) && width>=320 && height>=180 &&
                    original[0]<=1920 && original[1]<=1080,'Unsupported video dimensions.');
                sample=signature(width,height);
                deck={file,times,samples,width,height,original,scale,assume709,
                    ffmpeg:true,origin:time,depth:e.video_depth(),chroma:e.video_chroma(),
                    codec:codecName(e),hlg:!!e.video_hlg(),assumed:false};
            }
            check(!deck.hlg || deck.depth===10,'This HLG comparison requires 10-bit base layers.');
            const timeUs=time-deck.origin;
            check(Number.isSafeInteger(timeUs) && timeUs<300000000 &&
                (!times.length || timeUs-times.at(-1)>=8332),reasons[9]);
            deck.assumed ||= !!e.video_assumed();
            samples.push({timeUs,thumbnail:sample(planeData(e,pos,deck))});
            times.push(timeUs);
            if(times.length%48===1) status('Decoding deck '+side+' · '+times.length+
                (hint>0?' of '+hint:'')+' frames…');
        }
        check(times.length>0,reasons[10]);
        return deck;
    } finally { e.video_close(); }
}
async function* replayLocal(deck,ids) {
    const e=await openLocal(deck.file,deck.assume709);
    try {
        if(deck.scale!==1) checked(e.video_output_scale(deck.scale));
        let i=0,selected=0;
        for(;;) {
            const pos=checked(e.video_next());
            if(!pos)break;
            check(e.video_time_us()-deck.origin===deck.times[i],'Presentation order changed during scoring.');
            const frame=planeData(e,pos,deck);
            if(ids[selected]===i) { selected++; yield frame; }
            i++;
        }
        check(i===deck.times.length && selected===ids.length,'A picture was lost during replay.');
    } finally { e.video_close(); }
}

async function loadScorer(width,height) {
    const response=await fetch(new URL('./vmaf.wasm?v=inputs12',import.meta.url),{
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
    const [sw,sh]=decks[0].original??[decks[0].width,decks[0].height];
    const reduced=Math.max(...counts)*sw*sh>943718400;
    const width=reduced?640:sw, height=reduced?360:sh;
    const transforms=decks.map(d=>fit(d,{width,height}));
    const scorer=await loadScorer(width,height);
    const streams=decks.map((d,i)=>(d.ffmpeg?replayLocal:pictures)(d,pairs.map(p=>p[i])));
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
        working:{target:[width,height],sources:decks.map(d=>d.original??[d.width,d.height]),kernel:'bicubic',
            scoring_format:'yuv420p',scaled_for_budget:reduced,
            diagnostic:decks[0].hlg?'hlg-code-values':undefined,
            decks:decks.map(d=>({codec:d.codec??'h264',depth:d.depth??8,chroma:d.chroma??420,
                origin_us:d.origin??0,box_reduction:d.scale??1})),
            pad:transforms.map(t=>t.pad),assumed709:decks.map(d=>d.assumed)},
        models:{neg:'vmaf_v0.6.1neg',v1:'vmaf_v1.0.16_3d0h',legacy:'vmaf_v0.6.1'},vmaf_alias:'neg',
        alignment:{reference_count:counts[0],candidate_count:counts[1],pairs}};
}

let inputs;
self.onmessage=async ({data})=>{
    try {
        if (data.files && !inputs) {

            inputs=[];
            for(const [i,file] of data.files.entries()) {
                status('Checking deck '+'AB'[i]+'…');
                try {
                    const assume=data.assume709===true;
                    let deck;
                    if(self.VideoDecoder) {
                        try { deck=await read(file,assume,inputs[0]); }
                        catch { /* A different container, codec or profile may be readable by FFmpeg. */ }
                    }
                    if(!deck) deck=await decodeLocal(file,assume,'AB'[i]);
                    inputs.push(deck);
                }
                catch(e) {throw Error('Deck '+'AB'[i]+' · '+e.message);}
            }
            check(!!inputs[0].hlg===!!inputs[1].hlg,
                'HLG needs a second BT.2020 HLG source. Comparing HDR directly with SDR would give misleading scores.');
            self.postMessage({samples:inputs.map(d=>d.samples)});
        } else {
            self.onmessage=null;
            self.postMessage({report:await score(inputs,data.pairs)});
        }
    } catch(e) {self.postMessage({error:String(e.message||'Scoring failed.').slice(0,220)});}
};
