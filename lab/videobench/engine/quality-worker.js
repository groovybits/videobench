// SPDX-License-Identifier: LGPL-2.1-or-later
// One local job per worker, either an encode input or a VMAF pair.
import {tapePlan,validTapePlan} from '../tape-order.js';
import {readTrack} from './avc-clock.js?v=studio1815';
import {checkScoringFile,av1InputValidator,activePicture} from '../quick-encode.js?v=studio1815';
import {createScorer} from './vmaf-wasm.js?v=phone132';
import {transportMonitorPCM} from './transport-pcm.js';

const budget=134217728;
const limit=(width,height)=>Math.min(2048,Math.floor(budget/(width*height)));
const hex=bytes=>Array.from(new Uint8Array(bytes),b=>b.toString(16).padStart(2,'0')).join('');
const digest=async bytes=>hex(await crypto.subtle.digest('SHA-256',bytes));
const status=message=>self.postMessage({status:message});
const check=(yes,msg)=>{if(!yes)throw Error(msg);};
const moduleHash='81af0770a0f9e526354249b21a239f6566cef29e141dd153996f19ce02604071';

// Decode only a user-selected File, in the disposable scoring worker. The
// module can request byte ranges of this file and has no host filesystem.
const decoderHash='d8d8cd033aa80145c46babe4ca9791c382cf18f6434838005e7250cdf8205b39';
const reasons=[
    '', 'Choose a nonempty recording up to 256 MiB.',
    'Unrecognized container. Choose a self-contained movie or recording.',
    'Choose one video track. For MPEG-TS, select the program and video PID on the deck.',
    'The local decoder does not support this codec or pixel format.',
    'Use even dimensions from 320 × 180 to 3840 × 2160 in either orientation, up to a 4:1 aspect ratio.',
    'This video is interlaced. Choose a progressive program or deinterlace it first.',
    'The color profile is unsupported. Use BT.709 SDR or two limited-range BT.2020 HLG clips.',
    'Missing color tags. Confirm limited BT.709 SDR only if known, then retry.',
    'The video needs distinct, increasing presentation times up to 120 fps.',
    'The decoder could not read a complete video sequence.',
    'The decoder reached its memory or picture limit.',
    'The local file could not be read. Select it again.',
    'Unsupported display transform. Export an upright copy without mirroring or a custom transform.',
    'This recording uses non-square pixels. Export with square pixels before scoring.'
];
let decoderModule;
function checked(code) {
    if(code<0) throw Error(reasons[-code]||'The local video decoder stopped.');
    return code;
}
async function localDecoder(file) {
    if(!decoderModule) {
        const response=await fetch(new URL('./decoder.wasm?v=phone132',import.meta.url),{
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
    return e;
}
async function openLocal(file,assume709,tsMonitor=false) {
    const e=await localDecoder(file);
    const rc=tsMonitor ? e.video_open_ts_preview(file.size) : e.video_open(file.size,assume709?1:0);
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
        e.video_rotation()===deck.rotation && !!e.video_hlg()===deck.hlg && e.video_depth()===deck.depth && e.video_chroma()===deck.chroma,
        'The picture size, color or pixel format changed within this recording.');
    return new Uint8Array(e.memory.buffer,pos,deck.width*deck.height*3/2);
}
// The decoder supplies upright I420. Limit the scoring surface independently
// from the input resolution and retain the orientation for long comparisons.
function scoringGrid([w,h],count) {
    const factor=Math.min(1,1920/Math.max(w,h),1080/Math.min(w,h));
    const hd=[w,h].map(n=>2*Math.round(n*factor/2));
    const reduced=count*hd[0]*hd[1]>943718400;
    return {target:reduced ? (h>w ? [360,640]:[640,360]) : hd, reduced, fitHD:factor<1};
}
function inputScale(w,h,count) {
    // Don't average away detail on a lower-resolution B. Only use an
    // integer box reduction if both planes land on an even scoring grid.
    const {target}=scoringGrid([w,h],count);
    return [6,3,2].find(n=>w===target[0]*n && h===target[1]*n) ?? 1;
}
async function decodeLocal(file,assume709,side) {
    const e=await openLocal(file,assume709);
    try {
        const w=e.video_width(), h=e.video_height(), hint=e.video_count_hint();
        check(hint<=4096,'Choose a clip with up to 4,096 frames.');
        const scale=inputScale(w,h,hint);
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
                const rotation=e.video_rotation();
                check([0,90,180,270].includes(rotation),reasons[13]);
                check(original.every(n=>n>0 && n%(scale*2)===0) &&
                    Math.min(width,height)>=180 && Math.max(width,height)>=320 &&
                    Math.max(...original)<=3840 && Math.min(...original)<=2160,reasons[5]);
                sample=signature(width,height);
                deck={file,times,samples,width,height,original,scale,rotation,assume709,
                    ffmpeg:true,origin:time,depth:e.video_depth(),chroma:e.video_chroma(),
                    codec:codecName(e),hlg:!!e.video_hlg(),assumed:false};
            }
            // The local AVC writer retains HLG code values at 8 bits. The
            // decoder has already checked range, transfer, matrix and primaries.
            check(!deck.hlg || deck.depth===10 || (deck.depth===8 && deck.codec==='h264'),
                'Use tagged 10-bit HLG or an 8-bit HLG H.264 copy for this signal check.');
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
    const response=await fetch(new URL('./vmaf.wasm?v=phone132',import.meta.url),{
        mode:'same-origin',credentials:'omit',redirect:'error',referrerPolicy:'no-referrer',cache:'no-cache'
    });
    check(response.ok,'The local scoring engine is unavailable.');
    const bytes=await response.arrayBuffer();
    check(await digest(bytes)===moduleHash,'VMAF version mismatch. Refresh the player and try again.');
    return createScorer(bytes,width,height);
}

function checkFrame(frame,{width,height,assumed,codec}) {
    const c=frame.colorSpace;
    if(codec==='av1') check(!frame.visibleRect?.x && !frame.visibleRect?.y && !frame.rotation && !frame.flip,
        'Choose an upright AV1 MP4 without cropping or mirroring.');
    check(frame.visibleRect?.width===width && frame.visibleRect?.height===height &&
        frame.displayWidth===width && frame.displayHeight===height && ['I420','NV12'].includes(frame.format),
        codec==='av1'?'This AV1 decoder must return unscaled 8-bit I420 or NV12.':
        'Use progressive AVC with 8-bit 4:2:0. This decoder must return I420 or NV12.');
    check(c.fullRange!==true && (assumed || (c.fullRange===false && ['primaries','transfer','matrix'].every(k=>c[k]==='bt709'))),
        'VMAF needs limited-range BT.709 SDR video on both decks.');
}

class AV1InputError extends Error {}
const av1Unavailable='AV1 input decoding is unavailable here. Use a compatible browser or a supported original.';

async function webInput(file,assume709,reference) {
    let track;
    try { track=await readTrack(file); }
    catch(error) {
        if(error.message!=='avc1') throw error;
        try { track=await readTrack(file,undefined,'av01'); }
        catch(second) {
            if(second.message==='av01') throw error;
            throw new AV1InputError('Cannot verify this AV1 MP4. Choose a complete, upright Main 8-bit recording.');
        }
        try { return await prepareInput(file,track,reference,false,true); }
        catch(failure) { throw new AV1InputError(failure.message); }
    }
    return prepareInput(file,track,reference,assume709,false);
}

async function prepareInput(file,track,reference,assume709,av1) {
    const {rows,config}=track;
    const {codedWidth:width,codedHeight:height}=config;
    const long=Math.max(width,height), short=Math.min(width,height);
    check(!track.turn && width%2===0 && height%2===0 && long<=4*short &&
        (av1 ? long>=320 && short>=180 && long<=1920 && short<=1080 :
            width>=320 && height>=180 && width<=1920 && height<=1080),
        'Use an unrotated, even 320 × 180 to 1920 × 1080 picture with aspect up to 4:1.');
    // The AV1 reader also bounds hidden pictures within the per-file limit.
    // It streams both passes, retaining only timings and thumbnails between
    // them. scoringGrid applies the existing scoring budget later.
    // Keep the older AVC fast path and its fallback threshold unchanged.
    const max=av1?3600:Math.min(limit(width,height),reference?limit(reference.width,reference.height):2048);
    check(rows.length>0 && rows.length<=max,'This file has '+rows.length+' frames. At this size use up to '+max+' per file. Choose a shorter excerpt.');
    const times=rows.map(r=>r.us).sort((a,b)=>a-b);
    const rate=av1?60:30;
    check(times[0]===0 && times.at(-1)<(av1?120000000:300000000) &&
        times.every((v,i)=>!i || v-times[i-1]>=(av1?16666:33332)),
        'Use a clip at '+rate+' fps or less with distinct presentation times'+(av1?' and up to 120 seconds':'')+'.');
    const validate=av1?await av1InputValidator(file,track,{screenKeys:true}):null;
    const assumed=av1?false:await checkScoringFile(file,track,assume709);
    config.hardwareAcceleration='prefer-software';
    check((await VideoDecoder.isConfigSupported(config)).supported,
        av1?av1Unavailable:'This browser cannot decode the selected AVC profile.');
    return {file,track,times,width,height,assumed,...(av1?{codec:'av1',validate}:{}),samples:[]};
}

async function read(file,assume709,reference) {
    const deck=await webInput(file,assume709,reference);
    const {width,height,times}=deck;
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
    const validate=source.validate?.();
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
                const chunk=new EncodedVideoChunk({timestamp:us,type:key?'key':'delta',data});
                validate?.(chunk);
                decoder.decode(chunk);
            } else if (!flushed) {
                await decoder.flush();
                flushed=true;
            } else break;
        }
        check(out===times.length && selected===ids.length,'Not all matched pictures were decoded.');
    } catch(error) {
        if(validate) throw new AV1InputError(error instanceof DOMException?av1Unavailable:error.message);
        throw error;
    } finally {
        if(decoder.state!=='closed')decoder.close();
        ready.forEach(f=>f.close());
    }
}

