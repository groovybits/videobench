// Exercise the native player setup and Send handlers with controlled WK replies.
// No device, browser, language model, user settings or network.
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {runInNewContext} from 'node:vm';
import {test} from 'node:test';
import * as counts from '../../lab/videobench/gsi-browser.js';
import * as writers from '../../lab/videobench/report-model.js';

const player=name=>readFileSync(new URL('../../lab/videobench/'+name,import.meta.url));
const src=player('bench.js').toString();
const section=(a,b)=>{
    const i=src.indexOf(a),j=src.indexOf(b,i);
    assert.ok(i>=0 && j>i,a);
    return src.slice(i,j);
};
const handlers=section('const nativeWriter=', 'if (appleWeb) {')+
    section('function writerName()', 'function updatePromptPreview(')+
    section('async function writeReport(', '// A checked direct delivery')+
    section('function openFinding(', "$('gi-cancel').onclick=")+
    section('function updateComposer(', "$('gi-read').onclick=")+
    section('let previousMode;', "$('report-auto-apple').onchange=")+
    section('mountModelSetup($,ready=>','if(nativeModels)')+
    '\n({askReport,nativeWriter,appleMobile,appleWeb})';

// Independent count on this payload-only fixture. The generated tape exercises
// combined counters without treating either count as evidence of network loss.
const bytes=player('candle-example-297.ts'),last=new Map();
let cc=0,tei=0;
for(let i=0;i<bytes.length;i+=188){
    assert.equal(bytes[i],0x47);
    if(bytes[i+1]&128)tei++;
    const pid=(bytes[i+1]&31)*256+bytes[i+2],n=bytes[i+3]&15;
    if(pid===8191 || !(bytes[i+3]&16))continue;
    if(last.has(pid) && n!==(last.get(pid)+1)%16)cc++;
    last.set(pid,n);
}
const scan={packets:bytes.length/188,cc,tei,errors:[cc+tei]};
assert.deepEqual(scan,{packets:297,cc:2,tei:3,errors:[5]});
const checks='How many continuity errors and TEI flags are on Tape A?';
const expected='Tape A · 2 continuity errors · 3 transport error indicators · 297 packets scanned.';
const noop=()=>{};
let post;
globalThis.webkit={messageHandlers:{videoBenchNotes:{postMessage:body=>post(body)},videoBenchRecord:{}}};
const {mountModelSetup,nativeNotes}=await import('../../lab/videobench/experiment.js?v=studio0613');

async function setup(device,state) {
    const calls=[],nodes=new Map(),mux={a:scan};
    const document=globalThis.document=Object.assign(new EventTarget(),{createElement:()=>({append:noop})});
    const window=globalThis.window=new EventTarget();
    function $(id){
        if(!nodes.has(id))nodes.set(id,Object.assign(new EventTarget(),{id,hidden:false,value:'',textContent:'',
            selectedOptions:[{textContent:'Plain'}],isConnected:true,open:false,getClientRects:()=>[],replaceChildren:noop,
            setAttribute:noop,scrollIntoView:noop,querySelector:()=>null,append:noop,focus:noop,click(){this.onclick?.();}}));
        return nodes.get(id);
    }
    const menu=$('gi-model'),field=$('gsi-question');
    menu.value='standard';
    menu.querySelector=q=>q.includes('"local"')?$('local'):null;
    menu.addEventListener('change',()=>menu.onchange?.());
    $('model-setup').querySelector=()=>$('summary');
    $('gi-answer').hidden=true;
    $('prompt-task').value='explain';
    $('gi-style').value='plain';
    let reply='Inspect the affected PIDs.';
    post=async body=>{
        calls.push(body);
        if(body.op==='modelAvailability')return state;
        if(body.op==='answerReport')return reply;
        throw Error(body.op);
    };
    const app={...counts,...writers,mountModelSetup,nativeNotes,desktop:null,
        navigator:{userAgent:device==='iPhone'?'iPhone':'Macintosh',platform:device==='iPhone'?'iPhone':'MacIntel',maxTouchPoints:5},
        $,document,window,AbortController,Event,queueMicrotask,guideRevision:0,reportRevision:0,
        candleDraftPending:false,packetAnswerFocus:null,guideJob:null,result:null,autoWrite:null,trial:{},focusChoice:{value:''},nativeModels:null,
        guideAdvice:{muxError:'Inspect packets.'},sides:['a','b'],muxReadings:mux,readings:()=>({mux}),
        vmaf:{summary:()=>null},meter:{finding:()=>null},explainPreview:noop,nativeNoteKey:()=>'muxError',
        focusedReading:noop,withModelActivity:(_,run)=>run(),
        linkSources:noop,pauseSections:noop,rememberAnswer:noop,findingPlan:{clear:noop,show:noop},
        refreshWriterButton:noop,explainSections:noop,guideIdle:noop,stopWriting:noop,draftPost:'Draft',
        updateOverview:noop,focusVisibility:noop,refreshWritingTools:noop,updatePromptPreview:noop,
        hasLiveInput:()=>false,questionContext:noop,candleBridge:null,candleMac:null};
    const {askReport:ask,nativeWriter,appleMobile,appleWeb}=runInNewContext(handlers,app);
    assert.ok(appleMobile && nativeWriter && !appleWeb);
    const done=async()=>{await new Promise(r=>setImmediate(r));assert.equal($('model-check').disabled,false);};
    await done();
    assert.match($('summary').textContent,/Apple Intelligence/);
    assert.equal($('model-install').hidden,true);
    return {$,menu,field,calls,answer:text=>{reply=text;},async send(text){
        field.value=text;field.dispatchEvent(new Event('input'));
        await ask({isTrusted:true});
        return {body:$('gi-advice').textContent,from:$('gi-from').textContent,status:$('gi-status').textContent};
    },async resume(next){
        state=next;
        document.hidden=true;document.dispatchEvent(new Event('visibilitychange'));
        document.hidden=false;document.dispatchEvent(new Event('visibilitychange'));
        await done();
    }};
}

