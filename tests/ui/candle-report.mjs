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

test('questions about missing or conflicting tapes never start a worker',async()=>{
    for(const [side,other] of [['A','B'],['B','A']]){
        const {ui,view,sent,bridge}=fixture();
        const filled=other==='A'?0:1;
        const metadata=[null,null],audioTracks=[null,null];
        metadata[filled]={width:640,height:360};
        audioTracks[filled]={peakDb:-10.08};
        view.report={result:{metadata,audioTracks}};
        bridge.inspect=()=>assert.fail('a missing reading must not load a model');
        for(const [field,q] of [['','What is the width on Tape '+side+'?'],
            ['','What is the peak of deck '+side+'?'],['','What is the width on '+side+'?'],
            ['format.'+other.toLowerCase(),'What is Tape '+side+'’s height?'],
            ['','Compare both tapes'],['','Compare the dimensions on tapes A and B']]){
            view.field=field;
            const value=await ui.ask(q).settled;
            assert.equal(value.state,'missing');
            assert.match(value.text,new RegExp('Tape '+side));
            assert.doesNotMatch(value.text,/640|10\.08/);
        }
        metadata[1-filled]={width:1280,height:720};
        assert.equal((await ui.ask('What is Tape '+side+' peak?').settled).state,'missing');
        assert.equal(sent.length,0);
    }
});

test('a named picture uses only its own dimensions even with both tapes loaded',async()=>{
    const {ui,view,bridge}=fixture();
    view.field='';
    view.report.result.metadata[0]={width:1280,height:720};
    const q='What is the width on Tape A?';
    bridge.explain=p=>{
        assert.match(p.facts,/Picture A width: 1280 px/);
        assert.doesNotMatch(p.facts,/640|297|Tape B/);
        return reply(p,'Tape A is 1280 pixels wide.');
    };
    const a=await ui.ask(q).settled;
    assert.equal(a.state,'ready');
    assert.doesNotMatch(a.text,/640|297/);
    bridge.explain=p=>reply(p,'Tape A is 720 pixels wide.');
    assert.equal((await ui.ask(q).settled).state,'rejected');
    bridge.explain=p=>{
        assert.match(p.facts,/Picture A height: 720 px/);
        assert.doesNotMatch(p.facts,/1280/);
        return reply(p,'Tape A is 720 pixels high.');
    };
    assert.equal((await ui.ask('What is the height of Tape A?').settled).state,'ready');
    bridge.explain=p=>reply(p,'Tape B is 1280 pixels wide.');
    assert.equal((await ui.ask(q).settled).state,'rejected');
});

test('digital silence comes from the selected samples, never a model or the other deck',async()=>{
    const {view,ui,sent}=fixture();
    view.field='';
    const silent={frames:48000,peakDb:-Infinity,rmsDb:-Infinity,start:2,duration:1};
    const tone={frames:48000,peakDb:-9.33,rmsDb:-12.34};
    view.report.result.audioTracks=[silent,tone];
    for(const side of ['A','B']){
        const other=side==='A'?'B':'A';
        for(const field of ['', 'audio.'+side.toLowerCase()]){
            view.field=field;
            const answer=await ui.ask('Was the audio on '+side+' digitally silent?').settled;
            assert.equal(answer.state,'measured');
            assert.equal(answer.generated,false);
            assert.match(answer.text,side==='A'?/Tape A.*all measured samples were zero.*2–3 s/i:/Tape B.*-9.33 dBFS/);
            assert.doesNotMatch(answer.text,new RegExp('Tape '+other));
        }
    }
    const short=await ui.ask('Is A digitally silent?').settled;
    assert.match(short.text,/Tape A/);
    assert.doesNotMatch(short.text,/Tape B/);
    assert.match(candleContext(view.report,'audio.b','Is a sample peak available?').facts,/-9.33/);
    const q='Was the audio on Tape B digitally silent?';
    view.field='audio.a';
    assert.equal((await ui.ask(q).settled).state,'missing');
    view.field='';
    for(const track of [null,{...silent,frames:0},{peakDb:-Infinity}]){
        view.report.result.audioTracks[1]=track;
        assert.equal((await ui.ask(q).settled).state,'missing');
    }
    assert.equal(sent.length,0);
});

test('a playback copy on one deck cannot change the other deck’s picture evidence',async()=>{
    const {view,ui,sent}=fixture();
    view.field='';
    const r=view.report.result;
    r.metadata=[{width:480,height:270},{width:352,height:198}];
    r.proxy=true;
    for(const copy of ['a','b']){
        const orig=copy==='a'?'b':'a';
        r.proxyTapes=[copy];
        const name=copy.toUpperCase(),other=orig.toUpperCase();
        const q='What were the original dimensions of Tape '+name+'?';
        for(const field of ['', 'format.'+copy]){
            view.field=field;
            const a=await ui.ask(q).settled;
            assert.equal(a.state,'missing');
            assert.match(a.text,/playback copy/i);
            assert.doesNotMatch(a.text,/352|480/);
        }
        view.field='';
        const original=candleContext(view.report,'','What was the original width on '+other+' in pixels?');
        assert.match(original.facts,/Loaded video/);
        assert.doesNotMatch(original.facts,/Playback copy/);
        assert.deepEqual(original.selectedIds,['format.'+orig]);
        assert.match(candleContext(view.report,'','What is the preview width on '+name+' in pixels?').facts,/Playback copy/);
    }
    assert.equal(sent.length,0);
});
