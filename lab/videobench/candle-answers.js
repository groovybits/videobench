import {webChoice,webReceipt} from './candle-web.js';
// The worker verifies both local files against the supported model record.
import {measurementRows,fieldEvidence,transportErrorReading} from './gsi-browser.js?v=studio170';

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
    missing:'Choose a scanned MPEG-TS tape in Focus, then ask again.',
    unavailable:'The local Candle worker is unavailable. Check this device.',
    absent:'Choose both local files in Models before asking for a suggestion.',
    unreadable:'A local file is empty or unavailable. Choose both files again in Models.',
    incompatible:'This model or runtime is unsupported on this device.',
    untrusted:'These files do not match the supported model. Choose the exact pair in Models.',
    rejected:'The suggested check did not match this reading. Try again.',
    timeout:'The local model timed out. Try again.',
    busy:'Recording or encoding has priority. Ask again when it finishes.',
    canceled:'Suggestion canceled.',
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
    // Resolve the question in the page. Only the existing aggregate reading
    // may cross the bridge, never the wording or the per-category answer.
    function ask(question='') {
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