function validEncodeOrder(proof,pairs,times,rectangle) {
    if (!proof || proof.schema!=='videobench.encode-order.v1' || !Array.isArray(proof.sources) ||
        !Array.isArray(times) || times.length!==2 || !times.every(row=>Array.isArray(row) && row[0]===0) ||
        proof.sources.length!==times[1].length || proof.sources[0]!==0 ||
        (!proof.repeated && !proof.dropped && !rectangle &&
            !(proof.sameClock===true && times[0].length===times[1].length &&
              times[0].every((t,i)=>t===times[1][i] && proof.sources[i]===i))) || proof.repeated!==times[1].length-pairs.length || proof.dropped!==times[0].length-pairs.length) return false;
    let n=0;
    for (const [i,source] of proof.sources.entries()) {
        if (!Number.isInteger(source) || source<0 || source>=times[0].length ||
            times[0][source]>times[1][i] || times[0][source+1]<=times[1][i] ||
            (i && source<proof.sources[i-1])) return false;
        if (i && source===proof.sources[i-1]) continue;
        const row=pairs[n++];
        if (!Array.isArray(row) || row.length!==2 || row[0]!==source || row[1]!==i) return false;
    }
    return n===pairs.length && n>0;
}
async function score(decks,pairs,provenance,rectangle,testTape) {
    const counts=decks.map(d=>d.times.length);
    if (testTape!==undefined) {
        check(!provenance && !rectangle && validTapePlan(testTape,decks.map(d=>d.hash),decks.map(d=>d.times),pairs),
            'Test Tape source or clock changed.');
    } else if (provenance!==undefined)
        check(validEncodeOrder(provenance,pairs,decks.map(d=>d.times),rectangle),'Invalid encoder submission order.');
    else check(pairs.length && pairs.length<=Math.min(...counts) && pairs.every((p,i)=>p.length===3 &&
        p.every(Number.isInteger) && p[2]>=0 && p[2]<=64 && counts.every((n,s)=>p[s]>=0 && p[s]<n &&
        (!i || p[s]>pairs[i-1][s]))),'The pair list is invalid.');
    const hashes=decks.map(d=>d.hash);
    const display=decks.map(d=>d.original??[d.width,d.height]);
    const rotation=decks.map(d=>d.rotation??0);
    const sources=display.map(([w,h],i)=>rotation[i]%180 ? [h,w]:[w,h]);
    const {target:[width,height],reduced,fitHD}=scoringGrid(display[0],Math.max(...counts));
    status('Starting local VMAF · '+width+'×'+height+'…');
    // Byte-identical uploads can share a decoder only when the normal
    // alignment actually requested the same picture on both sides.
    const shared=decks[0]===decks[1] && pairs.every(([a,b])=>a===b);
    const active=shared ? [decks[0]] : decks;
    let area;
    if (rectangle) {
        check(provenance && !shared && !rotation.some(Boolean) &&
            decks.every((d,i)=>d.width===display[i][0] && d.height===display[i][1]),'Expected both original frame sizes.');
        area=activePicture(rectangle,...display[0],...display[1]);
    }
    const transforms=active.map((d,i)=>fit(i && area?area:d,{width,height}));
    const scorer=await loadScorer(width,height);
    const streams=active.map((d,i)=>(d.ffmpeg?replayLocal:pictures)(d,pairs.map(p=>p[i])));
    try {
        for(let i=0;i<pairs.length;i++) {
            status('Scoring pair '+(i+1)+' of '+pairs.length+'…');
            const [a,b]=await Promise.all(streams.map(s=>s.next()));
            check(!a.done && (shared || !b.done),'An input ended before its last match.');
            const reference=transforms[0].apply(a.value);
            scorer.add(reference,shared ? reference : transforms[1].apply(area?area.extract(b.value):b.value));
        }
        check((await Promise.all(streams.map(s=>s.next()))).every(step=>step.done),'Unexpected extra output.');
    } finally {await Promise.all(streams.map(s=>s.return()));}
    const frames=scorer.finish();
    check(frames.length===pairs.length,'Incomplete VMAF result.');
    return {version:'3.2.1',engine:'videobench-web-vmaf/2',frames,source_sha256:hashes,
        working:{target:[width,height],sources,rotation,...(area?{active_picture_b:rectangle}:{}),fit_hd:fitHD,kernel:'bicubic',
            scoring_format:'yuv420p',scaled_for_budget:reduced,
            diagnostic:decks[0].hlg?'hlg-code-values':undefined,
            decks:decks.map(d=>({codec:d.codec??'h264',depth:d.depth??8,chroma:d.chroma??420,
                origin_us:d.origin??0,box_reduction:d.scale??1,rotation:d.rotation??0})),
            pad:decks.map((_,i)=>transforms[shared?0:i].pad),assumed709:decks.map(d=>d.assumed)},
        models:{neg:'vmaf_v0.6.1neg',v1:'vmaf_v1.0.16_3d0h',legacy:'vmaf_v0.6.1'},vmaf_alias:'neg',
        // All decoded pictures, including unpaired ones, on each deck's own
        // presentation clock. The dense scoring pass has a different clock.
        alignment:{...(testTape?{testTape}:{}),...(provenance?{provenance}:{}),reference_count:counts[0],candidate_count:counts[1],pairs,times_us:decks.map(d=>d.times)}};
}

