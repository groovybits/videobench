// SPDX-License-Identifier: LGPL-2.1-or-later
// Private A-to-B handoff. The operator owns the native encode and deck state.
import {readTrack} from './avc-clock.js?v=studio1815';
import {copiedVideoClock,readTransportAAC} from '../transport-picture.js?v=studio1815';

async function writeTransport(file,signal) {
    const worker=new Worker(new URL('./transport-output.js?v=e178b0de-studio1815',import.meta.url),{type:'module'});
    let timer,abort;
    try {
        return await new Promise((resolve,reject)=>{
            const fail=message=>reject(Error(message));
            abort=()=>reject(signal.reason);
            signal.addEventListener('abort',abort,{once:true});
            timer=setTimeout(()=>fail('Transport export timed out.'),30000);
            worker.onerror=worker.onmessageerror=()=>fail('The local transport writer is unavailable.');
            worker.onmessage=({data})=>{
                if (data?.error) return fail(data.error);
                const {bytes}=data ?? {};
                if (!(bytes instanceof ArrayBuffer) || !bytes.byteLength ||
                    bytes.byteLength>96*1048576 || bytes.byteLength%188)
                    return fail('The transport stream is incomplete.');
                resolve(new File([bytes],file.name.replace(/\.mp4$/i,'.ts'),{type:'video/mp2t'}));
            };
            worker.postMessage({file,withSound:true,videoCodec:'H.264'});
        });
    } finally {
        clearTimeout(timer);
        signal.removeEventListener('abort',abort);
        worker.terminate();
    }
}

// Prepare the exact TS File for the receiver. Neither verification callback
// may attach it to a deck. Invoke the guarded commit once, synchronously.
export async function preparePrivateAppleTSB({movie,receipt,hls=false,signal,isCurrent,prepareDelivery,verifyStart}) {
    function guard() {
        signal.throwIfAborted();
        if (!isCurrent()) throw Error('The decks changed. Your new selection was kept.');
    }
    guard();
    if (!(movie instanceof File) || movie.type!=='video/mp4' || !/\.mp4$/i.test(movie.name) ||
        movie.size!==receipt?.bytes || movie.size<16 || movie.size>64*1048576 ||
        receipt.hasAudio!==true || ![44100,48000].includes(receipt.audioSampleRate) ||
        ![1,2].includes(receipt.audioChannels))
        throw Error('Expected a verified native H.264 MP4 with AAC. B is unchanged.');
    const track=await readTrack(movie,signal);
    guard();
    if (track.turn || track.rows.length!==receipt.frames ||
        track.config.codedWidth!==receipt.width || track.config.codedHeight!==receipt.height)
        throw Error('The native H.264 picture receipt differs from the MP4. B is unchanged.');
    let file=await writeTransport(movie,signal);
    guard();
    if (!await copiedVideoClock(file,movie,track,signal))
        throw Error('H.264 samples or timing changed during transport. B is unchanged.');
    guard();
    const audio=await readTransportAAC(file,101,256,signal,{pid:257});
    guard();
    if (audio.hz!==receipt.audioSampleRate || audio.channels!==receipt.audioChannels)
        throw Error('The transport AAC format differs from the native receipt. B is unchanged.');
    let archive;
    if (hls) {
        const {localHlsDelivery}=await import('../hls-local.js');
        guard();
        const {nativeAudioLead}=await import('../quick-encode.js');
        const nativeLead=await nativeAudioLead(movie,signal,audio.hz);
        guard();
        const data=new Uint8Array(await file.arrayBuffer());
        guard();
        // The original TS was checked against the movie. Only offer a ZIP
        // when the ordered segment cuts account for exactly these bytes.
        archive=localHlsDelivery(data,{frames:receipt.frames,videoSeconds:receipt.videoEndUs/1e6,
            copiedAudio:true,nativeLead,audioHz:audio.hz,audioPackets:audio.sizes.length},file.name);
        file=archive.file;
    }
    const install=await prepareDelivery('b',file,true,signal);
    guard();
    await verifyStart(file,{signal,verifyStart:receipt});
    guard();
    let committed=false;
    return commit=>{
        guard();
        if (committed) throw Error('The transport copy was already committed.');
        committed=true;
        return commit(file,install,archive);
    };
}
