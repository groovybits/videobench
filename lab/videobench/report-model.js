// SPDX-License-Identifier: LGPL-2.1-or-later
// The local worker receives only a short question and selected numeric
// observations. Private pairing defaults to ranking categories. Written answers need a separate grant.
const local = () => location.protocol==='http:' && ['127.0.0.1','localhost'].includes(location.hostname);
const endpoint='http://127.0.0.1:11434/api/';
const names={
    noPairs:'No matching pictures found', gap:'Unpaired preview pictures',
    aligned:'Preview pictures aligned', audio:'Two soundtracks available for a drift check',
    muxError:'Transport errors detected', muxClear:'No transport errors detected',
    tail:'Incomplete final packet', qualityGap:'Quality score omits unmatched pictures',
    quality:'Quality score available'
};
const styles={
    plain:'',
    scientific:' Separate the observation from a testable hypothesis and name one way to check it. Use precise engineering terms.',
    literary:' Write as a short, vivid narrative for a curious reader. Avoid invented scenes or dialogue.',
    playful:' Write like a friendly lab partner. One light analogy is welcome. Keep the facts precise.',
    broadcast:' Write an operator handoff. Lead with the signal condition, then the next check.'
};
const styleHint=style=>Object.hasOwn(styles,style)?styles[style]:'';
function localName(name) {
    return typeof name==='string' && /^[a-z0-9][a-z0-9._:/-]{0,159}$/i.test(name) &&
        !/cloud|\.\.|\/\/|:.*:/i.test(name);
}
function weights(info) {
    return ['gguf','safetensors'].includes(info?.details?.format?.toLowerCase()) &&
        !info.remote_host && !info.remote_model;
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
    return [...new Set(models.filter(m=>weights(m) && m.size>0 && localName(m.name)).map(m=>m.name))].sort();
}
const privateText=/(?:\bhttps?:|\bblob:|\bdata:[^ ]|\bfile:\/|\/Users\/|\/home\/|[a-z]:\\|\.(?:mov|mp4|mkv|mxf|webm|ts|m2?ts|avi|wav|mp3)\b|[\x00-\x09\x0b-\x1f\x7f])/i;
function validInput(question,evidence) {
    return typeof question==='string' && question.length<=160 && !privateText.test(question) &&
        typeof evidence==='string' && evidence.length<=3200 && !!evidence.trim() && !privateText.test(evidence);
}
// A language model can explain the readings but cannot add a new value.
// Normalize thousands separators, trailing decimal zeroes and percent spaces.
// This is a numeric guard only. Keep the interpretation labeled as a suggestion.
function figures(text) {
    return (text.match(/[−+-]?\d+(?:,\d{3})*(?:\.\d+)?(?:\s?%)?/g) || []).map(x=>
        Number(x.replace(/[, %]/g,'').replace('−','-'))+(x.endsWith('%')?'%':''));
}
async function explain({model,question,evidence,style='plain'}) {
    if (!localName(model) || !validInput(question,evidence)) return null;
    const info=await api('show',{model});
    if (!weights(info) || !Array.isArray(info.capabilities) || !info.capabilities.includes('completion')) return null;
    const compression=/\b(?:compression|efficiency|bit\s?rate|file size|smaller|savings?)\b/i.test(question) &&
        !/\b(?:audio|sound|drift|sync|settings?|encoder|change|adjust|tune|recommend)\b/i.test(question);
    // A very small model can copy all numbers correctly but swap A and B.
    // For compression questions and automatic comparisons, quote the app's
    // own lead and ask for a qualitative check beside it.
    const lead=evidence.split('\n',1)[0];
    const small=/^qwen2\.5:0\.5b(?:-|$)/i.test(model) || /^\d{1,3}(?:\.\d+)?M$/i.test(info.details.parameter_size);
    const grounded=small && lead.includes('average file bitrate') && (compression || !question.trim());
    const prompt=grounded?
        'Suggest one practical visual test for an engineer comparing a compressed video with its source. '+
        'Explain what to inspect and why, in one short sentence. Start with an action verb. '+
        'Do not restate the report, name the decks, cite numbers, predict quality or claim you saw the video.':
        'Explain this video report in plain English. Answer the question in two or three short sentences. '+
        'Quote the supplied measurements exactly. Do not invent numbers, causes, playback observations or test results. '+
        'Preview gaps alone cannot establish lost frames. VMAF covers matched pictures only. '+
        'If evidence is missing say what is unknown. End with a useful check. No commands, markup or links.';
    const facts=grounded?[
        lead.includes('lower than')?'The encode has a lower file bitrate.':
            lead.includes('higher than')?'The encode has a higher file bitrate.':'The file bitrates are similar.',
        lead.includes('VMAF NEG')?'A VMAF score is available for matched pictures.':'There is no VMAF score yet.',
        lead.includes('Unpaired pictures')?'Some pictures have no match.':'',
        'How should I inspect fast motion and fine textures for compression artifacts? Mention visible details only.'
    ].join(' '):evidence;
    const reply=await api('chat',{
        model,stream:false,keep_alive:'2m',options:{temperature:0,num_predict:200,num_ctx:4096},
        ...(info.capabilities.includes('thinking')?{think:false}:{}),
        messages:[{role:'system',content:prompt+styleHint(style)},
            {role:'user',content:'Question: '+(question.trim() || 'Summarize the results.')+'\nMeasured evidence:\n'+facts}],
        format:{type:'object',properties:{answer:{type:'string'}},required:['answer'],additionalProperties:false}
    });
    if (reply.done!==true || reply.done_reason==='length' || reply.message?.tool_calls ||
        typeof reply.message?.content!=='string') return null;
    const response=JSON.parse(reply.message.content);
    if (typeof response?.answer!=='string' || Object.keys(response).length!==1) return null;
    const answer=checkedAnswer(response.answer,evidence);
    if (!answer || !grounded) return answer;
    if (figures(answer).length || /\b(?:higher|lower|larger|smaller) than\b/i.test(answer)) return null;
    return question.trim()?lead+' '+answer:answer;
}
function checkedAnswer(answer,evidence) {
    if (typeof answer!=='string' || typeof evidence!=='string') return null;
    const text=answer.trim();
    if (!text || text.length>1200 || /[<>]/.test(text) || privateText.test(text)) return null;
    const supplied=new Set(figures(evidence));
    return figures(text).every(n=>supplied.has(n)) ? text : null;
}


