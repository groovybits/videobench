// SPDX-License-Identifier: LGPL-2.1-or-later
// Run the report question and writer-switch handlers with a deferred reply.
// Scalar packet counts only. No browser, model, recordings or network.
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {runInNewContext} from 'node:vm';
import * as measurements from '../../lab/videobench/gsi-browser.js';
import {jointReading,jointReply,missingReading} from '../../lab/videobench/report-model.js';

const src=readFileSync(new URL('../../lab/videobench/bench.js',import.meta.url),'utf8');
const section=(start,end)=>src.slice(src.indexOf(start),src.indexOf(end,src.indexOf(start)));
const handlers=section('function answerMode(', 'function updatePromptPreview(')+
    section('function openFinding(', "$('gi-cancel').onclick=")+
    section('async function askReport(', "$('gi-read').onclick=")+
    section("$('gi-model').onchange=", "$('gi-auto-write').onchange=");

function setup(focused=false) {
    const elements=new Map(),noop=()=>{};
    function $(id) {
        if (!elements.has(id)) elements.set(id,{value:'',textContent:'',hidden:false,
            selectedOptions:[{textContent:'Plain'}],getClientRects:()=>[],querySelector:()=>null,
            replaceChildren:noop,append:noop});
        return elements.get(id);
    }
    const mux={b:{packets:137,pids:8,errors:[0,1,0]}};
    const readings=()=>({mux});
    const field=()=>measurements.measurementRows(readings()).find(r=>r.id==='transport.b');
    const reply=Promise.withResolvers();
    const calls=[];
    $('gi-model').value='local';
    $('gsi-question').value='How many packets?';
    const app={...measurements,jointReading,jointReply,missingReading,$,AbortController,
        document:{createElement:()=>({append:noop})},answerFacts:null,guideRevision:0,reportRevision:0,
        candleMac:null,nativeNotes:null,nativeWriter:false,previousMode:'local',candleDraftPending:false,packetAnswerFocus:null,guideJob:null,result:null,autoWrite:null,trial:{},focusChoice:{},
        guideAdvice:{muxError:'Inspect the packets.'},sides:['a','b'],muxReadings:mux,readings,
        vmaf:{summary:()=>null},meter:{finding:()=>null},explainPreview:noop,nativeNoteKey:()=>'muxError',
        focusedReading:q=>focused?{row:field(),...measurements.fieldQuestion(field(),q)}:null,
        promptPreferences:()=>({}),writerMode:mode=>mode==='local',writerName:()=>'Test writer',
        withModelActivity:(_,run)=>run(),writeReport:(...args)=>{calls.push(args);return reply.promise;},
        linkSources:noop,modelIssue:noop,appleBlocked:noop,pauseSections:noop,rememberAnswer:noop,updateComposer:noop,
        findingPlan:{clear:noop,show:noop},refreshWriterButton:noop,explainSections:noop,
        guideMode:noop,guideIdle:noop,stopWriting:noop,draftPost:'Draft'};
    const ask=runInNewContext(handlers+'\naskReport',app);
    return {app,$,calls,reply,start:()=>ask({isTrusted:true})};
}

for (const focused of [false,true]) {
    const {$,calls,reply,start}=setup(focused);
    const done=start();
    assert.equal(calls.length,1);
    $('gi-model').value='standard';
    $('gi-model').onchange();
    assert.ok(calls[0][3].aborted);
    reply.resolve('Inspect the late suggestion.');
    await done;
    const text=$('gi-advice').textContent;
    console.log(focused?'Focused':'Whole report',$('gi-from').textContent,$('gi-status').textContent,text);
    assert.equal($('gi-advice').hidden,false,'keep measurements visible after writer change');
    assert.match(text,/137 packets/);
    assert.match(text,/1 mux error\b/);
    assert.doesNotMatch(text,/late suggestion/);
    assert.match($('gi-from').textContent,/Measur/);
    assert.match($('gi-status').textContent,/Model changed/);
    assert.equal($('gsi-question').value,'How many packets?');
    assert.equal(calls.length,1);
    assert.equal($('gi-read').disabled,false);
}
{
    const {$,reply,start}=setup();
    const done=start();
    reply.reject(new Error('unavailable'));
    await done;
    assert.match($('gi-advice').textContent,/137 packets/);
    assert.match($('gi-status').textContent,/Showing measurements/);
}
{
    const {$,calls,start}=setup();
    $('gsi-question').value='Is there audio drift?';
    await start();
    assert.equal(calls.length,0);
    assert.match($('gi-advice').textContent,/drift is unknown/);
}
for (const focused of [false,true]) {
    const {app,$,reply,start}=setup(focused);
    const done=start();
    assert.match($('gi-advice').textContent,/137 packets/);
    app.reportRevision++;
    reply.resolve('Inspect a superseded packet scan.');
    await done;
    assert.ok($('gi-advice').hidden);
    assert.match($('gi-status').textContent,/changed/);
    assert.equal($('gsi-question').value,'How many packets?');
}
for (const focused of [false,true]) {
    const {app,$,reply,start}=setup(focused);
    const done=start();
    app.guideJob.abort();
    reply.resolve('Inspect the canceled suggestion.');
    await done;
    assert.match($('gi-status').textContent,/canceled/);
    assert.match($('gi-advice').textContent,/137 packets/);
    assert.doesNotMatch($('gi-advice').textContent,/canceled suggestion/);
}
{
    const {app,$,reply,start}=setup();
    app.nativeWriter=true;
    const done=start();
    reply.resolve('Inspect the affected PIDs.');
    await done;
    assert.equal($('gi-advice').textContent,'Inspect the affected PIDs.');
    assert.equal($('gsi-question').value,'');
}
{
    const {$,reply,start}=setup();
    const done=start();
    const measured=$('gi-advice').textContent;
    assert.match(measured,/137 packets/);
    reply.resolve('Inspect the affected PIDs.');
    await done;
    assert.equal($('gi-advice').textContent,measured+'\n\nBrowser suggestion · Inspect the affected PIDs.');
    assert.equal($('gsi-question').value,'');
}
console.log('PASS 10 cases. Writer changes, delayed replies, unavailable writer, missing drift, replaced reports, cancellation and normal completion.');
