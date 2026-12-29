// Same-origin worker for a fixed, versioned binary. Never receives a media file.
(async()=>{
    try {
        if (self.location.hostname!=='127.0.0.1' &&
            !(self.location.origin==='https://ensomnia.net' &&
              self.location.pathname.startsWith('/lab/videobench/') &&
              self.location.pathname.endsWith('/file-ts/load-module.js'))) throw Error();
        const url = new URL('./pump.wasm',self.location.href);
        const response = await fetch(url,{credentials:'omit',mode:'same-origin',redirect:'error',referrerPolicy:'no-referrer'});
        if (response.status!==200 || response.headers.get('Content-Type')?.split(';')[0].trim()!=='application/wasm') throw Error();
        const input = response.body.getReader(), buffer = new Uint8Array(762428);
        let n=0;
        for(;;){
            const {value,done}=await input.read();
            if(done)break;
            if(value.byteLength>buffer.length-n)throw Error();
            buffer.set(value,n);
            n+=value.byteLength;
        }
        if(n!==buffer.length)throw Error();
        self.postMessage(buffer.buffer,[buffer.buffer]);
    } catch {
        self.postMessage(null);
    }
})();
