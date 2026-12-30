import assert from 'node:assert/strict';
import {test} from 'node:test';
import {candleAnswers,candleContext} from '../../lab/videobench/candle-answers.js';
import {webChoice,webReceipt} from '../../lab/videobench/candle-web.js';

const question='How many continuity errors and TEI flags are in Tape B?';
const good='Tape B contains 2 continuity errors and 3 TEI flags.';
function fixture(){
    const b={packets:297,cc:2,tei:3,errors:[5],pids:5,programs:1,name:'sensitive'};
    const report={mux:{b},result:{metadata:[null,{width:640,height:360,name:'secret'}]}};
    const view={report,field:'transport.b',selection:webChoice.id,revision:3,busy:false};
    const sent=[],bridge={
        inspect:()=>webReceipt,
        explain(payload){sent.push(payload);return reply(payload,good);},
        release(){}
    };
    return {ui:candleAnswers({current:()=>view,bridge}),view,sent,bridge,b};
}
function reply({request,field},text){
    return {request,field,text,used:1,recordSha256:webChoice.recordSha256};
}

test('one reading or whole report, only measurements and the current question',async()=>{
    const {ui,view,sent}=fixture();
    assert.equal((await ui.ask(question).settled).state,'ready');
    assert.deepEqual(Object.keys(sent[0]).sort(),['facts','field','question','request']);
    assert.equal(sent[0].question,question);
    assert.match(sent[0].facts,/2 continuity errors, 3 TEI/);
    assert.doesNotMatch(sent[0].facts,/640|secret|sensitive/);
    const value=candleContext(view.report,'format.b','Picture?');
    assert.match(value.facts,/640 × 360/);
    assert.doesNotMatch(value.facts,/TEI|secret/);
    await ui.ask('',true).settled;
    assert.equal(sent[1].field,'');
    assert.match(sent[1].facts,/640 × 360/);
    assert.match(sent[1].facts,/297 packets/);
    assert.doesNotMatch(sent[1].facts,/secret|sensitive/);
});
test('reject a number next to the wrong label, unknown values and links',async()=>{
    const {ui,bridge}=fixture();
    for(const text of ['There are 297 continuity errors and 3 transport error indicators (TEI) in Tape B.',
        'TEI flags: 2','3 CC errors','Tape A contains 2 continuity errors.','900 packets','Visit https://example.invalid']){
        bridge.explain=p=>reply(p,text);
        const r=await ui.ask(question).settled;
        assert.equal(r.state,'rejected',text);
        assert.equal(r.generated,false);
        assert.match(r.text,/2 continuity errors · 3 transport error indicators/);
    }
});
test('missing section, conflicting deck and busy encoder do not enter model',async()=>{
    const {ui,view,sent}=fixture();
    assert.equal((await ui.ask('CC errors in Tape A?').settled).state,'missing');
    view.field='format.a';
    assert.equal((await ui.ask('Width?').settled).state,'missing');
    view.busy=true;
    assert.equal((await ui.ask('',true).settled).state,'busy');
    assert.equal(sent.length,0);
});
test('new report, amended measurement, selection and recording invalidate running work',async()=>{
    for(const [change,reason] of [[v=>v.revision++,'stale'],[v=>v.report.mux.b.cc++,'stale'],
        [v=>v.field='format.b','stale'],[v=>v.busy=true,'busy']]){
        const {ui,bridge,view}=fixture();
        let complete,started;
        const ready=new Promise(r=>started=r);
        bridge.explain=p=>new Promise(r=>{complete=()=>r(reply(p,good));started();});
        const pending=ui.ask(question);
        await ready;
        change(view);
        ui.refresh();
        complete();
        const r=await pending.settled;
        assert.equal(r.state,reason);
        assert.equal(r.generated,false);
    }
});
test('report differences outrank a blanket claim of identical tapes',async()=>{
    const {ui,view,bridge}=fixture();
    view.field='';
    const {mux}=view.report;
    mux.a={...mux.b,packets:3507,cc:0,tei:0,errors:[0]};
    Object.assign(mux.b,{packets:3515,cc:1,tei:0,errors:[1]});
    view.report.captions={a:{teletext:true,changes:6},b:{teletext:true,changes:8}};
    bridge.explain=p=>reply(p,'The comparison found no differences between the two tapes.');
    const result=await ui.ask('What did the comparison find on tapes A and B?').settled;
    assert.equal(result.state,'rejected');
    assert.match(result.text,/Continuity error count differs \(A 0, B 1\)/);
    assert.match(result.text,/Teletext change count differs \(A 6, B 8\)/);
    assert.match(result.text,/Packet count differs \(A 3507, B 3515\)/);
});
test('list numbering is separate from the checked counts',async()=>{
    const {ui,bridge}=fixture();
    bridge.explain=p=>reply(p,'1. Tape B has 2 continuity errors and 3 TEI flags.\n2. Check those packets.');
    assert.equal((await ui.ask(question).settled).state,'ready');
    bridge.explain=p=>reply(p,'1. Tape B has 297 continuity errors.\n2. Check those packets.');
    assert.equal((await ui.ask(question).settled).state,'rejected');
});
test('program count is scoped separately from the tape total in a local summary',async()=>{
    const {ui,bridge,b}=fixture();
    b.services=[{program:101,streams:[{pid:256,kind:'video',packets:277}]}];
    for(const [count,state] of [[277,'ready'],[297,'rejected']]){
        bridge.explain=p=>({...reply(p,'1. Tape B has 2 continuity errors and 3 TEI flags.\n2. Program 101 has '+count+' packets.'),used:3});
        assert.equal((await ui.ask('',true).settled).state,state);
    }
});
