// SPDX-License-Identifier: LGPL-2.1-or-later
// A packet position is a file coordinate. Only a verified original PES
// mapping can take us from a recording to a picture in the current result.
// Audio meters use presentation time. An audio bin alongside a picture
// describes rendered sound, not the arrival time of an audio PES.
// Context is refreshed by the deck owner on every lookup; it is never
// persisted with a comparison or inferred from filenames.
const pictureContexts=new WeakMap();

// A complete presentation-order map identifies the picture displayed at PTS.
// The last picture has no proven end time, so only its exact PTS qualifies.
export function audioDiscontinuityPicture(pts,points) {
    if (!Number.isSafeInteger(pts) || pts<0 || pts>=2**33 || !points.length) return null;
    let picture=null, previous=-1;
    for (const [i,point] of points.entries()) {
        const time=point?.pts;
        if (!Number.isSafeInteger(time) || time<=previous || time>=2**33) return null;
        if (time<=pts) picture=i;
        previous=time;
    }
    return pts<=previous ? picture : null;
}
export function setPacketPictureContext(result,context,side='b') {
    if (!result || typeof result!=='object') return;
    let decks=pictureContexts.get(result);
    if (!decks && context) pictureContexts.set(result,decks={});
    if (decks) decks[side]=context;
}

function audioContext(track,sample,pid) {
    if(!pid || !track || !Number.isSafeInteger(sample?.timeUs)) return '';
    const at=sample.timeUs/1e6-track.start;
    if(!(at>=0 && at<track.duration && track.sampleRate>0 && track.binFrames>0)) return '';
    const index=Math.floor(at*track.sampleRate/track.binFrames);
    const values=track.channels?.slice(0,2).map(c=>c.rms?.[index]);
    if(!values?.length || !values.every(n=>Number.isFinite(n) && n>=0)) return '';
    const db=n=>n===0?'silent':(20*Math.log10(n)).toFixed(1)+' dBFS';
    return ' Audio PID '+pid+' · rendered RMS at '+(sample.timeUs/1e6).toFixed(3)+' s · '+values.map(db).join(' / ')+'.';
}

export function packetPictureClock(side,job,result) {
    if(!job?.data || job.selectedCopy) return null;
    const context=pictureContexts.get(result)?.[side];
    const browser=context?.clock && job.file===context.file &&
        (job.program==null || job.program===context.clock.program) &&
        (job.videoPID==null || job.videoPID===context.clock.pid) &&
        job.data.programs?.some(p=>p.program===context.clock.program &&
            p.streams.some(t=>t.kind==='video' && t.pid===context.clock.pid));
    const clock=browser?context.clock:job.clock;
    const videoPID=browser?clock.pid:job.videoPID, service=browser?clock.program:job.service;
    return (job.original || browser) && clock && clock.program===service &&
        clock.pid===videoPID && clock.head===(job.head??0) ? clock : null;
}

export function audioDiscontinuityFinding(side,job,result) {
    const program=job?.data?.programs?.find(p=>p.program===job.program);
    if (!program?.streams.some(t=>t.kind==='audio' && job.byPID.get(t.pid)?.discontinuities)) return null;
    const unavailable={text:'Audio discontinuity · Picture unavailable. Seeking requires a verified link between audio and picture timestamps.'};
    const context=pictureContexts.get(result)?.[side], clock=packetPictureClock(side,job,result);
    const event=context?.audioDiscontinuity;
    if (!clock || context?.clock!==clock || clock.program!==program.program || !event ||
        !program.streams.some(t=>t.kind==='audio' && t.pid===event.pid) ||
        !job.byPID.get(event.pid)?.discontinuities) return unavailable;
    const text='Audio discontinuity flag · Program '+clock.program+' · PID '+event.pid+' · Packet '+event.packet;
    if (event.pts===null) return {text:text+' · Audio PTS unavailable. The event has no verified presentation time for seeking.'};
    const i=side==='a'?0:1;
    const points=result.sequences[i].map(sample=>clock.locate(sample,result.metadata?.[i]));
    const picture=audioDiscontinuityPicture(event.pts,points);
    const field=i?'candidate':'reference';
    const pair=picture===null?-1:result.pairs.findIndex(pair=>pair[field]===picture);
    const unique=pair>=0 && result.pairs.findLastIndex(pair=>pair[field]===picture)===pair;
    const reason=picture===null?' · No verified picture at this audio timestamp.':
        unique?'':' · This picture has no unique match in the current comparison.';
    return {text:text+' · PTS '+event.pts+' (90 kHz)'+reason,
        pid:event.pid,packet:event.packet,pair:unique?pair:null};
}

