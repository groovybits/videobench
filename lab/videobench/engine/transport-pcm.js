// SPDX-License-Identifier: LGPL-2.1-or-later

const monitorCodecs=new Set(['MPEG-1 audio','MPEG-2 audio','AC-3']);
export const canMonitorTransport=(video,codec)=>codec==='AAC' || (video==='MPEG-2' && monitorCodecs.has(codec));

const wrapUs=2**33*1e6/90000;
const validPID=pid=>Number.isInteger(pid) && pid>=16 && pid<8191;
const rates=new Set([16000,22050,24000,32000,44100,48000]);
const maxBytes=64*1024*1024;

function check(ok,message) {
    if (!ok) throw Error(message);
}

// The verified adapter must bind the program and both PIDs, require MPEG-2
// video and decode only MP2 or AC-3. The PCM clock stays on the picture origin
// so existing seek, loop and rate controls can use it like the AAC preview.
export function transportPCM(e,options) {
    return transportMonitorPCM(e,options).wave;
}

export function transportMonitorPCM(e,{size,program,videoPID,audioPID,originUs,startUs,endUs}) {
    check(Number.isInteger(size) && size>0 && size<=256*1024*1024 &&
        Number.isInteger(program) && program>0 && program<=65535 &&
        validPID(videoPID) && validPID(audioPID) && videoPID!==audioPID,
        'Invalid program or audio PID.');
    check([originUs,startUs,endUs].every(Number.isSafeInteger) &&
        startUs>=0 && endUs>startUs && endUs<=300e6,'The picture clock is outside the audio monitoring limit.');
    check(['open','next','time_us','rate','channels','samples','close'].every(
        name=>typeof e['monitor_'+name]==='function'),'The verified decoder lacks MP2 and AC-3 monitoring.');
    try {
        check(e.monitor_open(size,program,videoPID,audioPID)===0,
            'Could not open the selected MP2 or AC-3 PID for monitoring.');
        let wave,rate,channels,sourceChannels,stride,endFrame,startFrame,previousEnd=-Infinity,written=0;
        for (let chunks=0;;chunks++) {
            const offset=e.monitor_next();
            check(Number.isInteger(offset) && offset>=0,'The selected audio PID could not be decoded.');
            if (!offset) break;
            check(chunks<65536,'The audio monitoring chunk limit was reached.');
            const hz=e.monitor_rate(), n=e.monitor_channels(), frames=e.monitor_samples();
            // Older decoders only return PCM matching the mono or stereo source.
            const source=typeof e.monitor_source_channels==='function' ? e.monitor_source_channels() : n;
            const bytes=frames*n*2, memory=e.memory.buffer;
            check(rates.has(hz) && (n===1 || n===2) && Number.isInteger(frames) &&
                frames>0 && frames<=8192 && offset+bytes<=memory.byteLength,
                'Expected mono or stereo MP2 or AC-3 PCM within decoder bounds.');
            check(source===n || (source===6 && n===2),'Unsupported audio source channel count.');
            if (!wave) {
                rate=hz;channels=n;sourceChannels=source;stride=n*2;
                startFrame=Math.floor(startUs*rate/1e6);
                endFrame=Math.ceil(endUs*rate/1e6);
                check(44+endFrame*stride<=maxBytes,'The audio monitoring memory limit was reached.');
                wave=new Uint8Array(44+endFrame*stride);
            }
            check(rate===hz && channels===n && sourceChannels===source,'Audio rate or channel count changed.');
            const time=e.monitor_time_us();
            check(Number.isFinite(time) && Math.abs(time)<=Number.MAX_SAFE_INTEGER,
                'Audio presentation time is missing or invalid.');
            const delta=time-originUs;
            let frame=Math.round((delta-Math.round(delta/wrapUs)*wrapUs)*rate/1e6);
            check(frame>=previousEnd-1,'Audio presentation times overlap or move backwards.');
            frame=Math.max(frame,previousEnd);
            previousEnd=frame+frames;
            if (frame>=endFrame) break;
            const from=Math.max(startFrame,frame), to=Math.min(endFrame,previousEnd);
            if (to<=from) continue;
            wave.set(new Uint8Array(memory,offset+(from-frame)*stride,(to-from)*stride),44+from*stride);
            written=to;
            if (written===endFrame) break;
        }
        check(written>0,'The selected audio PID has no PCM on the picture clock.');
        const dataBytes=written*stride;
        const header=new DataView(wave.buffer);
        wave.set([82,73,70,70],0); // RIFF
        wave.set([87,65,86,69,102,109,116,32],8); // WAVE and fmt chunk
        wave.set([100,97,116,97],36); // data
        for (const [offset,value] of [[4,36+dataBytes],[16,16],[24,rate],[28,rate*stride],[40,dataBytes]])
            header.setUint32(offset,value,true);
        for (const [offset,value] of [[20,1],[22,channels],[32,stride],[34,16]])
            header.setUint16(offset,value,true);
        return {wave:new Blob([wave.subarray(0,44+dataBytes)],{type:'audio/wav'}),sourceChannels};
    } finally {
        e.monitor_close();
    }
}

export function readTransportPCM(program,choice,info,startUs,signal) {
    signal.throwIfAborted();
    return new Promise((resolve,reject)=>{
        const worker=new Worker(new URL('./quality-worker.js?v=studio1815',import.meta.url),{type:'module'});
        function finish(error,preview) {
            clearTimeout(timer);
            signal.removeEventListener('abort',abort);
            worker.onmessage=worker.onerror=worker.onmessageerror=null;
            worker.terminate();
            if (error) reject(error);
            else resolve(preview);
        }
        const abort=()=>finish(signal.reason ?? new DOMException('Audio monitoring cancelled.','AbortError'));
        const failed=()=>finish(Error('The local audio decoder stopped.'));
        const timer=setTimeout(()=>finish(Error('The local audio decoder timed out.')),10000);
        signal.addEventListener('abort',abort,{once:true});
        worker.onerror=worker.onmessageerror=failed;
        worker.onmessage=({data})=>{
            const {wave,sourceChannels}=data ?? {};
            if (wave instanceof Blob && wave.type==='audio/wav' &&
                wave.size>44 && wave.size<=maxBytes &&
                (sourceChannels===1 || sourceChannels===2 || (sourceChannels===6 && choice.codec==='AC-3')))
                finish(null,{wave,sourceChannels});
            else finish(Error(data?.error || 'The local audio decoder returned no PCM.'));
        };
        try {
            worker.postMessage({monitorFile:program.file,monitor:{
                program:program.program,videoPID:program.pid,audioPID:choice.pid,
                originUs:info.originUs,startUs,endUs:Math.round(info.duration*1e6)
            }});
        } catch { failed(); }
    });
}
