// SPDX-License-Identifier: LGPL-2.1-or-later
// This worker handles one pair of completed local files. No video is sent out.
import {readTrack,decodeWindow,paint} from './avc-clock.js?v=beta10';
import {checkScoringFile} from '../quick-encode.js?v=direct1';
import {thumbnail} from './framealign.js?v=beta10';
import {createScorer} from './vmaf-wasm.js?v=direct1';

const width=1920, height=1080, area=width*height;
const layout=[{offset:0,stride:width},{offset:area,stride:width/2},{offset:area*5/4,stride:width/2}];
const hex=bytes=>Array.from(new Uint8Array(bytes),b=>b.toString(16).padStart(2,'0')).join('');
const digest=async bytes=>hex(await crypto.subtle.digest('SHA-256',bytes));
const status=message=>self.postMessage({status:message});
const check=(yes,msg)=>{if(!yes)throw Error(msg);};
const moduleHash='07aeb1ac6502d69c5c987e2bff83d40a248798271c2faedd0dc9a43a6870b920';

async function loadScorer() {
    const response=await fetch(new URL('./vmaf.wasm',import.meta.url),{
        mode:'same-origin',credentials:'omit',redirect:'error',referrerPolicy:'no-referrer',cache:'no-cache'
    });
    check(response.ok,'The local scoring engine is unavailable.');
    const bytes=await response.arrayBuffer();
    check(await digest(bytes)===moduleHash,'VMAF version mismatch. Refresh the player and try again.');
    return createScorer(bytes,width,height);
}

function checkFrame(frame) {
    const c=frame.colorSpace;
    check(frame.visibleRect?.width===width && frame.visibleRect?.height===height &&
        frame.displayWidth===width && frame.displayHeight===height && frame.format==='I420',
        'Use progressive 1080p AVC with 8-bit 4:2:0. This decoder must return I420.');
    check(c.fullRange===false && ['primaries','transfer','matrix'].every(k=>c[k]==='bt709'),
        'VMAF needs limited-range BT.709 SDR video on both decks.');
}

async function read(file) {
    let track;
    try {track=await readTrack(file);} catch {throw Error('Choose a self-contained H.264 MP4 with one video track.');}
    const {rows,config}=track;
    check(!track.turn && config.codedWidth===width && config.codedHeight===height,
        'Choose a landscape 1920 × 1080 video without rotation.');
    check(rows.length>0 && rows.length<=64,'This VMAF profile supports 1–64 pictures per file.');
    const times=rows.map(r=>r.us).sort((a,b)=>a-b);
    check(times[0]===0 && times.at(-1)<60000000 && times.every((v,i)=>!i || v-times[i-1]>=33332),
        'Use a clip at 30 fps or less with distinct presentation times.');
    await checkScoringFile(file,track);
    config.hardwareAcceleration='prefer-software';
    check((await VideoDecoder.isConfigSupported(config)).supported,'This browser cannot decode the selected AVC profile.');
    const ctx=new OffscreenCanvas(32,32).getContext('2d',{alpha:false,willReadFrequently:true});
    check(ctx,'Cannot prepare picture fingerprints.');
    const {result}=await decodeWindow(file,track,0,times.at(-1)+1,frame=>{
        checkFrame(frame);
        paint(ctx,frame,0);
        return {thumbnail:thumbnail(ctx.getImageData(0,0,32,32)),timeUs:frame.timestamp};
    });
    check(result.length===times.length && result.every((r,i)=>r.timeUs===times[i]),'The first decode was incomplete.');
    return {file,track,times,samples:result};
}

// On the second pass decode prediction dependencies in order. Ask for the
// next selected frame only when both decks can advance. No canvas conversions.
async function* pictures({file,track,times},ids) {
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
                    checkFrame(frame);
                    check(frame.timestamp===times[out],'Presentation order changed during scoring.');
                    if(out===ids[selected]) {
                        const rect=frame.visibleRect;
                        const actual=await frame.copyTo(buffer,{rect,layout});
                        check(actual.length===3 && actual.every((p,i)=>p.offset===layout[i].offset &&
                            p.stride===layout[i].stride),'Could not read the original YUV planes.');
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
    const scorer=await loadScorer();
    const streams=decks.map((d,i)=>pictures(d,pairs.map(p=>p[i])));
    try {
        for(let i=0;i<pairs.length;i++) {
            status('Scoring pair '+(i+1)+' of '+pairs.length+'…');
            const [a,b]=await Promise.all(streams.map(s=>s.next()));
            check(!a.done && !b.done,'An input ended before its last match.');
            scorer.add(a.value,b.value);
        }
        check((await Promise.all(streams.map(s=>s.next()))).every(step=>step.done),'Unexpected extra output.');
    } finally {await Promise.all(streams.map(s=>s.return()));}
    const frames=scorer.finish();
    check(frames.length===pairs.length,'Incomplete VMAF result.');
    return {version:'3.2.1',engine:'videobench-web-vmaf/1',frames,source_sha256:hashes,
        models:{neg:'vmaf_v0.6.1neg',v1:'vmaf_v1.0.16_3d0h',legacy:'vmaf_v0.6.1'},vmaf_alias:'neg',
        alignment:{reference_count:counts[0],candidate_count:counts[1],pairs}};
}

let inputs;
self.onmessage=async ({data})=>{
    try {
        if (data.files && !inputs) {
            check(self.VideoDecoder && self.OffscreenCanvas,'This browser needs WebCodecs and OffscreenCanvas for VMAF.');
            inputs=[];
            for(const [i,file] of data.files.entries()) {
                status('Checking deck '+'AB'[i]+'…');
                try {inputs.push(await read(file));}
                catch(e) {throw Error('Deck '+'AB'[i]+' · '+e.message);}
            }
            self.postMessage({samples:inputs.map(d=>d.samples)});
        } else {
            self.onmessage=null;
            self.postMessage({report:await score(inputs,data.pairs)});
        }
    } catch(e) {self.postMessage({error:String(e.message||'Scoring failed.').slice(0,220)});}
};
