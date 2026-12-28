// SPDX-License-Identifier: LGPL-2.1-or-later
// Modified 2026-12-28 for larger local transport exports.
// Independent local file job. The parent owns cancellation and destroys the
// worker. The reactor cannot read a URL or access a host filesystem.
import {createPacketMeter} from '../transport-picture.js?v=studio1813';

const MiB=1024*1024;
const expected='e178b0dede3fe35baa5c10a2b05c4d326dc9f5c669106c27379b4de46100ee0b';

async function remux(file,withSound,videoCodec) {
    if (!['H.264','HEVC'].includes(videoCodec) || typeof withSound!=='boolean')
        throw Error('Choose a verified H.264 or HEVC copy.');
    if (!(file instanceof File) || file.type!=='video/mp4' || file.size<16 || file.size>64*MiB)
        throw Error('Choose an H.264 or HEVC MP4 copy up to 64 MiB.');
    const response=await fetch(new URL('./transport.wasm?v=e178b0de',import.meta.url),{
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
    // Read into the reserved region incrementally. A second full-size
    // ArrayBuffer can otherwise survive throughout FFmpeg's output allocation.
    const target=new Uint8Array(e.memory.buffer,ptr,file.size);
    for(let start=0;start<file.size;start+=MiB) {
        const end=Math.min(file.size,start+MiB);
        const chunk=new Uint8Array(await file.slice(start,end).arrayBuffer());
        if (chunk.byteLength!==end-start) throw Error('Incomplete MP4 read. Keep the original and retry.');
        target.set(chunk,start);
    }
    const size=e.convert();
    if (size===-2) throw Error('Transport track or memory limit reached. Try a shorter copy with one AAC track.');
    if (size===-3) throw Error('Transport output exceeds its buffer. Try a shorter copy.');
    const start=e.result();
    if (!start || size<=0 || size>96*MiB || size%188 || start+size>e.memory.buffer.byteLength)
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