for(const device of ['iPhone','iPad']){
    test(device+' unavailable with an existing scan',async()=>{
        const t=await setup(device,'unavailable');
        assert.equal(t.menu.value,'standard');
        assert.match(t.$('apple-model-status').textContent,/unavailable/);
        assert.equal(t.$('apple-check').hidden,false);
        const a=await t.send(checks);
        assert.equal(a.body,expected);
        assert.match(a.from,/Measur/);
        assert.match(a.status,/No model request/);
        assert.deepEqual(t.calls.map(x=>x.op),['modelAvailability']);
    });
    test(device+' unavailable first, draft protected on return',async()=>{
        const t=await setup(device,'disabled');
        assert.equal(t.menu.value,'standard');
        assert.match(t.$('apple-model-status').textContent,/off.*Settings/);
        t.field.value=checks;t.field.dispatchEvent(new Event('input'));
        await t.resume('available');
        assert.equal(t.menu.value,'standard');
        assert.equal(t.field.value,checks);
        assert.equal((await t.send(checks)).body,expected);
        assert.deepEqual(t.calls.map(x=>x.op),['modelAvailability','modelAvailability']);
    });
    test(device+' ready and later disabled with a tape',async()=>{
        const t=await setup(device,'available');
        assert.equal(t.menu.value,'local');
        assert.equal(t.$('gi-auto-write').checked,true);
        await t.resume('disabled');
        assert.equal(t.menu.value,'local');
        assert.equal(t.$('gi-auto-write').checked,false);
        const measured=await t.send(checks);
        assert.match(t.$('answer-route').textContent,/Ask uses Measurements/);
        assert.equal(t.$('gi-read').textContent,'Summarize');
        console.log(device,'after Settings',JSON.stringify(measured));
        assert.equal(measured.body,expected);
        assert.match(measured.from,/Measur/);
        assert.match((await t.send('How many packets?')).body,/297 packets/);
        assert.deepEqual(t.calls.map(m=>m.op),['modelAvailability','modelAvailability']);
        await t.resume('available');
        assert.equal(t.menu.value,'local');
        const answer=await t.send('What should I inspect next?');
        assert.equal(t.calls.at(-1).op,'answerReport');
        assert.match(answer.status,/Apple Intelligence/);
        assert.match(answer.body,/Inspect the affected PIDs/);
    });
    test(device+' untouched return, verified reply and rejected claim',async()=>{
        const t=await setup(device,'preparing');
        assert.equal(t.menu.value,'standard');
        assert.match(t.$('apple-model-status').textContent,/preparing/);
        await t.resume('available');
        assert.equal(t.menu.value,'local');
        const written=await t.send(checks);
        console.log(device,'controlled response',JSON.stringify(written));
        assert.equal(t.calls.at(-1).op,'answerReport');
        assert.equal(t.calls.at(-1).evidence,expected);
        assert.match(t.calls.at(-1).instructions,/Use no numbers/);
        assert.equal(written.body,expected+'\n\nApple Intelligence suggestion · Inspect the affected PIDs.');
        assert.match(written.status,/Apple Intelligence/);
        t.answer('The tape is missing 297 packets.');
        const rejected=await t.send(checks);
        assert.equal(rejected.body,expected);
        assert.match(rejected.from,/Measur/);
        assert.match(rejected.status,/Showing measurements/);
        t.answer('The scan recorded 3 continuity errors and 2 transport error indicators.');
        const swapped=await t.send(checks);
        assert.equal(swapped.body,expected);
        assert.match(swapped.from,/Measur/);
        t.menu.value='standard';t.menu.dispatchEvent(new Event('change'));
        await t.resume('available');
        assert.equal(t.menu.value,'standard');
        assert.equal((await t.send(checks)).body,expected);
        assert.deepEqual(t.calls.map(c=>c.op),['modelAvailability','modelAvailability','answerReport','answerReport','answerReport','modelAvailability']);
    });
    test(device+' ready, unavailable reply and missing deck',async()=>{
        const t=await setup(device,'available');
        t.answer(null);
        const measured=await t.send(checks);
        console.log(device,'ready, no output',JSON.stringify(measured));
        assert.equal(measured.body,expected);
        assert.match(measured.from,/Measur/);
        assert.equal(t.calls.at(-1).op,'answerReport');
        const before=t.calls.length;
        const missing=await t.send('CC errors on Tape B?');
        assert.match(missing.body,/Tape B packet scan unavailable/);
        assert.equal(t.calls.length,before);
        assert.doesNotMatch(missing.body,/297/);
    });
}
