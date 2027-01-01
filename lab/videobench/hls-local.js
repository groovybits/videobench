// SPDX-License-Identifier: LGPL-2.1-or-later
// Modified 2026-12-28 for larger local transport exports.
// For the checked in-memory, single-service AVC writer only. No playlist
// input, fetch, directory lookup or external file is accepted by this UI.
import {packHls} from './hls-zip.js';

const stride=188, hz=90000;
function requireShape(ok) {
    if (!ok) throw Error('The stream cannot be split safely. Keep the original TS.');
}
function payload(packet) {
    requireShape(packet.length===stride && packet[0]===0x47 && !(packet[1]&128) &&
        !(packet[3]&192) && (packet[3]&16));
    const start=packet[3]&32?5+packet[4]:4;
    requireShape(start<stride);
    return packet.subarray(start);
}
function pts(pes,id) {
    // The local writer emits PTS-only progressive pictures and AAC.
    requireShape(pes.length>=14 && !pes[0] && !pes[1] && pes[2]===1 && pes[3]===id &&
        (pes[7]&192)===128 && pes[8]>=5 && (pes[9]&241)===33 && (pes[11]&1) && (pes[13]&1));
    return (pes[9]&14)*536870912+pes[10]*4194304+(pes[11]>>1)*32768+pes[12]*128+(pes[13]>>1);
}
function isStart(block) { return !!(block[1]&64); }
function pid(block) { return (block[1]&31)*256+block[2]; }

function verifyIDR(data,start) {
    // Require in-band parameter sets followed by an IDR as the first
    // video slice. Limit lookahead and never treat a flag alone as proof.
    let zeroes=0,header=false,sps=false,pps=false;
    for (let i=start;i<Math.min(data.length,start+stride*384);i+=stride) {
        const block=data.subarray(i,i+stride);
        if (pid(block)!==256 || (i>start && isStart(block))) break;
        const bytes=payload(block);
        for (let j=i===start?9+bytes[8]:0;j<bytes.length;j++) {
            const byte=bytes[j];
            if (header) {
                const type=byte&31;
                if (type===7) sps=true;
                if (type===8) pps=true;
                if (type>=1 && type<=5) return type===5 && sps && pps;
                header=false;
            } else if (byte===1 && zeroes>=2) header=true;
            zeroes=byte===0?zeroes+1:0;
        }
    }
    return false;
}

