// One reactor instance per take. The caller terminates this worker on cancellation.
const expected='07b8b1417c9abf51d191fbc17c7d7adba70b6c4fbd62409c0400bf6dd2952ed4';
async function encode(file,kbps) {
    if (!(file instanceof File) || file.size<16 || file.size>64*1048576 || kbps!==2500)
        throw Error('Choose a local MP4 up to 64 MiB.');
    const response=await fetch(new URL('./mpeg2.wasm',import.meta.url),{
        mode:'same-origin',credentials:'omit',redirect:'error'
    });
    if (!response.ok) throw Error('Local mpeg2.wasm unavailable.');
    const bytes=await response.arrayBuffer();
    const digest=new Uint8Array(await crypto.subtle.digest('SHA-256',bytes));
    if (Array.from(digest,b=>b.toString(16).padStart(2,'0')).join('')!==expected)
        throw Error('Local mpeg2.wasm failed verification.');
    const module=await WebAssembly.compile(bytes);
    let api;
    const view=()=>new DataView(api.memory.buffer);
    // Empty environment, no filesystem or output descriptors.
    const wasi={
        environ_sizes_get(count,size) {
            view().setUint32(count,0,true);
            view().setUint32(size,0,true);
            return 0;
        },
        environ_get:()=>0,
        clock_time_get(id,precision,out) {
            view().setBigUint64(out,BigInt(Math.floor((id ? performance.now() : Date.now())*1e6)),true);
            return 0;
        },
        random_get(ptr,n) {
            crypto.getRandomValues(new Uint8Array(api.memory.buffer,ptr,n));
            return 0;
        },
        proc_exit(code) { throw Error('MPEG-2 reactor exited ('+code+').'); }
    };
    for (const entry of WebAssembly.Module.imports(module)) {
        if (entry.module!=='wasi_snapshot_preview1' || entry.kind!=='function')
            throw Error('Unexpected MPEG-2 module imports.');
        wasi[entry.name]??=()=>entry.name.startsWith('fd_')?8:52;
    }
    api=(await WebAssembly.instantiate(module,{wasi_snapshot_preview1:wasi})).exports;
    api._initialize();
    const input=api.reserve(file.size);
    if (!input) throw Error('Cannot allocate MPEG-2 input.');
    const source=await file.arrayBuffer();
    if (source.byteLength!==file.size) throw Error('Source changed.');
    new Uint8Array(api.memory.buffer,input,file.size).set(new Uint8Array(source));
    const length=api.convert(kbps);
    if (length<=0 || length%188 || length>96*1048576)
        throw Error('Conversion failed. Check the MP4 requirements and 96 MiB TS limit.');
    const output=api.result();
    if (!output) throw Error('No MPEG-2 output.');
    return new File([new Uint8Array(api.memory.buffer,output,length)],'VideoBench-MPEG2.ts',{type:'video/mp2t'});
}
self.onmessage=async({data})=>{
    try { self.postMessage({file:await encode(data.file,data.kbps)}); }
    catch(error) { self.postMessage({error:error.message || 'MPEG-2 conversion failed.'}); }
};