// Registry names only. A preset or manually entered tag can never select
// another API endpoint, local path, custom protocol or cloud execution.
export function downloadTag(name){
    return typeof name==='string' && name.length<=160 &&
        !/(^|[.:/_-])(cloud|remote|localhost)([.:/_-]|$)/i.test(name) &&
        !/[^a-zA-Z0-9_.:/-]/.test(name) &&
        /^((hf\.co\/)?[a-z0-9]+([_-][a-z0-9]+)*\/)?[a-z0-9]+([._-][a-z0-9]+)*:[a-z0-9]+([._-][a-z0-9]+)*$/i.test(name);
}
async function installModel(model){
    if(!local() || !downloadTag(model))return null;
    // Reuse installed weights. A normal install never updates an existing tag.
    if(!(await available()).includes(model)){
        const response=await fetch(endpoint+'pull',{
            method:'POST',credentials:'omit',cache:'no-store',redirect:'error',referrerPolicy:'no-referrer',
            headers:{'Content-Type':'application/json'},body:JSON.stringify({model,stream:true})
        });
        if(!response.ok || !response.body)return null;
        const reader=response.body.getReader(), decoder=new TextDecoder();
        let rest='',success=false,bytes=0;
        function observe(line){
            if(!line.trim())return;
            const item=JSON.parse(line);
            if(item.error)throw Error();
            success=item.status==='success';
            const {total,completed=0}=item;
            if(Number.isSafeInteger(total) && total>0 && Number.isSafeInteger(completed) && completed>=0)
                self.postMessage({progress:Math.min(100,Math.floor(completed*100/total)),total});
        }
        for(;;){
            const {done,value}=await reader.read();
            if(done)break;
            bytes+=value.byteLength;
            if(bytes>32*1024*1024)throw Error();
            const lines=(rest+decoder.decode(value,{stream:true})).split('\n');
            rest=lines.pop();
            if(rest.length>16384)throw Error();
            for(const line of lines)observe(line);
        }
        observe(rest+decoder.decode());
        if(!success)return null;
    }
    const details=await api('show',{model});
    if(!weights(details) || !details.capabilities?.includes('completion'))return {unsupported:true};
    // Re-list so that the selector reflects the exact name used by Ollama.
    const models=await available();
    return models.includes(model)?{models}:null;
}

// The worker checks its own origin as well. A hosted player cannot discover
// installed models, even if a link to its settings was shared.
if (typeof DedicatedWorkerGlobalScope!=='undefined' && self instanceof DedicatedWorkerGlobalScope && local()) {
    self.onmessage=async ({data})=>{
        try {self.postMessage(data.action==='list'?await available():data.action==='install'?await installModel(data.model):data.action==='answer'?await explain(data):null);}
        catch {self.postMessage(null);}
    };
}