// Check the actual TS before offering a ZIP. The save action runs the
// same checks again, so preflight never grants permission to skip them.
export function inspectLocalHls(data,track) {
    requireShape(data instanceof Uint8Array && data.length && data.length<=96*1048576 &&
        data.length%stride===0 && track.frames>=2 && track.frames<=3600 && track.videoSeconds>0);
    const block=at=>data.subarray(at,at+stride);
    const keys=[],times=[],audio=[];
    let video=0,sound=0,first,prior;
    for(let i=0;i<data.length;i+=stride) {
        const packet=block(i), id=pid(packet), pes=payload(packet);
        requireShape([0,17,4096,256,257].includes(id));
        if(!isStart(packet))continue;
        if(id===257) {
            const t=pts(pes,192);
            requireShape(!audio.length || Math.abs((t-audio.at(-1))*track.audioHz/hz-1024)<=1);
            audio.push(t);
            sound++;
        } else if(id===256) {
            const t=pts(pes,224);
            if(video===0) first=t;
            else requireShape(t>prior);
            prior=t;
            video++;
            if(!(packet[3]&32 && packet[4] && packet[5]&64)) continue;
            requireShape(i>=2*stride && verifyIDR(data,i));
            // Only cut immediately before a PAT and PMT, retaining the
            // writer's optional preceding SDT and all packet counters.
            let start=i-2*stride;
            const pat=block(start),pmt=block(start+stride);
            requireShape(isStart(pat) && pid(pat)===0 && isStart(pmt) && pid(pmt)===4096);
            if(start>=stride && pid(block(start-stride))===17)start-=stride;
            // Native AAC can begin before the first picture. A verified movie
            // edit must agree with the TS lead. Keep both table sets and all
            // preroll samples, and time the first segment from its first AAC.
            let lead=0;
            if (!keys.length && start && track.nativeLead) {
                requireShape(video===1 && Number.isSafeInteger(track.nativeLead) &&
                    track.nativeLead>0 && track.nativeLead<=4096 && [44100,48000].includes(track.audioHz) &&
                    track.copiedAudio && sound>0 && sound<=4 && start>=4*stride);
                lead=first-audio[0];
                requireShape(lead>0 && Math.abs(lead-track.nativeLead*hz/track.audioHz)<=1 &&
                    audio.at(-1)<first && [17,0,4096].every((id,k)=>pid(block(k*stride))===id && isStart(block(k*stride))));
                for (let j=3*stride;j<start;j+=stride)
                    requireShape(pid(block(j))===257 && (j!==3*stride || isStart(block(j))));
                start=0;
            }
            requireShape((keys.length || (start===0 && first===t)) && keys.length<256);
            keys.push({offset:start,audio:lead?0:sound});
            times.push(t-first-lead);
        }
    }
    requireShape(video===track.frames && sound===(track.copiedAudio?track.audioPackets:0));
    // A short VOD clip can have just one segment. Use the duration of
    // the verified MP4 video track, including its final picture.
    requireShape(keys.length>0);
    const end=Math.round(hz*track.videoSeconds);
    requireShape(Number.isSafeInteger(end) && end>prior-first && end<=120*hz+1);
    times.push(end);
    keys.push({offset:data.length,audio:sound});
    const durations=times.slice(1).map((t,i)=>t-times[i]);
    const parts=durations.map((ticks,i)=>{
        const key=keys[i],next=keys[i+1];
        requireShape(ticks>0 && next.offset>key.offset);
        if(sound) {
            requireShape(next.audio>key.audio);
            const one=hz*1024/track.audioHz;
            requireShape(Math.abs(audio[key.audio]-first-times[i])<=one+1);
            const gap=times[i+1]-(audio[next.audio-1]+one-first);
            // Only the final segment compares with the verified picture end.
            // Earlier boundaries and unknown clocks retain the general error.
            if(i===durations.length-1 && [32000,44100,48000].includes(track.audioHz) && gap>one+1)
                throw Error('HLS ZIP unavailable. The AAC packets end about '+Math.round(gap*1000/hz)+
                    ' ms before the video. Use Save TS to keep this stream.');
            requireShape(Math.abs(gap)<=one+1);
        }
        return data.subarray(key.offset,next.offset);
    });
    return {durations,parts};
}

export function localHls(data,track) {
    const {durations,parts}=inspectLocalHls(data,track);
    const lines=['#EXTM3U','#EXT-X-VERSION:6','#EXT-X-PLAYLIST-TYPE:VOD',
        '#EXT-X-TARGETDURATION:'+Math.ceil(Math.max(...durations)/hz),'#EXT-X-MEDIA-SEQUENCE:0',
        '#EXT-X-INDEPENDENT-SEGMENTS'];
    for(const [index,ticks] of durations.entries()) {
        lines.push('#EXTINF:'+(ticks/hz).toFixed(6)+',','part-'+String(index).padStart(5,'0')+'.ts');
    }
    lines.push('#EXT-X-ENDLIST','');
    return {file:packHls(lines.join('\n'),parts),count:parts.length,parts};
}

// Both files are snapshots of the same checked cuts, in playlist order.
// Never accept an imported playlist or substitute the writer file on failure.
export function localHlsDelivery(data,track,name) {
    const {file,parts,count}=localHls(data,track);
    let offset=0;
    for (const part of parts) {
        requireShape(part.buffer===data.buffer && part.byteOffset===data.byteOffset+offset);
        offset+=part.length;
    }
    requireShape(offset===data.length);
    const stem=name.replace(/[.]ts$/i,'')+'-HLS';
    return {file:new File(parts,stem+'.ts',{type:'video/mp2t'}),
        zip:new File([file],stem+'.zip',{type:'application/zip'}),count};
}