// A selected MPEG-TS video has no MP4 sample table. Walk decoded frames in
// presentation order once and retain only their relative timestamps. The
// writer checks every timestamp on the second pass, including reordered AVC.
async function transportClock(file) {
    const e=await openLocal(file,true);
    const times=[];
    let origin;
    try {
        while (checked(e.video_next())) {
            const pts=e.video_time_us();
            origin ??=pts;
            const us=pts-origin;
            check(Number.isSafeInteger(us) && (!times.length || us>times.at(-1)),reasons[9]);
            check(times.length<3600 && us<120000000,'Choose a shorter TS program (up to 3,600 frames and 120 seconds).');
            times.push(us);
            if(times.length%30===0) self.postMessage({scanned:times.length});
        }
        check(times.length>=2,'The TS program needs at least two complete pictures with distinct times.');
        self.postMessage({times});
    } finally { e.video_close(); }
}

// Read the actual MP4 through libav with the AV1 decoder linked. Bind
// its decoded pictures to the encoder's verified presentation table.
async function previewAV1(file,clock) {
    check(Array.isArray(clock) && clock.length>0 && clock.length<=4096 && clock[0]===0 &&
        clock.every((v,i)=>Number.isSafeInteger(v) && (!i || v>clock[i-1])),
        'The AV1 output clock could not be verified.');
    return pictureSource(file,true,true,false,clock);
}

