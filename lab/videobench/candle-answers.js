import {webChoice,webReceipt} from './candle-web.js';
// The worker verifies both local files against the supported model record.
import {measurementRows,fieldEvidence,transportErrorReading,directReportAnswer,describeReading,measuredAnswer,reportOverview} from './gsi-browser.js?v=studio170';

// Bind a named tape before ranking or shortening the report. Seeing a value
// elsewhere in the report does not establish that it belongs to this tape.
export function namedTapes(text) {
    const names=new Set();
    for(const m of text.matchAll(/\b(?:tapes?|decks?|ts)\s*[-:]?\s*([ab])\b/gi))names.add(m[1].toLowerCase());
    // Match sentence-initial “Is A …” but never treat the article in
    // “Is a sample peak …” as a request for tape A.
    for(const m of text.matchAll(/\b(?:on|for|in|of|from|was|is|does)\s+([ab])\b|\b([ab])['’]s\b/gi)){
        const side=m[1]||m[2];
        if(side==='A'||side==='B')names.add(side.toLowerCase());
    }
    if(/\b(?:both (?:tapes|decks)|a\s*(?:\/|and|or|vs\.?|&)\s*b|b\s*(?:\/|and|or|vs\.?|&)\s*a)\b/i.test(text)){
        names.add('a');names.add('b');
    }
    return names;
}
const tapeOf=id=>/^(?:format|audio|text|transport|program)\.([ab])(?:\.|$)/.exec(id)?.[1];
const silenceQuestion=/\b(?:silence|silent)\b/i;
const pictureQuestion=/\b(?:width|height|dimensions?|resolution|pixels?)\b/i;

function scopedReadings(rows,question) {
    const names=namedTapes(question);
    const kinds=[];
    if(pictureQuestion.test(question))kinds.push('format');
    if(silenceQuestion.test(question) || /\b(?:sample[ -]?peaks?|peaks?|dbfs)\b/i.test(question))kinds.push('audio');
    if(/\b(?:packet count|packets? (?:were )?scanned|how many packets)\b/i.test(question) &&
        !/\b(?:pid|program|service)\b/i.test(question))kinds.push('transport');
    if(!names.size)return {rows};
    const available=rows.filter(r=>names.has(tapeOf(r.id)) && (!kinds.length || kinds.includes(r.id.split('.')[0])));
    for(const side of names){
        const has=kind=>available.some(r=>r.id===kind+'.'+side);
        if(kinds.some(k=>!has(k)) || !available.some(r=>tapeOf(r.id)===side))
            return {missing:'Tape '+side.toUpperCase()+' has no matching reading in this selection. Check the tape and the Ask about menu.'};
    }
    if(names.size>1 && !kinds.length)return {rows};
    return {rows:available,scoped:true};
}

// Use the same typed readings as the report. No original objects, service
// names, clip names, caption content or conversation history reach Qwen.
export function candleContext(report,field='',question='') {
    if(!report || typeof field!=='string' || typeof question!=='string') return null;
    let rows=measurementRows(report);
    if(field) rows=rows.filter(row=>row.id===field);
    if(!rows.length)return null;
    const direct=transportErrorReading(question,report.mux,field);
    if(direct?.field) rows=rows.filter(row=>row.id===direct.field);
    const scope=direct?{rows}:scopedReadings(rows,question);
    if(scope.missing)return {facts:'',field,guidance:scope.missing,text:scope.missing};
    rows=scope.rows;
    // A playback picture is not evidence of the original raster. Decide this
    // before invoking either model, including when the operator chose one row.
    const missing=text=>({facts:'',field,guidance:text,text});
    if(pictureQuestion.test(question) && /\b(?:original|source|native)\b/i.test(question)){
        const pictures=rows.filter(r=>r.id.startsWith('format.'));
        if(!pictures.length)return missing('No picture dimensions in this selection.');
        const copy=pictures.find(r=>r.scope==='Playback copy');
        if(copy)return missing('Tape '+tapeOf(copy.id).toUpperCase()+' has only playback copy dimensions. Open the original to check its size.');
    }
    if(silenceQuestion.test(question)){
        const peaks=rows.filter(r=>/^audio\.[ab]$/.test(r.id));
        if(!peaks.length)return missing('No audio samples were measured in this selection.');
        const text=peaks.map(row=>{
            const side=tapeOf(row.id).toUpperCase();
            const observation=row.value==='Digital silence'?'All measured samples were zero.':
                'The measured audio was not digitally silent. Sample peak '+describeReading(row)+'.';
            return 'Tape '+side+' · '+observation+' '+row.scope+'.';
        }).join('\n');
        return {measured:true,text,field,selectedIds:peaks.map(r=>r.id)};
    }
    const transportAnswer=directReportAnswer(question,report.mux,field);
    if(transportAnswer?.label==='MPEG-TS measurements')
        return {measured:true,text:transportAnswer.text,field};
    const terms=new Set(question.toLowerCase().match(/[a-z]{3,}/g));
    const rank=row=>Number(row.value!==null)+
        3*Number(row.label.toLowerCase().split(/\W+/).some(w=>terms.has(w)))+
        3*Number(row.id.startsWith('transport.') && /\b(tei|cc|packets?|continuity|transport)\b/i.test(question))+
        2*Number(row.id==='quality.neg'||row.id.startsWith('transport.'));
    rows.sort((a,b)=>rank(b)-rank(a));
    // For one dimension, send just that axis. Both numbers in a width ×
    // height string would otherwise be allowed in a one-number answer.
    const width=/\bwidth\b/i.test(question),height=/\bheight\b/i.test(question);
    const lines=rows.map(row=>{
        if(row.id.startsWith('format.') && width!==height) {
            const [w,h]=row.value.split(' × ');
            return row.label+' '+(width?'width: '+w:'height: '+h)+' px. '+row.scope;
        }
        if(row.id==='transport.a'||row.id==='transport.b'){
            const side=row.id.slice(-1),d=report.mux[side];
            const count=x=>Number.isSafeInteger(x)&&x>=0?x:'unknown';
            return 'Tape '+side.toUpperCase()+': '+count(d.cc)+' continuity errors, '+count(d.tei)+
                ' TEI flags (transport error indicators), '+count(d.packets)+' packets scanned.';
        }
        let line=row.label+': '+describeReading(row);
        const c=row.coverage;
        if(c)line+=' ('+c.pairs+' pairs, A '+c.a+', B '+c.b+')';
        if(row.id==='sync.relative')line+=' relative drift only';
        if(row.id==='file.rate')line+=' including audio and packaging';
        if(row.id.startsWith('format.'))line+=' '+row.scope;
        if(row.id.startsWith('program.') && field){
            for(const t of row.tracks.slice(0,8))
                line+='\n'+t.kind+' PID '+t.pid+': '+(t.packets??'unknown')+' packets';
        }
        return line;
    });
    // Put the exact differences before general quality scores. High picture
    // similarity says nothing about packet delivery or text changes.
    const differences=[];
    if(!field && !direct){
        const diff=(label,a,b)=>{
            if([a,b].every(n=>Number.isSafeInteger(n)&&n>=0) && a!==b)
                differences.push(label+' differs (A '+a+', B '+b+')');
        };
        const has=id=>rows.some(row=>row.id===id);
        if(has('transport.a') && has('transport.b')){
            const {a,b}=report.mux;
            diff('Continuity error count',a.cc,b.cc);
            diff('TEI count',a.tei,b.tei);
            diff('Packet count',a.packets,b.packets);
        }
        const {a,b}=report.captions??{};
        if(has('text.a') && has('text.b') && !!a.teletext===!!b.teletext)
            diff(a.teletext?'Teletext change count':'Caption change count',a.changes,b.changes);
        if(differences.length)lines.unshift(...differences);
    }
    const kept=[];
    for(const line of lines){
        if(kept.join('\n').length+line.length+1>4096)break;
        kept.push(line);
    }
    const facts=kept.join('\n');
    if(!facts)return null;
    const guidance=direct && !direct.field?direct.text.replaceAll('in Focus','under Ask about'):null;
    const text=guidance || direct?.text || (field?fieldEvidence(rows[0]):scope.scoped?lines.slice(0,3).join(' · '):
        measuredAnswer(question,report) || reportOverview(report) || lines.slice(0,3).join(' · '));
    const comparison=differences.join('. ');
    const selectedIds=scope.scoped?rows.map(row=>row.id):null;
    return {facts,field,guidance,comparison,selectedIds,text:comparison?comparison+'. '+text:text,omitted:lines.length-kept.length};
}

// Packet totals count observations. Neither a discontinuity nor a TEI flag
// establishes how many packets went missing, even when both counters are zero.
// Withhold the model's interpretation, keeping the original measurements.
export function unsupportedDelivery(prose,lines) {
    const text=prose.normalize('NFKC').replace(/[\p{Cf}*_]/gu,'').replace(/[\s‐‑–—-]+/g,' ');
    if(!lines.some(line=>/\bpackets?\b/i.test(line)) &&
        !/\b(?:packet\w*|transport|mux|continuity|discontinuit(?:y|ies)|tei|cc)\b/i.test(text))return false;
    // These outcomes require an independent transmission reference. Never
    // accept them on the strength of a matching number or a zero counter.
    const loss=/\b(?:packet)?(?:miss(?:ing|ed|es)?|lost|los(?:e|es|ing)|loss(?:es|less)?|drop(?:s|ped|ping)?|skip(?:s|ped|ping)?|discard\w*|lack\w*|absen[ct]\w*|omit\w*|vanish\w*|disappear\w*)\b/i;
    const delivery=/\b(?:(?:un)?(?:receiv|deliver|accounted for|corrupt)\w*|arriv\w*|transmi(?:t|ssion)\w*|sent|reach(?:ed|es)?|intact|misplaced)\b/i;
    const complete=/\b(?:all|every|each)\b.*\b(?:present|there)\b|\b(?:stream|tape|recording|delivery|packets?) (?:is |are |was |were |looks? )?(?:complete|perfect|clean|flawless)\b/i;
    const absence=/\b(?:no|without|zero|not any|never)\b(?: \w+){0,4} (?:errors?|faults?|flags?|gaps?|discontinuities|packets?|issues?|problems?)\b|\berror free\b/i;
    return loss.test(text) || delivery.test(text) || complete.test(text) || absence.test(text);
}

export const deliveryNote='The scan counts observed packets and errors. It cannot establish complete delivery or packet loss.';
// Check the question as well. A bare "yes" carries none of its context.
export function unmeasuredDelivery(question,facts) {
    return /\b(?:packets?|datagrams?|delivery|loss)\b/i.test(question) &&
        /\bpackets?\b/i.test(facts) && unsupportedDelivery(question,facts.split('\n'));
}

// A number in the scan can still be wrong beside another label. Validate
// counts in either order, including the common packet / error transposition.
export function swappedCount(text,lines) {
    const readings=lines.map(line=>/^Tape ([AB]): (\d+|unknown) continuity errors, (\d+|unknown) TEI flags .*?, (\d+|unknown) packets scanned\.$/.exec(line)).filter(Boolean);
    const programs=lines.map(line=>/^Program (\d+) · ([AB]): (\d+) packets?$/.exec(line)).filter(Boolean);
    if(!readings.length && !programs.length)return false;
    const claims=[
        /(?:(?:continuity(?: counter)?|cc) (?:errors?|faults?|gaps?)|(?:(?:continuity(?: counter)?|cc) )?discontinuit(?:y|ies))/i,
        /(?:transport error indicators?|TEIs?)(?: flags?)?/i,
        /(?:total )?packets?(?: scanned)?/i
    ];
    // Bind the whole "Program 101 elementary packets: 13704" phrase
    // before scanning other counts, so 101 cannot become a packet value.
    const programClaim=/\bprogram\s+(\d+)(?:\s*·\s*([AB]))?(?:\s+(?:has|contains|had|with))?\s*:?\s*(?:(\d+)\s+(?:elementary\s+)?packets?|(?:elementary\s+)?packets?(?:\s+(?:count|is|are|of|was|were))?\s*[:=]?\s*(\d+))\b/gi;
    for(const sentence of text.replace(/(\d),(?=\d{3}\b)/g,'$1').split(/[.!?\n]/)){
        const sides=new Set([...sentence.matchAll(/\b(?:tape|deck|TS)\s+([AB])\b/gi)].map(m=>m[1].toUpperCase()));
        const permitted=readings.filter(m=>!sides.size || sides.has(m[1]));
        let invalid=false;
        const clause=sentence.replace(programClaim,(_,id,side,before,after)=>{
            const candidates=programs.filter(m=>m[1]===id && (!side||side.toUpperCase()===m[2]) &&
                (!sides.size||sides.has(m[2])));
            if(candidates.length!==1 || candidates[0][3]!==(before||after))invalid=true;
            return ' ';
        });
        if(invalid)return true;
        if(!readings.length)continue;
        for(const [i,label] of claims.entries()){
            const pattern=new RegExp('\\b(?:(\\d+)\\s+'+label.source+'|'+label.source+'(?:\\s+(?:count|is|are|of|was|were))?\\s*[:=]?\\s*(\\d+))\\b','gi');
            for(const match of clause.matchAll(pattern)){
                const value=match[1]||match[2];
                if(!permitted.some(m=>m[i+2]===value))return true;
            }
        }
    }
    return false;
}

function localExplanation({current,bridge,active,setActive,question,whole,timeoutMs}) {
    active?.job.abort('stale');
    const view={...current()},field=whole?'':view.field;
    const evidence=candleContext(view.report,field,question);
    const answer=(state,message,suggestion=null)=>({
        state,message,text:state==='stale'?'':evidence?.text||'',suggestion,generated:!!suggestion
    });
    const immediate=(state,message)=>{
        const initial=answer(state,message);
        return {initial,settled:Promise.resolve(initial)};
    };
    if (!evidence) return immediate('missing','No measurements in this selection yet. Analyze a tape or choose another section.');
    if (evidence.guidance)return immediate('missing','Choose the measurement indicated above.');
    if (evidence.measured)return immediate('measured','Answer from measured samples.');
    if (view.selection!==webChoice.id) return immediate('unavailable',messages.unavailable);
    if (view.busy!==false)return immediate('busy',messages.busy);
    if (typeof question!=='string'||question.length>160||question.includes('<|'))
        return immediate('rejected','Use a plain question of up to 160 characters.');
    if(unmeasuredDelivery(question,evidence.facts))
        return immediate('rejected',deliveryNote);
    const job=new AbortController(),{signal}=job;
    const stop=new Promise(resolve=>signal.addEventListener('abort',()=>resolve(answer(signal.reason,messages[signal.reason])),{once:true}));
    const token={job,changed};
    setActive(token);
    const timer=setTimeout(()=>job.abort('timeout'),timeoutMs);
    function changed(){
        if(signal.aborted)return signal.reason;
        const now=current();
        if(now.busy!==false)return 'busy';
        if(now.revision!==view.revision || now.selection!==view.selection || (!whole && now.field!==field) ||
            candleContext(now.report,field,question)?.facts!==evidence.facts)return 'stale';
        return null;
    }
    async function run(){
        const {id:model,recordSha256}=webChoice;
        const status=await bridge.inspect({model,recordSha256},signal);
        if(signal.aborted)return;
        if(!exact(status,webReceipt)){
            const key=['absent','unreadable','untrusted','incompatible','unavailable','busy'].includes(status?.state)?status.state:'untrusted';
            return answer(key,key==='absent'?'Select weights and tokenizer in Models to add a local explanation.':messages[key]);
        }
        const hold=changed();
        if(hold)return answer(hold,messages[hold]);
        const request=crypto.randomUUID();
        const response=await bridge.explain({request,field,question,facts:evidence.facts},signal);
        if(signal.aborted)return;
        // A worker may fail after verifying the files, during allocation
        // or generation. Keep the measurement and report the observed state.
        if (['unavailable','incompatible','untrusted','unreadable'].includes(response?.state) &&
            exact(response,{state:response.state})) return answer(response.state,messages[response.state]);
        const {text,used}=response||{};
        const lines=evidence.facts.split('\n');
        if(!exact(response,{request,recordSha256,field,text,used}) || typeof text!=='string' ||
            text.length>900 || !text.trim() || !Number.isSafeInteger(used) || used<1 || used>lines.length)
            return answer('rejected','Candle could not complete an explanation. Try a shorter question or select one reading.');
        // Never add a new numeric claim, link, or executable action to the report.
        const prose=text.replace(/^[ \t]*\d{1,2}[.)][ \t]+/gm,'');
        const contradicts=/\b(?:identical|indistinguishable|no (?:\w+ ){0,3}(?:differences?|discrepancies|changes?)|(?:are|look|appear|seem) (?:exactly )?the same|(?:do not|don't) differ|no (?:continuity )?errors?)\b/i;
        if(evidence.comparison && (contradicts.test(prose) ||
            /\b(?:more|fewer|less|higher|lower)\b/i.test(prose)))
            return answer('rejected','Candle could not verify the comparison. The measured differences are shown instead.');
        if(unsupportedDelivery(prose,lines))
            return answer('rejected','The packet scan cannot verify that claim. It counts observed packets and errors, and cannot establish complete delivery or packet loss.');
        const numbers=s=>s.match(/-?\d+(?:\.\d+)?/g)??[];
        const allowed=new Set(numbers(lines.slice(0,used).join('\n')));
        const permitted=evidence.selectedIds?.map(tapeOf) ?? [tapeOf(field)].filter(Boolean);
        const wrongTape=permitted.length && [...namedTapes(text)].some(side=>!permitted.includes(side));
        if(wrongTape || swappedCount(text,lines.slice(0,used)) || numbers(prose).some(n=>!allowed.has(n)) || /https?:|www\.|<\||[\u0000-\u0008]/i.test(text))
            return answer('rejected','The local answer included an unverified value or link. The measurements are shown instead.');
        const more=used<lines.length || evidence.omitted;
        return answer('ready',more?'Candle used '+used+' lines from the report. Select a reading for more detail.':
            'Local interpretation. Check it against the measurements.',text.trim());
    }
    const settled=Promise.race([stop,Promise.resolve().then(()=>signal.aborted?null:run()).catch(()=>answer('unavailable',messages.unavailable))])
        .then(response=>{const hold=changed();return hold?answer(hold,messages[hold]):response;})
        .finally(()=>{clearTimeout(timer);bridge.release(signal);setActive(null,token);});
    return {initial:answer('pending','Candle is reading the selected measurements on this device…'),settled};
}

const transport={
    programs:'Inspect the program map and PIDs for this deck.',
    continuity:'Check continuity counters for the selected recording.'
};
const choices={
    'transport.a':transport, 'transport.b':transport
};
const messages={
    measured:'Showing measurements. A local suggestion is optional.',
    scan:'The scan found transport error flags. No model request was sent.',
    pending:'Checking the selected local model…',
    ready:'Suggested check selected locally. The report supplies the measurements.',
    missing:'Choose a scanned MPEG-TS tape under Ask about, then ask again.',
    unavailable:'Candle could not finish on this device. The measurements are still available.',
    absent:'Choose both local files in Models before asking for a suggestion.',
    unreadable:'A local file is empty or unavailable. Choose both files again in Models.',
    incompatible:'This model or runtime is unsupported on this device.',
    untrusted:'These files do not match the supported model. Choose the exact pair in Models.',
    rejected:'The suggested check did not match this reading. Try again.',
    timeout:'The local model timed out. Try again.',
    busy:'Recording or encoding has priority. Ask again when it finishes.',
    canceled:'Local answer canceled.',
    stale:'The report or selection changed. Ask again.'
};

function exact(value,expected) {
    return value && typeof value==='object' && !Array.isArray(value) &&
        Object.keys(value).length===Object.keys(expected).length &&
        Object.entries(expected).every(([k,v])=>Object.hasOwn(value,k) && value[k]===v);
}

// The application selects the reading. No question, history, names, captions,
// free text or underlying report objects cross the bridge.
function focus(report,field) {
    if (!report || typeof field!=='string' || !Object.hasOwn(choices,field)) return null;
    const row=measurementRows(report).find(r=>r.id===field);
    if (!row || row.value==null) return null;
    const scan=report.mux[row.source.side];
    const data={field,values:[row.value],packets:scan.packets};
    const known=n=>Number.isSafeInteger(n) && n>=0?n:'unknown';
    const text=fieldEvidence(row)+' Programs · '+known(scan.programs)+'. PIDs · '+known(scan.pids)+'.';
    return {text,source:row.source,data};
}

// current() is owned by the app. It supplies the report, monotonically
// increasing revision, Focus field, explicit selection and capture/encode
// activity. Call refresh() synchronously on changes, especially when a
// recording starts. Ignore stale completions rather than replacing a new answer.
export function candleAnswers({current,bridge,timeoutMs=30000}) {
    if (!Number.isSafeInteger(timeoutMs) || timeoutMs<1 || timeoutMs>30000) throw new RangeError();
    const approved=webChoice;
    let active;
    function cancel(){active?.job.abort('canceled');}
    function refresh() {
        const hold=active?.changed();
        if (hold) active.job.abort(hold);
    }
    // Only a local text worker receives the question. The suggestion-only bridge accepts totals.
    function ask(question='',whole=false) {
        if (bridge?.explain) return localExplanation({current,bridge,active,question,whole,timeoutMs:timeoutMs===30000?120000:timeoutMs,
            setActive:(next,prior)=>{if(!prior||active===prior)active=next;}});
        active?.job.abort('stale');
        const {report,revision,field:choice,selection,busy}=current();
        const direct=transportErrorReading(question,report?.mux,choice);
        const field=direct?direct.field:choice;
        const reading=focus(report,field);
        const result=(state,check)=>({
            state,message:messages[state],
            text:state==='stale'?'':direct?.text??reading?.text??'',
            source:state==='stale'?null:reading?.source??null,
            suggestion:state==='scan'
                ? 'Compare TEI counts for Tape '+reading.source.side.toUpperCase()+' in MPEG-TS → PIDs.'
                : check?choices[field][check]:null
        });
        function immediate(state) {
            const initial=result(state);
            return {initial,settled:Promise.resolve(initial)};
        }
        if (!reading || !Number.isSafeInteger(revision) || revision<0) return immediate('missing');
        if (selection==null || selection==='measurements') return immediate('measured');
        if (selection!==approved.id) return immediate('untrusted');
        if (busy!==false) return immediate('busy');
        // The aggregate prompt cannot distinguish TEI flags from continuity
        // gaps. Use this tape's measured split before starting any model.
        const scan=direct?.field && report.mux[reading.source.side];
        if (scan?.cc===0 && Number.isSafeInteger(scan.tei) && scan.tei>0 && scan.tei<=scan.packets)
            return immediate('scan');
        if (typeof bridge?.inspect!=='function' || typeof bridge?.suggest!=='function')
            return immediate('unavailable');

        const job=new AbortController(), {signal}=job;
        active={job,changed};
        const stopped=new Promise(resolve=>signal.addEventListener('abort',()=>resolve(result(signal.reason)),{once:true}));
        const timer=setTimeout(()=>job.abort('timeout'),timeoutMs);
        function changed() {
            const now=current();
            if (job!==active?.job || revision!==now.revision || selection!==now.selection ||
                choice!==now.field || focus(now.report,field)?.text!==reading.text) return 'stale';
            // CC and TEI can change while the aggregate stays constant.
            const next=transportErrorReading(question,now.report?.mux,choice);
            if (next?.text!==direct?.text || next?.field!==direct?.field) return 'stale';
            if (signal.aborted) return signal.reason;
            return now.busy===false?null:'busy';
        }
        async function run() {
            const initialHold=changed();
            if (initialHold) return result(initialHold);
            const {id:model,recordSha256}=approved;
            const status=await bridge.inspect({model,recordSha256},signal);
            const hold=changed();
            if (hold) return result(hold);
            if (status?.state==='unreadable') return result('unreadable');
            if (['absent','unavailable','busy','incompatible'].includes(status?.state)) return result(status.state);
            if (!exact(status,webReceipt)) return result('untrusted');
            const request=crypto.randomUUID();
            const response=await bridge.suggest({
                model,recordSha256,request,reading:reading.data,checks:Object.keys(choices[field])
            },signal);
            if (response?.state==='busy') return result('busy');
            if (['unavailable','incompatible','untrusted'].includes(response?.state)) return result(response.state);
            const check=response?.check;
            if (typeof check!=='string' || !Object.hasOwn(choices[field],check) ||
                !exact(response,{request,recordSha256,field,check})) return result('rejected');
            return result('ready',check);
        }
        // Let the host render the reading and invalidate this request before
        // opening even the local bridge.
        const work=Promise.resolve().then(run).catch(()=>result('unavailable'));
        const settled=Promise.race([work,stopped]).then(answer=>{
            const hold=changed();
            return hold?result(hold):answer;
        }).finally(()=>{
            clearTimeout(timer);
            bridge.release(signal);
            if (active?.job===job) active=null;
        });
        return {initial:result('pending'),settled};
    }
    return {ask,cancel,refresh};
}
