const pins={read:'f138bb76fc69c9ed0709aa58d58b58249948789beb054b85c8ea041999e6230c',hevc:'29907ff9a0c5105203adff99f011cd70539f308190d74ba2694958c1193d4b7d',av1:'21490cfb2c65e9e7d7d69a11da0b526784fd17a83bf1eca9e677cabdb5cd4a65'};
export async function reactor(kind){
    if(!Object.hasOwn(pins,kind)) throw Error('Unknown codec module');
    const url=new URL('./soft-'+kind+'.wasm',import.meta.url);
    const response=await fetch(url,{mode:'same-origin',credentials:'omit',redirect:'error'});
    if(!response.ok) throw Error('Local codec unavailable');
    const bytes=await response.arrayBuffer();
    const hash=new Uint8Array(await crypto.subtle.digest('SHA-256',bytes));
    if(Array.from(hash,n=>n.toString(16).padStart(2,'0')).join('')!==pins[kind]) throw Error('Wrong codec module');
    const module=await WebAssembly.compile(bytes);
    const view=()=>new DataView(e.memory.buffer);
    const wasi={
        environ_get:()=>0,
        environ_sizes_get(a,b){view().setUint32(a,0,true);view().setUint32(b,0,true);return 0;},
        fd_write(fd,ptr,len,out){
            if(fd!==1&&fd!==2) return 8;
            const v=view(); let bytes=0;
            for(let i=0;i<len;i++) bytes+=v.getUint32(ptr+8*i+4,true);
            v.setUint32(out,bytes,true);
            return 0;
        },
        proc_exit(code){throw Error('Local codec exited ('+code+')');}
    };
    for(const {name} of WebAssembly.Module.imports(module)) wasi[name]??=()=>8;
    const e=new WebAssembly.Instance(module,{wasi_snapshot_preview1:wasi}).exports;
    e._initialize();
    return e;
}