// Decode upright pictures for the MP4 writer or a local TS preview.
// Each request grants one frame. The caller terminates this worker on cancel.
async function pictureSource(file,preview=false,movie=false,tsMonitor=false,clock=null) {
    const e=await openLocal(file,true,tsMonitor);
    const w=e.video_width(), h=e.video_height();
    // Local movie comparisons reuse the scoring pass's planar signatures.
    // Keep only one reduced preview plane set in flight. No VMAF model runs.
    const hint=movie ? e.video_count_hint() : 0;
    if(movie && hint>4096) {e.video_close();throw Error(reasons[11]);}
    // Reduce TS planes inside the bounded decoder before transferring them.
    // Preserve the writer's original scale and never change its clock.
    const scale=movie ? inputScale(w,h,hint) : preview ? [6,3,2].find(n=>!(w%(2*n) || h%(2*n)) && w*h>=n*n*320*180) ?? 1 :
        Math.max(w,h)===3840 && !(w%4 || h%4) ? 2 : 1;
    if(scale!==1) checked(e.video_output_scale(scale));
    const width=w/scale, height=h/scale;
    const sample=movie ? signature(width,height) : null;
    let origin,profile,index=0;
    function send() {
        const pos=checked(e.video_next());
        if(!pos) {
            e.video_close();
            check(!clock || index===clock.length,'Incomplete AV1 picture sequence.');
            self.onmessage=null;
            self.postMessage({end:true});
            return;
        }
        const time=e.video_time_us();
        origin ??=time;
        if(clock) check(index<clock.length && time-origin===clock[index++],
            'The decoded AV1 picture times differ from the saved file.');
        const current=[e.video_width(),e.video_height(),e.video_rotation(),e.video_depth(),e.video_chroma(),e.video_hlg()];
        profile ??=current;
        check(current[0]===w && current[1]===h && current.every((v,i)=>v===profile[i]),reasons[4]);
        const bytes=new Uint8Array(e.memory.buffer,pos,width*height*3/2).slice();
        const thumbnail=sample?.(bytes);
        self.postMessage({width,height,us:time-origin,hlg:!!e.video_hlg(),assumed:!!e.video_assumed(),
            sourceWidth:w,sourceHeight:h,originUs:origin,bytes,thumbnail,hint,
            ...(tsMonitor ? {darNum:e.video_dar_num(),darDen:e.video_dar_den(),
                fieldOrder:e.video_field_order(),sdMatrix:!!e.video_sd_matrix()} : {})},[bytes.buffer]);
    }
    self.onmessage=()=>{
        try { send(); }
        catch(error) { self.postMessage({error:error.message}); }
    };
    send();
}

