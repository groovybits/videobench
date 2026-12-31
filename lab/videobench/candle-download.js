// Dedicated downloader. The only input is a pull for the fixed public record.
// No DOM, imports, storage, arbitrary URLs, request headers or request body.
const files=[
    {
        path:'Qwen/Qwen2.5-0.5B-Instruct/resolve/7ae557604adf67be50417f59c2c2f167def9a775/tokenizer.json',
        size:7031645
    },
    {
        path:'Qwen/Qwen2.5-0.5B-Instruct-GGUF/resolve/9217f5db79a29953eb74d5343926648285ec7e67/qwen2.5-0.5b-instruct-q4_k_m.gguf',
        size:491400032
    }
];
const model='qwen-05';
const hub='https://huggingface.co/';
let busy=false,stopped=false,index=0,n=0,reader;
function accepted(response,file) {
    if (response.type!=='cors' || response.status!==200 || !response.body) return false;
    const u=new URL(response.url);
    if (u.username || u.password || u.hash) return false;
    if (u.href===hub+file.path) return true;
    if (!response.redirected) return false;
    // The Hub can send the exact revision through its resolver cache, or
    // sign a temporary Xet object URL. Never persist or forward signed URLs.
    return (u.origin==='https://huggingface.co' &&
        u.pathname==='/api/resolve-cache/models/'+file.path.replace('/resolve/','/')) ||
        ((u.origin==='https://cas-bridge.xethub.hf.co' ||
            (file===files[1] && u.origin==='https://us.aws.cdn.hf.co')) &&
            /^\/xet-bridge-us\/[0-9a-f]{24}\/[0-9a-f]{64}$/.test(u.pathname));
}
function stop(state) {
    if (stopped) return;
    stopped=true;
    postMessage({state});
    close();
}
self.onmessage=async ({data})=>{
    if (data!==model || busy || stopped || !files[index] ||
        location.origin!=='https://ensomnia.net') return stop('untrusted');
    busy=true;
    try {
        const file=files[index];
        if (!reader) {
            const response=await fetch(hub+file.path,{method:'GET',mode:'cors',
                credentials:'omit',referrerPolicy:'no-referrer',cache:'no-store',redirect:'follow'});
            if (!accepted(response,file)) return stop('source');
            const length=response.headers.get('content-length');
            if (length!==null && length!==String(file.size)) return stop('untrusted');
            reader=response.body.getReader();
        }
        const {done,value}=await reader.read();
        if (stopped) return;
        if (done) {
            if (n!==file.size) return stop('untrusted');
            reader.releaseLock();
            reader=null;
            n=0;
            index++;
            postMessage({done:true});
            if (index===files.length) close();
        } else {
            if (!(value instanceof Uint8Array) || !value.byteLength ||
                value.byteLength>file.size-n) return stop('untrusted');
            n+=value.byteLength;
            postMessage({chunk:value},[value.buffer]);
        }
    } catch {stop('source');}
    finally {busy=false;}
};
