// Separate record from the native CPU model. No automatic installation.
export const webChoice=Object.freeze({
    id:'qwen-05',label:'Qwen2.5 0.5B · Candle · local report questions',
    recordSha256:'3fa732a925f279ba81aed8ee01355a3b68798e6e7cee1c49f2b5143abd356a3f'
});
export const webReceipt=Object.freeze({
    state:'ready',engine:'candle',version:'0.11.1',platform:'wasm32-simd128',
    model:webChoice.id,recordSha256:webChoice.recordSha256,
    weightsSha256:'74a4da8c9fdbcd15bd1f6d01d621410d31c6fc00986f5eb687824e7b93d7a9db',
    tokenizerSha256:'c0382117ea329cdf097041132f6d735924b697924d6f6fc3945713e96ce87539'
});

export function webBridge($,cancel) {
    const panel=$('candle-local'),model=$('candle-weights'),tokenizer=$('candle-tokens');
    const status=$('candle-note');
    panel.hidden=false;
    const files=()=>[model.files[0],tokenizer.files[0]];
    function update(){
        cancel();
        status.textContent=files().every(Boolean)?'Files selected. Ask about the whole report or a single reading.':
            'Choose both local files. The analyzer works without a model.';
    }
    for(const input of [model,tokenizer]){
        input.onchange=update;
        input.onclick=()=>{input.value='';update();};
    }
    function clear(){model.value=tokenizer.value='';update();}
    $('candle-clear').onclick=clear;
    window.addEventListener('pagehide',clear);
    update();
    let active;
    function stop(run,state='unavailable'){
        if (!run || active!==run) return;
        active=null;
        run.signal.removeEventListener('abort',run.abort);
        run.worker.terminate();
        run.resolve?.({state});
    }
    function inspect({model,recordSha256},signal) {
        stop(active);
        if (signal.aborted || model!==webChoice.id || recordSha256!==webChoice.recordSha256)
            return {state:'unavailable'};
        if (!globalThis.Worker || !globalThis.WebAssembly || !globalThis.crypto?.subtle || !crypto.randomUUID)
            return {state:'incompatible'};
        const [weights,tokens]=files();
        if (!weights || !tokens) return {state:'absent'};
        if (!weights.size || !tokens.size) return {state:'unreadable'};
        if (weights.size!==491400032 || tokens.size!==7031645) return {state:'untrusted'};
        const worker=new Worker(new URL('./candle-worker.js',import.meta.url));
        return new Promise(resolve=>{
            const run=active={worker,signal,resolve,abort:()=>stop(run)};
            signal.addEventListener('abort',run.abort,{once:true});
            worker.onerror=worker.onmessageerror=()=>stop(run);
            worker.onmessage=({data})=>{
                if (active!==run) return;
                if (weights!==files()[0] || tokens!==files()[1]) return stop(run);
                if (data.step==='ready' && !run.sent){
                    run.sent=true;
                    try{worker.postMessage({weights,tokens});}catch{stop(run);}
                }else if (data.step==='verified' && !run.ok){
                    run.ok=true;
                    run.resolve=null;
                    resolve(data.receipt);
                }else if (data.step==='answer' && run.request && data.reply?.request===run.request){
                    run.resolve(data.reply);
                    stop(run);
                }else if (!['verifying','loading','thinking'].includes(data.step)){
                    stop(run,data.step==='missing'?'unreadable':
                        ['untrusted','incompatible','rejected'].includes(data.step)?data.step:'unavailable');
                }
            };
        });
    }
    function suggest({request,reading:{field,values,packets}},signal) {
        const run=active;
        if (!run?.ok || run.signal!==signal || run.request || signal.aborted) return {state:'unavailable'};
        return new Promise(resolve=>{
            run.resolve=resolve;
            run.request=request;
            // Whitelist aggregate numbers. No text, filenames, split or media.
            try{run.worker.postMessage({request,field,total:values[0],packets});}catch{stop(run);}
        });
    }
    function explain({request,field,question,facts},signal){
        const run=active;
        if(!run?.ok || run.signal!==signal || run.request || signal.aborted) return {state:'unavailable'};
        return new Promise(resolve=>{
            run.resolve=resolve;
            run.request=request;
            try {run.worker.postMessage({op:'explain',request,field,question,facts});}
            catch {stop(run);}
        });
    }
    return {inspect,suggest,explain,release(signal){if(active?.signal===signal)stop(active)}};
}