// Only the operator's HTTPS server advertises this capability. Never read
// an endpoint, code or session from the location, a tape or browser storage.
export function mountPairedService($,noteKey) {
    if (location.protocol!=='https:' || location.pathname.split('/')[1]!=='videobench' ||
        !document.querySelector('meta[name="videobench-pairing"][content="same-origin"]')) return null;
    const mode=$('gi-model'), option=mode.querySelector('[value="paired"]');
    const writer=mode.querySelector('[value="paired-text"]');
    const enter=$('paired-code'), connect=$('paired-connect'), leave=$('paired-disconnect');
    const status=$('paired-status'), notice=$('paired-disclosure');
    let token=null, ranking=null, expiry;
    $('paired-setup').hidden=false;
    mode.addEventListener('change',()=>{notice.hidden=mode.value!=='paired';});
    const cancel=()=>{
        ranking?.abort();
        ranking=null;
    };
    function reset(message) {
        cancel();
        clearTimeout(expiry);
        token=null;
        enter.value='';
        connect.hidden=$('paired-label').hidden=false;
        leave.hidden=option.disabled=option.hidden=notice.hidden=true;
        option.textContent='Private Ollama';
        status.textContent=message;
        const selected=['paired','paired-text'].includes(mode.value);
        writer.disabled=writer.hidden=true;
        writer.textContent='Private computer · Explain';
        if(selected){
            mode.value='standard';
            mode.dispatchEvent(new Event('change'));
        }
    }
    async function post(path,data,key,controller=new AbortController()) {
        const timer=setTimeout(()=>controller.abort(),path==='answer'?45000:path==='rank'?30000:9000);
        try {
            const headers={'Content-Type':'application/json'};
            if (key) headers.Authorization='Bearer '+key;
            const r=await fetch('/videobench/_'+path+'/',{
                method:'POST',headers,body:JSON.stringify(data),cache:'no-store',
                credentials:'omit',mode:'same-origin',redirect:'error',referrerPolicy:'origin',signal:controller.signal
            });
            if (!r.ok) return {failure:r.status};
            if(!r.headers.get('content-type')?.startsWith('application/json'))return null;
            return await r.json();
        } catch {return null;}
        finally {clearTimeout(timer);}
    }
    connect.onclick=async event=>{
        if(!event.isTrusted || connect.disabled || token || !$('options-view').open || !$('model-setup').open)return;
        const code=enter.value;
        if (!/^\d{8}$/.test(code)) {
            status.textContent='Enter all eight digits from your computer.';
            enter.focus();
            return;
        }
        enter.value='';
        enter.disabled=connect.disabled=true;
        status.textContent='Checking the one-time code…';
        const reply=await post('pair',{code});
        enter.disabled=connect.disabled=false;
        if(typeof reply?.token!=='string' || !/^[A-Za-z0-9_-]{43}$/.test(reply.token) || !localName(reply.model)){
            status.textContent=reply?.failure===401?'Code not accepted. Check the eight digits and try again.':
                reply?.failure===503?'Model unavailable. Check Ollama on the paired computer.':
                'Could not pair. Restart the private server for a fresh code.';
            return;
        }
        token=reply.token;
        option.textContent='Private Ollama · '+reply.model;
        option.hidden=option.disabled=leave.hidden=false;
        connect.hidden=$('paired-label').hidden=true;
        writer.hidden=writer.disabled=reply.answers!==true;
        if(!writer.hidden)writer.textContent='Write with '+reply.model+' · paired';
        mode.value='paired';
        mode.dispatchEvent(new Event('change'));
        status.textContent='Paired for up to 30 minutes in this tab. Open LLM AI 🧠 to find notes.'+
            (writer.hidden?'':' Select Write with '+reply.model+' to share a question and measurements.');
        expiry=setTimeout(()=>reset('Session ended. Restart the private server for a new code.'),1800000);
    };
    leave.onclick=async event=>{
        if (!event.isTrusted || !token)return;
        const key=token;
        reset('Disconnecting…');
        connect.disabled=true;
        const reply=await post('unpair',{},key);
        connect.disabled=false;
        status.textContent=reply && !reply.failure?'Disconnected. Restart the private server for a new code.':
            'Disconnected here. Stop the private server to end the session there.';
    };
    return {cancel,async answer(question,evidence,event,signal,style='plain'){
        if(!token || writer.disabled || mode.value!=='paired-text' || !event?.isTrusted || ranking ||
            !(event.type==='click'||(event.type==='keydown' && event.key==='Enter')) ||
            signal?.aborted || !validInput(question,evidence) || !Object.hasOwn(styles,style))return null;
        const controller=ranking=new AbortController();
        const stop=()=>controller.abort();
        signal?.addEventListener('abort',stop,{once:true});
        const reply=await post('answer',{question,evidence,style},token,controller);
        signal?.removeEventListener('abort',stop);
        if(ranking!==controller)return null;
        ranking=null;
        if(controller.signal.aborted || mode.value!=='paired-text')return null;
        if(reply?.failure===401 || reply?.failure===410)reset('Pairing expired. Restart the private server for a new code.');
        return checkedAnswer(reply?.answer,evidence);
    },async rank(items,event) {
        if(!token || !event?.isTrusted || mode.value!=='paired' || ranking)return null;
        const keys=items.map(noteKey);
        if(keys.length<2 || keys.length>7 || !keys.every(k=>Object.hasOwn(names,k)))return null;
        const controller=ranking=new AbortController();
        const reply=await post('rank',{keys},token,controller);
        if(ranking!==controller)return null;
        ranking=null;
        if(controller.signal.aborted)return null;
        if(reply?.failure===401 || reply?.failure===410)reset('Pairing expired. Restart the private server for a new code.');
        const i=reply?.index;
        return Number.isInteger(i) && i>=0 && i<keys.length?i:null;
    }};
}

