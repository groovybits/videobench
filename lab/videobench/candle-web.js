// Separate record from the native CPU model. No automatic installation.
export const webChoice=Object.freeze({
    id:'qwen-05',label:'Qwen2.5 0.5B · Candle · local report questions',
    recordSha256:'3fa732a925f279ba81aed8ee01355a3b68798e6e7cee1c49f2b5143abd356a3f'
});
export const webBytes=Object.freeze({weights:491400032,tokens:7031645});
export const webReceipt=Object.freeze({
    state:'ready',engine:'candle',version:'0.11.1',platform:'wasm32-simd128',
    model:webChoice.id,recordSha256:webChoice.recordSha256,
    weightsSha256:'74a4da8c9fdbcd15bd1f6d01d621410d31c6fc00986f5eb687824e7b93d7a9db',
    tokenizerSha256:'c0382117ea329cdf097041132f6d735924b697924d6f6fc3945713e96ce87539'
});

// A small SIMD validation check, never a trial allocation. A working
// validator cannot promise that this tab has enough memory for inference.
function mobileRuntime() {
    try {
        if (navigator.deviceMemory>0 && navigator.deviceMemory<4) return false;
        // (module (func (drop (i8x16.splat (i32.const 0)))))
        return WebAssembly.validate(Uint8Array.of(0,97,115,109,1,0,0,0,
            1,4,1,96,0,0,3,2,1,0,10,9,1,7,0,65,0,253,15,26,11));
    } catch { return false; }
}