export function nearestPacketPicture(points,packet,bin,count,bins) {
    let nearest=null, distance=Infinity;
    // Include unpaired samples. Silently stepping past one to reach a
    // matched pair would point at the wrong picture. Two fields can also
    // refer to the same PES and make the nearest sample ambiguous.
    for(const [i,point] of points.entries()) {
        if(!point || point.packet>=count || Math.floor(point.packet*bins/count)!==bin) continue;
        const delta=Math.abs(point.packet-packet);
        if(delta<distance) {
            distance=delta;
            nearest={i,point,tied:false};
        } else if(delta===distance) nearest.tied=true;
    }
    return nearest;
}

function nearby(event,job,result) {
    const clock=packetPictureClock(event.side,job,result);
    const side=event.side==='a'?0:1;
    const samples=result?.sequences?.[side];
    if(job.selectedCopy) return 'No verified picture map for the selected video copy.';
    if(!samples?.length) return 'No verified picture map. Compare the selected video to locate pictures.';
    if(!clock) return 'No verified picture map for the current selection.';
    if(event.pid!==clock.pid) return 'Outside the selected video PID.';
    const points=samples.map(sample=>clock.locate(sample,result.metadata?.[side]));
    const count=job.data.packets;
    const nearest=nearestPacketPicture(points,event.packet,event.bin,count,job.data.errors.length);
    if(!nearest) return 'No mapped picture in this interval.';
    // Graph bins can straddle the first or last verified PES start.
    if(!points.some(point=>point && point.packet<=event.packet) ||
       !points.some(point=>point && point.packet>=event.packet && point.packet<count))
        return 'Outside the verified picture range.';
    if(nearest.tied) return 'Several pictures are equally close.';
    const field=side?'candidate':'reference';
    const index=result.pairs.findIndex(pair=>pair[field]===nearest.i);
    const {packet,pts}=nearest.point;
    const label='Program '+clock.program+' · nearest mapped sample '+(nearest.i+1)+
        ' in this interval at packet '+packet+' · PTS '+pts+' (90 kHz).'+
        audioContext(result.audioTracks?.[side],samples[nearest.i],job.audioPID);
    if(index<0) return label+' Unpaired.';
    event.pair=index;
    return label+' Pair '+(index+1)+' gives context only.';
}

// Like the packet map, count packets from zero after any excluded leading
// bytes. Offsets refer to the scanned file, which may be a selected copy.
export function packetFinding(side,job,result,kind='mux') {
    const data=job?.data;
    if(!data || (side!=='a' && side!=='b')) return null;
    const head=job.head??0;
    const copyNote=job.selectedCopy?' Byte offset is relative to the selected video copy.':'';
    if(kind==='tail') {
        if(!data.tail_bytes) return null;
        const packet=data.packets, byte=head+packet*188, pid=data.tailPID;
        const label=pid==null?'PID unavailable':'PID '+pid;
        return {side,kind,packet,byte,pid,bin:null,pair:null,
            text:'Partial packet '+packet+' · byte '+byte+' · '+label+'. Excluded from picture links.'+copyNote};
    }
    if(kind!=='mux') return null;
    const peak=Math.max(...data.errors);
    if(!peak) return null;
    const bin=data.errors.indexOf(peak), hit=data.firstFaults[bin];
    if(!hit) return null;
    const byte=head+hit.packet*188;
    const event={side,kind:hit.kind,pid:hit.pid,packet:hit.packet,byte,bin,pair:null};
    const fault=hit.kind==='cc'?'continuity counter expected '+hit.expected+', saw '+hit.observed:
        hit.kind==='tei'?'transport error flag set':hit.kind==='crc'?'table CRC failed':'malformed data';
    event.text='First detection here at packet '+hit.packet+' · byte '+byte+' · PID '+hit.pid+
        ' · '+fault+'. '+nearby(event,job,result)+copyNote;
    return event;
}
