// The standalone Mac owns both files, their validation and the runner.
// Share only the user's question and typed values from this report.
import * as answers from './candle-answers.js';
import {measurementRows,transportErrorReading} from './gsi-browser.js?v=studio170';

const messages={
    measured:'Showing the measurements.',
    pending:'Reading selected measurements on this Mac…',
    ready:'Local model answer. Check it against the measurements.',
    unknown:'This value is missing from the selected measurements. No local answer requested.',
    missing:'No measured rows here. Choose a report or another reading.',
    absent:'Choose a local model and tokenizer in Models for a local answer.',
    busy:'Recording or encoding has priority. Ask again when it finishes.',
    unavailable:'The local model could not return a usable answer. Try another question or check the selected files.',
    invalid:'Use a short English question without links, filenames or commands.',
    rejected:'Could not verify the local answer. The original measurements are shown.',
    timeout:'The local model timed out. Ask again.',
    stale:'The report or selection changed. Ask again.',
    canceled:'Local answer canceled.'
};
const prohibited=/--|\b(?:bash|sh|zsh|sudo|curl|wget|rm|chmod|osascript|powershell|python3?|exec|eval|ffmpeg|ffprobe|shell|terminal|commands?|https?|www)\b/i;
const validQuestion=q=>/^[A-Za-z0-9 ?!%,'_()-]{1,160}$/.test(q) && /[A-Za-z]/.test(q) && !prohibited.test(q);
function exact(x,keys) {
    return !!x && typeof x==='object' && !Array.isArray(x) &&
        keys.every(k=>Object.hasOwn(x,k)) && keys.length===Object.keys(x).length;
}
const scalar=(value,unit)=>typeof value==='number' && Number.isFinite(value) &&
    /^-?\d+(?:\.\d+)?$/.test(String(value)) ? value+(unit?' '+unit:'') : 'unavailable';

// Stable field names only. Never serialize display text, arbitrary metadata,
// service names, program titles, file paths, notes, captions or chat history.
function context(report,field,question) {
    const visible=answers.candleContext(report,field,question);
    if (!visible || visible.guidance) return visible;
    const selected=transportErrorReading(question,report.mux,field)?.field || field;
    // Keep the question's tape and metric scope when converting the shared
    // reading to numeric rows. Do not send unrelated values to the helper.
    const ids=visible.selectedIds;
    const width=/\bwidth\b/i.test(question),height=/\bheight\b/i.test(question);
    const axes=width===height?['width','height']:[width?'width':'height'];
    const lines=new Map(),sides=new Set();
    const add=(label,value,unit='')=>lines.set(label,label+': '+scalar(value,unit));
    for(const row of measurementRows(report)) {
        if((selected && selected!==row.id) || (ids && !ids.includes(row.id)))continue;
        const {id,value}=row;
        const side=/^(?:transport|audio|format|program|text)\.([ab])(?:\.|$)/.exec(id)?.[1];
        const tag=side?.toUpperCase();
        if(side)sides.add(side);
        if(id.startsWith('transport.')) {
            const d=report.mux[side];
            if(d?.pending)continue;
            const count=x=>Number.isSafeInteger(x)&&x>=0&&x<=d.packets?x:null;
            add('Tape '+tag+' packets scanned',count(d.packets));
            add('Tape '+tag+' continuity errors',count(d.cc));
            add('Tape '+tag+' TEI flags',count(d.tei));
        } else if(id==='file.rate'||id==='alignment.preview') {
            const file=id==='file.rate';
            for(const i of [0,1])add('Tape '+(i?'B':'A')+(file?' whole file rate':' unpaired preview samples'),
                value?.[i],file?'kb/s':'samples');
        } else if(id.startsWith('quality.')) {
            add(row.label.replaceAll(' · ',' '),value,row.unit);
            if(row.coverage)add('Scored pairs',row.coverage.pairs);
        } else if(id==='sync.relative')add('Estimated relative audio drift',value,'ms');
        else if(id==='audio.scanned'){
            for(const i of [0,1])add('Tape '+(i?'B':'A')+' audio scanned',value?.[i]===true?1:null);
        } else if(id.startsWith('audio.')){
            if(value==='Digital silence')add('Tape '+tag+' silent samples only',1);
            else add('Tape '+tag+' sample peak',value,'dBFS');
        } else if(id.startsWith('format.')){
            const meta=report.result?.metadata?.[side==='a'?0:1];
            for(const key of axes)add('Tape '+tag+(report.result?.proxy?' preview ':' ')+key,meta?.[key],'pixels');
        } else if(id.startsWith('text.'))add('Tape '+tag+' caption display changes',value);
        else if(id.startsWith('program.')) {
            add('Tape '+tag+' program '+id.split('.')[2]+' elementary packets',value);
            if(selected)for(const t of row.tracks.slice(0,8))add('Tape '+tag+' PID '+t.pid,t.packets,'packets');
        }
    }
    if(!lines.size)return null;
    const included=[];
    for(const line of lines.values()){
        if(included.length===24 || included.join('\n').length+line.length+1>2048)break;
        included.push(line);
    }
    // The tape key binds native cancellation. Scope and labels identify the
    // actual readings, including comparisons between both tapes.
    const tape=sides.size===1?[...sides][0]:'a';
    const focus=selected || (ids?.length===1?ids[0]:null);
    const scope=focus?'Selected '+focus.split('.')[0]+' reading'+(sides.size===1?' on tape '+tape.toUpperCase():''):'Whole report';
    return {text:visible.text,source:visible.facts,omitted:lines.size-included.length,
        boundTape:(selected || ids) && sides.size===1?tape:null,
        axis:axes.length===1?axes[0]:null,scope,tape,facts:included.join('\n')};
}
// A different measurement may have the same units or reuse a number.
// Withhold any interpretation if the requested measurement is missing.
function missingValue(question,facts) {
    const rows=facts.split('\n');
    for (const [what,which] of [
        [/\b(?:peaks?|dBFS)\b/i,/sample peak/],
        [/\b(?:LUFS|loudness)\b/i,/LUFS/],
        [/\bsample rate\b/i,/sample rate/],
        [/\bdrift\b/i,/audio drift/],
        [/\bVMAF\b/i,/VMAF/],
        [/\bbitrate\b/i,/whole file rate/],
        [/\bTEI\b/i,/TEI flags/],
        [/\b(?:CC|continuity)\b/i,/continuity errors/]
    ]) {
        if(!what.test(question))continue;
        const requested=rows.filter(row=>which.test(row));
        if(!requested.length || requested.some(row=>row.endsWith(': unavailable')))return true;
    }
    return false;
}
function wrongTape(text,tape) {
    if(!tape)return false;
    if(/\b(?:both (?:tapes|decks)|a\s*(?:and|or|vs\.?)\s*b|b\s*(?:and|or|vs\.?)\s*a)\b/i.test(text))return true;
    const names=/\b(?:tapes?|decks?|ts)\s*[-:]?\s*([ab])\b/gi;
    for(const m of text.matchAll(names))if(m[1].toLowerCase()!==tape)return true;
    const shorter=/\b(?:on|for|in|of|from)\s+([AB])(?=\s*(?:[?.,!]|$))|\b([AB])'s\b/g;
    for(const m of text.matchAll(shorter))if((m[1]||m[2]).toLowerCase()!==tape)return true;
    return false;
}
function usable(text,reading) {
    if(typeof text!=='string'||!text.trim()||text.length>768||prohibited.test(text)||
        !/^[A-Za-z0-9 _()%.,:?!+'/-]+$/.test(text)||/\.[A-Za-z]/.test(text))return false;
    if(text.split(/ +/).some(t=>t.includes('/')&&!/^(?:k|M|G)?b\/s[.,?!]*$/.test(t)))return false;
    if(wrongTape(text,reading.boundTape) ||
        (reading.axis==='width' && /\bheight\b/i.test(text)) ||
        (reading.axis==='height' && /\bwidth\b/i.test(text)))return false;
    const numbers=s=>s.replace(/(\d),(?=\d{3}\b)/g,'$1').match(/-?\d+(?:\.\d+)?/g)||[];
    const known=new Set(numbers(reading.facts.split('\n').map(s=>s.split(': ')[1]).join(' ')).map(Number));
    // A program ID is part of the label. Permit it only in that role.
    const ids=new Set([...reading.facts.matchAll(/^Tape [AB] program (\d+) elementary packets: /gm)].map(m=>m[1]));
    let unknown=false;
    const prose=text.replace(/\bprogram\s+(\d+)\b/gi,(_,id)=>{
        if(!ids.has(id))unknown=true;
        return 'program';
    });
    if(unknown || numbers(prose).some(n=>!known.has(Number(n))))return false;
    return !answers.swappedCount(text,reading.source.split('\n'));
}

// The Mac host owns registration, frame and origin validation, grants
// and child lifetime. The ordinary Models screen should omit this route
// whenever this function returns null.
export function macRoute({desktop,webkit,current,deadline}) {
    const host=desktop && webkit?.messageHandlers?.videoBenchCandle;
    return typeof host?.postMessage==='function' ? macAsk({current,host,deadline}) : null;
}

function macAsk({current,host,deadline=90000}){
    let active=null,model=null,generation=0;
    const notify=m=>{try{Promise.resolve(host.postMessage(m)).catch(()=>{})}catch{}};
    function cancel(reason='cancel'){
        active?.stop(reason);
    }
    function refresh(){
        const reason=active?.changed();
        if(reason)cancel(reason);
    }
    async function choose(){
        cancel('cancel');
        model=null;
        const seq=++generation;
        if (!host || current().priority) return 'unavailable';
        try {
            const reply=await host.postMessage({op:'select'});
            if (seq!==generation) return 'stale';
            if (['cancelled','busy'].includes(reply?.status)) return reply.status;
            if (!exact(reply,['status','model']) || reply.status!=='selected' ||
                !['qwen-15','qwen-05'].includes(reply.model)) return 'unavailable';
            model=reply.model;
            return model;
        } catch {return 'unavailable'}
    }
    function clear(){
        cancel('cancel');
        ++generation;model=null;
        if (host) notify({op:'clear'});
    }
    function ask(question='',whole=false){
        cancel('stale');
        const view=current(), {field:focus,revision}=view, seq=generation;
        const field=whole?'':focus;
        const evidence=context(view.report,field,question);
        const result=(state,suggestion=null)=>({
            state,suggestion,generated:!!suggestion,text:state==='stale'?'':evidence?.text||'',
            message:state==='ready' && evidence.omitted ? 'Local model answer used the first '+evidence.facts.split('\n').length+
                ' readings. Select one reading for more detail.':messages[state]
        });
        const immediate=state=>({initial:result(state),settled:Promise.resolve(result(state))});
        if(!evidence || !Number.isSafeInteger(revision)||revision<0)return immediate('missing');
        if(evidence.guidance)return immediate('missing');
        if(view.selection!=='mac')return immediate('measured');
        if(!model)return immediate('absent');
        if(view.priority)return immediate('busy');
        const prompt=question.trim()||'Summarize the measurements in one sentence';
        if(!validQuestion(prompt))return immediate('invalid');
        if(missingValue(prompt,evidence.facts))return immediate('unknown');
        const id=crypto.randomUUID();
        const {scope,tape,facts}=evidence;
        const message={op:'explain',id,tape,revision,question:prompt,scope,facts};
        let finish,sent=false;
        const settled=new Promise(r=>finish=r);
        const wait=setTimeout(()=>stop('timeout'),deadline);
        function changed(){
            const now=current();
            if(now.revision!==revision || now.field!==focus || now.selection!=='mac' || seq!==generation)return 'stale';
            if(now.priority)return now.priority;
            const next=context(now.report,field,question);
            return next?.facts===facts && next.scope===scope && next.tape===tape && next.text===evidence.text ? null:'stale';
        }
        function resolve(value) {
            if(active?.id!==id)return;
            active=null;clearTimeout(wait);finish(value);
        }
        function stop(reason){
            if(active?.id!==id)return;
            const stale=reason==='stale'||changed()==='stale';
            const media=['encoding','capture'].includes(reason);
            resolve(result(stale?'stale':media?'busy':reason==='timeout'?'timeout':'canceled'));
            if(sent)notify({op:'cancel',id,reason:media?reason:'cancel'});
        }
        active={id,changed,stop};
        queueMicrotask(async()=>{
            if(active?.id!==id)return;
            const held=changed();
            if(held)return stop(held);
            try{
                sent=true;
                const r=await host.postMessage(message);
                if(active?.id!==id)return;
                const hold=changed();
                if(hold)return stop(hold);
                if(r?.id!==id)return resolve(result('rejected'));
                if(r.status==='busy')return resolve(result('busy'));
                if(r.status==='cancelled')return resolve(result('canceled'));
                if(r.status==='unavailable')return resolve(result('unavailable'));
                if(!exact(r,['status','id','suggestion']) || r.status!=='complete' ||
                    !usable(r.suggestion,evidence))return resolve(result('rejected'));
                resolve(result('ready',r.suggestion.trim()));
            }catch{resolve(result(changed()==='stale'?'stale':'unavailable'))}
        });
        return {initial:result('pending'),settled};
    }
    return {ask,choose,clear,cancel,refresh,ready:()=>!!model};
}