export function mountLocalService($) {
    if (!local()) return null;
    const find=$('ollama-find'), picker=$('ollama-model'), status=$('ollama-status'), mode=$('gi-model');
    const option=mode.querySelector('[value="ollama"]');
    $('ollama-setup').hidden=false;
    let cancel=null;
    function request(data,ms,signal,progress) {
        cancel?.();
        return new Promise(resolve=>{
            let worker;
            const finish=value=>{
                if (cancel!==stop) return;
                cancel=null;
                signal?.removeEventListener('abort',stop);
                worker?.terminate();
                clearTimeout(timer);
                resolve(value);
            };
            const stop=()=>finish(null);
            const timer=setTimeout(stop,ms);
            cancel=stop;
            if (signal?.aborted) return stop();
            signal?.addEventListener('abort',stop,{once:true});
            try {
                worker=new Worker(import.meta.url,{type:'module',credentials:'omit'});
                worker.onmessage=event=>{
                    if(cancel!==stop)return;
                    if(progress && Number.isInteger(event.data?.progress))progress(event.data);
                    else finish(event.data);
                };
                worker.onerror=event=>{event.preventDefault();stop();};
                worker.postMessage(data);
            } catch {stop();}
        });
    }
    function select() {
        cancel?.();
        option.hidden=option.disabled=!picker.value;
        if (picker.value) {
            option.textContent='Ollama · '+picker.value;
            mode.value='ollama';
            status.textContent='Selected for this session. Choose Done, then LLM AI 🧠.';
        } else {
            if (mode.value==='ollama') mode.value='standard';
            status.textContent='Ollama off. Measured notes are ready.';
        }
        mode.dispatchEvent(new Event('change'));
    }
    mode.addEventListener('change',()=>{
        if (mode.value==='ollama' || !picker.value) return;
        cancel?.();
        picker.value='';
        option.hidden=option.disabled=true;
        status.textContent='Ollama off. Choose a model to use it again.';
    });
    picker.onchange=select;
    const choices=$('ollama-choice'), custom=$('ollama-tag'), download=$('ollama-download');
    const stopPull=$('ollama-stop'), meter=$('ollama-progress'), update=$('ollama-update');
    let installing=null;
    function choose(){
        const other=choices.value==='custom';
        $('ollama-tag-label').hidden=!other;
        const name=other?custom.value.trim():choices.value;
        const installed=picker.options && Array.from(picker.options).some(o=>o.value && o.value===name);
        download.textContent=installed?'Use installed model':'Download and use';
        update.textContent=other?'Use a trusted library tag. Check its size before downloading.':'';
    }
    choices.onchange=custom.oninput=choose;
    stopPull.onclick=()=>installing?.abort();
    $('options-view').addEventListener('close',()=>installing?.abort());
    download.onclick=async event=>{
        if(!event.isTrusted || installing || find.disabled || !$('options-view').open || !$('model-setup').open)return;
        const model=choices.value==='custom'?custom.value.trim():choices.value;
        if(!downloadTag(model)){
            update.textContent='Enter a local model:tag, publisher/model:tag or hf.co/author/model:tag. No URLs or cloud models.';
            return;
        }
        const controller=installing=new AbortController();
        const wasDisabled=picker.disabled;
        picker.disabled=download.disabled=find.disabled=choices.disabled=custom.disabled=true;
        meter.hidden=stopPull.hidden=false;
        meter.removeAttribute('value');
        update.textContent='Checking '+model+' in Ollama… Keep this window open.';
        const result=await request({action:'install',model},1800000,controller.signal,({progress,total})=>{
            meter.value=progress;
            update.textContent=model+' · '+progress+'% of this '+Math.ceil(total/1e6)+' MB layer';
        });
        installing=null;
        picker.disabled=wasDisabled;
        download.disabled=find.disabled=choices.disabled=custom.disabled=false;
        meter.hidden=stopPull.hidden=true;
        if(controller.signal.aborted || !$('options-view').open){
            update.textContent='Stopped waiting. Ollama may retain partial files. Use Find models to check.';
        }else if(result?.unsupported){
            update.textContent='This model cannot write local text answers. Choose a text generation model.';
        }else if(!result?.models?.includes(model)){
            update.textContent='Could not load this model. Check the local Ollama service, tag, network and free space. Your existing choice is unchanged.';
        }else{
            picker.replaceChildren(new Option('Choose a model…',''));
            for(const name of result.models)picker.add(new Option(name,name));
            picker.disabled=false;
            picker.value=model;
            select();
            choose();
            update.textContent=model+' is ready. Choose Done to use it.';
        }
    };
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
            choose();
            status.textContent='Found '+models.length+(models.length===1?' model.':' models.')+' Choose one for this session.';
        }
        if ($('options-view').open) status.scrollIntoView({block:'nearest'});
    };
    return {
        cancel:()=>cancel?.(),
        async answer(question,evidence,event,signal,style='plain') {
            const manual=event?.isTrusted && (event.type==='click' || (event.type==='keydown' && event.key==='Enter'));
            const automatic=event===null && question==='' && $('gi-auto-write')?.checked;
            const model=picker.value;
            if ((!manual && !automatic) || !model || mode.value!=='ollama' || !validInput(question,evidence)) return null;
            const reply=await request({action:'answer',model,question,evidence,style},90000,signal);
            return !signal?.aborted && mode.value==='ollama' && model===picker.value &&
                (!automatic || $('gi-auto-write')?.checked) && typeof reply==='string' ? reply : null;
        }
    };
}