export function webBridge($,cancel,busy=()=>false,mobile=false) {
    const storageOnly=mobile && !mobileRuntime();
    const panel=$('candle-local'),model=$('candle-weights'),tokenizer=$('candle-tokens');
    const status=$('candle-note');
    panel.hidden=false;
    if (storageOnly) {
        $('candle-title').textContent='Candle · model files';
        $('candle-intro').textContent='Save and verify model files on this device. Candle answers are unavailable here. You can still ask about Measurements.';
        $('candle-guide').hidden=true;
    } else if (mobile) {
        $('candle-intro').textContent='Optional mobile preview. Select a verified pair, then send a question to try Candle. It may need over 1.45 GiB of memory. Safari can close a tab under pressure. Keep your original tapes. Measurements work without Candle.';
    }
    let active,selected;
    const files=()=>selected ?? [model.files[0],tokenizer.files[0]];
    function problem([weights,tokens]){
        if (!weights || !tokens) return 'absent';
        if (!weights.size || !tokens.size) return 'unreadable';
        if (weights.size!==webBytes.weights || tokens.size!==webBytes.tokens) return 'untrusted';
    }
    // Selected means eligible to try. Every question still verifies both digests.
    const hasPair=()=>!storageOnly && (!mobile || !!selected) && !problem(files());
    function update(){
        const issue=problem(files());
        status.textContent=issue==='absent'?'Choose both local files. The analyzer works without a model.':
            issue?'The local file sizes do not match this model. Check both files.':
            storageOnly?'Files selected for verification.':
            mobile && !selected?'Save and verify both files before asking.':
            selected?'Local model files verified and selected for this session.':
            'Files selected. Candle checks both files when you ask.';
        if (!storageOnly) cancel(hasPair());
    }
    function changed(){
        stop(active);
        selected=null;
        update();
    }
    // Opening or cancelling a file chooser does not abandon a working pair.
    for (const input of [model,tokenizer]) input.onchange=changed;
    function clear(){model.value=tokenizer.value='';changed();}
    $('candle-clear').onclick=clear;
    window.addEventListener('pagehide',clear);
    if (mobile && !storageOnly) document.addEventListener('visibilitychange',()=>{
        if (document.hidden && active && !active.staged) {
            cancel(false);
            stop(active);
        }
    });
    update();
    function stop(run,state='unavailable'){
        if (!run || active!==run) return;
        active=null;
        run.signal.removeEventListener('abort',run.abort);
        run.worker.terminate();
        run.saving?.abort();
        if (run.staged) {
            const reason=state==='untrusted'?'Model files did not match.':'Model verification stopped.';
            status.textContent=reason+(hasPair()?' Previous files still selected.':' No model selected. Measurements remain available.');
        }
        run.resolve?.({state});
    }
    function inspect(choice,signal){
        if (storageOnly) return {state:'incompatible'};
        if (mobile && !selected) return {state:'absent'};
        if (mobile && document.hidden) return {state:'unavailable'};
        return prepare(choice,signal);
    }
    // Verify storage with a small streaming worker. Inspect still creates the
    // original inference worker and requires its full verification receipt.
    function selectLocal({model,recordSha256,weights,tokens},signal,persist,commit){
        if (mobile && typeof commit!=='function') return {state:'unavailable'};
        if (active && !active.staged || busy()) return {state:'busy'};
        return prepare({model,recordSha256},signal,[weights,tokens],persist,commit);
    }
    function prepare({model:id,recordSha256},signal,staged,persist,commit) {
        stop(active);
        if (signal.aborted || id!==webChoice.id || recordSha256!==webChoice.recordSha256)
            return {state:'unavailable'};
        if (!globalThis.Worker || !globalThis.WebAssembly || !globalThis.crypto?.subtle || !crypto.randomUUID)
            return {state:'incompatible'};
        const [weights,tokens]=staged ?? files();
        const issue=problem([weights,tokens]);
        if (issue) return {state:issue};
        let worker;
        try {
            worker=staged?new Worker(new URL('./candle-check.js',import.meta.url)):
                new Worker(new URL('./candle-worker.js',import.meta.url));
        }
        catch {return {state:'unavailable'};}
        if (staged) status.textContent='Verifying both local model files…';
        return new Promise(resolve=>{
            const run=active={worker,signal,staged,resolve,abort:()=>stop(run)};
            signal.addEventListener('abort',run.abort,{once:true});
            worker.onerror=worker.onmessageerror=()=>stop(run);
            worker.onmessage=async({data})=>{
                if (active!==run) return;
                if (signal.aborted || (staged ? busy() : weights!==files()[0] || tokens!==files()[1])) return stop(run);
                if (data.step==='ready' && !run.sent){
                    run.sent=true;
                    try{worker.postMessage(staged?{weights,tokens,expected:webBytes}:{weights,tokens});}catch{stop(run);}
                }else if (staged && data.step==='checked' && run.sent && !run.ok){
                    if (data.weightsSha256!==webReceipt.weightsSha256 ||
                        data.tokenizerSha256!==webReceipt.tokenizerSha256) return stop(run,'untrusted');
                    if (persist) {
                        run.ok=true;
                        worker.terminate();
                        run.saving=new AbortController();
                        try {
                            await persist(run.saving.signal);
                            run.saving=null;
                        } catch (e) {
                            return stop(run,e.name==='QuotaExceededError'?'quota':'storage');
                        }
                        if (run!==active || signal.aborted || busy()) return stop(run);
                    }
                    // Publish the marker and selection together while the
                    // origin lock is held. Keep the old pair on commit failure.
                    if (commit) {
                        try { commit(); }
                        catch (e) {
                            return stop(run,e.name==='QuotaExceededError'?'quota':e.state==='inuse'?'inuse':'storage');
                        }
                    }
                    run.staged=null;
                    if (!storageOnly) selected=staged;
                    model.value=tokenizer.value='';
                    stop(run,storageOnly?'checked':'ready');
                    update();
                    return;
                }else if (!staged && data.step==='verified' && run.sent && !run.ok){
                    if (!data.receipt || Object.keys(data.receipt).length!==Object.keys(webReceipt).length ||
                        !Object.entries(webReceipt).every(([key,v])=>data.receipt[key]===v)) return stop(run,'untrusted');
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
        if (!run?.ok || run.staged || run.signal!==signal || run.request || signal.aborted) return {state:'unavailable'};
        return new Promise(resolve=>{
            run.resolve=resolve;
            run.request=request;
            // Whitelist aggregate numbers. No text, filenames, split or media.
            try{run.worker.postMessage({request,field,total:values[0],packets});}catch{stop(run);}
        });
    }
    function explain({request,field,question,facts},signal){
        const run=active;
        if(!run?.ok || run.staged || run.signal!==signal || run.request || signal.aborted) return {state:'unavailable'};
        return new Promise(resolve=>{
            run.resolve=resolve;
            run.request=request;
            try {run.worker.postMessage({op:'explain',request,field,question,facts});}
            catch {stop(run);}
        });
    }
    return {mobile,storageOnly,hasPair,selectLocal,inspect,suggest,explain,
        forgetLocal(){ if(selected) clear(); },
        interruptSelection(){ if(active?.staged) stop(active); },
        release(signal){if(active?.signal===signal)stop(active)}};
}
