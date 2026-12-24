// SPDX-License-Identifier: LGPL-2.1-or-later
// A local installation can ask a user-selected Ollama service which of
// several measured conditions to read first. Never send clip or report text.
const local = () => location.protocol==='http:' && ['127.0.0.1','localhost'].includes(location.hostname);
const endpoint='http://127.0.0.1:11434/api/';
const names={
    noPairs:'No matching pictures found', gap:'Unpaired preview pictures',
    aligned:'Preview pictures aligned', audio:'Two soundtracks available for a drift check',
    muxError:'Transport errors detected', muxClear:'No transport errors detected',
    tail:'Incomplete final packet', qualityGap:'Quality score omits unmatched pictures',
    quality:'Quality score available'
};
function localName(name) {
    return typeof name==='string' && /^[a-z0-9][a-z0-9._:/-]{0,126}$/i.test(name) &&
        !/cloud|\.\.|\/\/|:.*:/i.test(name);
}
function weights(info) {
    return info?.details?.format==='gguf' && !info.remote_host && !info.remote_model;
}
async function api(path,body) {
    const response=await fetch(endpoint+path,{
        cache:'no-store', credentials:'omit', redirect:'error', referrerPolicy:'no-referrer',
        ...(body?{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(body)}:{})
    });
    if (!response.ok || !response.headers.get('content-type')?.startsWith('application/json')) throw Error();
    const reader=response.body.getReader(), decoder=new TextDecoder();
    let text='', size=0;
    for (;;) {
        const {done,value}=await reader.read();
        if (done) break;
        size+=value.byteLength;
        if (size>524288) throw Error();
        text+=decoder.decode(value,{stream:true});
    }
    return JSON.parse(text+decoder.decode());
}
async function available() {
    const {models}=await api('tags');
    return [...new Set(models.filter(m=>weights(m) && m.size>0 && localName(m.name)).map(m=>m.name))].slice(0,64);
}
async function choose({model,keys}) {
    if (!localName(model) || !Array.isArray(keys) || keys.length<2 || keys.length>7 ||
        !keys.every(k=>typeof k==='string' && Object.hasOwn(names,k))) return null;
    const info=await api('show',{model});
    if (!weights(info) || !Array.isArray(info.capabilities) || !info.capabilities.includes('completion')) return null;
    const lines=keys.map((k,i)=>i+'. '+names[k]).join('\n');
    const reply=await api('chat',{
        model,stream:false,keep_alive:'2m',options:{temperature:0,num_predict:32,num_ctx:1024},
        messages:[{role:'user',content:'Which finding describes an actual problem? Choose a fault, partial packet or gap before normal results. Return its number as the integer id.\n'+lines}],
        format:{type:'object',properties:{id:{type:'integer',enum:keys.map((_,i)=>i)}},required:['id'],additionalProperties:false}
    });
    if (reply.done!==true || typeof reply.message?.content!=='string') return null;
    const answer=JSON.parse(reply.message.content);
    return Number.isInteger(answer?.id) && answer.id>=0 && answer.id<keys.length &&
        Object.keys(answer).length===1 ? answer.id : null;
}

// The worker checks its own origin as well. A hosted player cannot discover
// installed models, even if a link to its settings was shared.
if (typeof DedicatedWorkerGlobalScope!=='undefined' && self instanceof DedicatedWorkerGlobalScope && local()) {
    self.onmessage=async ({data})=>{
        try {self.postMessage(data.action==='list'?await available():await choose(data));}
        catch {self.postMessage(null);}
    };
}

export function mountLocalService($,invalidate,noteKey) {
    if (!local()) return null;
    const find=$('ollama-find'), picker=$('ollama-model'), status=$('ollama-status'), mode=$('gi-model');
    const option=mode.querySelector('[value="ollama"]');
    $('ollama-setup').hidden=false;
    let cancel=null;
    function request(data,ms) {
        cancel?.();
        return new Promise(resolve=>{
            let worker;
            const finish=value=>{
                if (cancel!==stop) return;
                cancel=null;
                worker?.terminate();
                clearTimeout(timer);
                resolve(value);
            };
            const stop=()=>finish(null);
            const timer=setTimeout(stop,ms);
            cancel=stop;
            try {
                worker=new Worker(import.meta.url,{type:'module',credentials:'omit'});
                worker.onmessage=event=>finish(event.data);
                worker.onerror=event=>{event.preventDefault();stop();};
                worker.postMessage(data);
            } catch {stop();}
        });
    }
    function select() {
        invalidate();
        option.hidden=option.disabled=!picker.value;
        if (picker.value) {
            option.textContent='Ollama · '+picker.value;
            mode.value='ollama';
            status.textContent='Selected for this session. Choose Done, then Report → GSI 🇺🇸 → Explain results.';
        } else {
            if (mode.value==='ollama') mode.value='standard';
            status.textContent='Ollama off. Measured notes are ready.';
        }
    }
    mode.addEventListener('change',()=>{
        if (mode.value==='ollama' || !picker.value) return;
        picker.value='';
        option.hidden=option.disabled=true;
        status.textContent='Ollama off. Choose a model to use it again.';
    });
    picker.onchange=select;
    find.onclick=async event=>{
        if (!event.isTrusted || find.disabled || !$('options-view').open || !$('model-setup').open) return;
        picker.replaceChildren(new Option('Choose a model…',''));
        select();
        picker.disabled=find.disabled=true;
        find.textContent='Finding models…';
        status.textContent='Checking Ollama on this computer…';
        const models=await request({action:'list'},4000);
        find.disabled=false;
        find.textContent='Check models again';
        if (!Array.isArray(models)) {
            status.textContent='Could not reach Ollama. Start it on this computer and try again. Measured notes still work.';
        } else if (!models.length) {
            status.textContent='No local GGUF models found. Install a text model in Ollama, then check again.';
        } else {
            for (const name of models) picker.add(new Option(name,name));
            picker.disabled=false;
            status.textContent='Found '+models.length+(models.length===1?' model.':' models.')+' Choose one for this session.';
        }
        if ($('options-view').open) status.scrollIntoView({block:'nearest'});
    };
    return {
        cancel:()=>cancel?.(),
        async rank(items,event) {
            const keys=items.map(noteKey);
            if (!event?.isTrusted || !picker.value || keys.includes(null) || keys.length<2 || keys.length>7) return null;
            const id=await request({action:'rank',model:picker.value,keys},30000);
            return Number.isInteger(id) && id>=0 && id<keys.length?id:null;
        }
    };
}
