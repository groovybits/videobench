// SPDX-License-Identifier: LGPL-2.1-or-later
// Independent local file job. The parent owns cancellation and destroys the
// worker. The reactor cannot read a URL or access a host filesystem.
import {createPacketMeter} from '../transport-picture.js?v=studio1812';

const MiB=1024*1024;
const expected='b347b7a2558edfb3ff586dcd128779aa5e1f0aa6afb6ee4b7093e5963b3a9d06';

async function remux(file,withSound,videoCodec) {
    if (!['H.264','HEVC'].includes(videoCodec) || typeof withSound!=='boolean')
        throw Error('Choose a verified H.264 or HEVC copy.');
    if (!(file instanceof File) || file.type!=='video/mp4' || file.size<16 || file.size>32*MiB)
        throw Error('Choose an H.264 or HEVC MP4 copy up to 32 MiB.');
    const response=await fetch(new URL('./transport.wasm?v=b347b7a2',import.meta.url),{
        mode:'same-origin',credentials:'omit',redirect:'error',referrerPolicy:'no-referrer'
    });
    if (!response.ok) throw Error('Local transport module unavailable. Reopen the player.');
    const binary=await response.arrayBuffer();
    const hash=await crypto.subtle.digest('SHA-256',binary);
    if (Array.from(new Uint8Array(hash),x=>x.toString(16).padStart(2,'0')).join('')!==expected)
        throw Error('Transport module version mismatch. Reload the player.');
    const mod=await WebAssembly.compile(binary);
    if (WebAssembly.Module.imports(mod).length) throw Error('Unexpected transport module.');
    const e=new WebAssembly.Instance(mod).exports;
    e._initialize();
    const ptr=e.reserve(file.size);
    if (!ptr) throw Error('Insufficient memory. Try a shorter copy.');
    const source=await file.arrayBuffer();
    new Uint8Array(e.memory.buffer,ptr,file.size).set(new Uint8Array(source));
    const size=e.convert();
    if (size===-2) throw Error('Transport track or memory limit reached. Try a shorter copy with one AAC track.');
    if (size===-3) throw Error('Transport output exceeds its buffer. Try a shorter copy.');
    const start=e.result();
    if (!start || size<=0 || size>48*MiB || size%188 || start+size>e.memory.buffer.byteLength)
        throw Error('Cannot transport this MP4. Use a complete H.264 or HEVC copy with optional AAC.');
    // Reacquire memory after FFmpeg allocations. Inspect the actual output.
    const data=new Uint8Array(e.memory.buffer,start,size);
    const meter=createPacketMeter(size);
    for (let n=0;n<size;n+=65536) meter.push(data.subarray(n,n+65536));
    const {programs,packets,cc,errors,tail_bytes}=meter.finish();
    const [p]=programs;
    if (packets*188!==size || cc || tail_bytes || errors.some(Boolean) || programs.length!==1 ||
        p.program!==101 || p.pmt!==4096 || p.pcr!==256 || p.streams.length!==(withSound?2:1) ||
        !p.streams.some(s=>s.pid===256 && s.kind==='video' && s.codec===videoCodec) ||
        (withSound && !p.streams.some(s=>s.pid===257 && s.kind==='audio' && s.codec==='AAC')))
        throw Error('Program, audio or packet checks failed. No transport copy was saved.');
    return data.slice().buffer;
}
self.onmessage=async({data})=>{
    try {
        const bytes=await remux(data.file,data.withSound,data.videoCodec);
        self.postMessage({bytes},[bytes]);
    } catch (error) {
        const message=error.constructor===Error ? error.message : 'Could not prepare this stream locally. Try a shorter copy.';
        self.postMessage({error:message});
    }
};