// Use the browser's already installed text model. Installation is a separate
// user action in Model settings. Never hand off a failed prompt to a server.
export async function browserAnswer(question,evidence,signal,style='plain') {
    const engine=globalThis.LanguageModel;
    if (!engine || signal?.aborted || !validInput(question,evidence)) return null;
    const controller=new AbortController(), stop=()=>controller.abort();
    signal?.addEventListener('abort',stop,{once:true});
    const timer=setTimeout(stop,30000);
    const canceled=new Promise(resolve=>controller.signal.addEventListener('abort',()=>resolve(null),{once:true}));
    async function write() {
        const {signal}=controller;
        let session;
        function dispose() {
            try {session?.destroy?.();} catch {}
            session=null;
        }
        try {
            const {modelOptions}=await import('./experiment.js?v=studio040');
            const options=modelOptions();
            if (signal.aborted || await engine.availability(options)!=='available' || signal.aborted) return null;
            session=await engine.create({...options,signal,initialPrompts:[{role:'system',content:
                'Explain a video comparison in two or three short sentences of plain English. '+
                'Use only the supplied measurements. Quote numbers exactly. State what is unknown. '+
                'Preview gaps alone cannot establish lost frames. VMAF covers matched pictures only. '+
                'Suggest a useful check. No markup, links or commands.'+styleHint(style)}]});
            if (signal.aborted) return null;
            signal.addEventListener('abort',dispose,{once:true});
            const reply=await session.prompt('Measured evidence:\n'+evidence+'\nQuestion: '+
                (question.trim() || 'Summarize the results.'),{signal});
            return signal.aborted?null:checkedAnswer(reply,evidence);
        } catch {return null;}
        finally {
            signal.removeEventListener('abort',dispose);
            dispose();
        }
    }
    // Some implementations ignore cancellation during setup or inference.
    // Return immediately, then dispose any late session without displaying it.
    try {return await Promise.race([write(),canceled]);}
    finally {
        clearTimeout(timer);
        signal?.removeEventListener('abort',stop);
    }
}


export async function appleAnswer(question,evidence,signal,style='plain') {
    if (signal?.aborted || !validInput(question,evidence)) return null;
    const {nativeModelRequest}=await import('./experiment.js?v=studio040');
    const text=await nativeModelRequest({op:'answerReport',question,evidence,...(styleHint(style)?{style}:{})},signal);
    return signal?.aborted?null:checkedAnswer(text,evidence);
}