let inputs;
self.onmessage=async ({data})=>{
    try {
        if (data.monitorFile instanceof File && !inputs) {
            self.onmessage=null;
            const e=await localDecoder(data.monitorFile);
            self.postMessage(transportMonitorPCM(e,{...data.monitor,size:data.monitorFile.size}));
        } else if (data.transportClock instanceof File && !inputs) {
            self.onmessage=null;
            await transportClock(data.transportClock);
        } else if (data.tsPreview instanceof File && data.movie===true && data.av1Times && !inputs) {
            self.onmessage=null;
            await previewAV1(data.tsPreview,data.av1Times);
        } else if ((data.encode instanceof File || data.tsPreview instanceof File) && !inputs) {
            self.onmessage=null;
            await pictureSource(data.encode ?? data.tsPreview, data.tsPreview instanceof File, data.movie===true && data.tsPreview instanceof File,
                data.tsMonitor===true && data.tsPreview instanceof File && !data.encode && !data.movie);
        } else if (data.files && !inputs) {

            inputs=[];
            for(const [i,file] of data.files.entries()) {
                status('Checking deck '+'AB'[i]+'…');
                try {
                    const hash=await digest(await file.arrayBuffer());
                    if(i===1 && file.size===inputs[0].file.size && hash===inputs[0].hash) {
                        status('Identical recordings · Reusing the verified picture sequence…');
                        inputs.push(inputs[0]);
                        continue;
                    }
                    const assume=data.assume709===true;
                    let deck,detail;
                    if(self.VideoDecoder) {
                        try { deck=await read(file,assume,inputs[0]); }
                        catch(error) { if(error instanceof AV1InputError) detail=error; }
                    }
                    if(!deck) {
                        try { deck=await decodeLocal(file,assume,'AB'[i]); }
                        catch(error) {
                            if(error.message===reasons[4]) {
                                if(detail) throw detail;
                                if(!self.VideoDecoder && await readTrack(file,undefined,'av01').catch(()=>null))
                                    throw new AV1InputError(av1Unavailable);
                            }
                            throw error;
                        }
                    }
                    deck.hash=hash;
                    inputs.push(deck);
                }
                catch(e) {
                    const error='Deck '+'AB'[i]+' · '+e.message;
                    if(e.message===reasons[4]) return self.postMessage({error,unsupportedDeck:i});
                    throw Error(error);
                }
            }
            check(!!inputs[0].hlg===!!inputs[1].hlg,
                'HLG needs a second BT.2020 HLG source. Comparing HDR directly with SDR would give misleading scores.');
            const preset=tapePlan(inputs.map(d=>d.hash),inputs.map(d=>d.times));
            if (preset) {
                self.onmessage=null;
                status('Verified Test Tape frame order · '+preset.pairs.length+' pairs');
                self.postMessage({report:await score(inputs,preset.pairs,undefined,undefined,preset.name)});
            } else self.postMessage({samples:inputs.map(d=>d.samples)});
        } else {
            self.onmessage=null;
            self.postMessage({report:await score(inputs,data.pairs,data.provenance,data.rectangle)});
        }
    } catch(e) {self.postMessage({error:String(e.message||'Scoring failed.').slice(0,220)});}
};
