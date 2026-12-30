import assert from 'node:assert/strict';
import {test} from 'node:test';
import {candleAnswers} from '../../lab/videobench/candle-answers.js';
import {webChoice} from '../../lab/videobench/candle-web.js';

const q='How many continuity errors and TEI flags?';
function fixture(){
    const a={packets:297,cc:0,tei:2,errors:[1,1],pids:5,programs:1};
    const b={...a,cc:1,tei:1};
    const view={field:'transport.a',selection:webChoice.id,report:{mux:{a,b}},revision:3,busy:false};
    const sent=[],bridge={
        inspect(v){sent.push(v);return {state:'absent'};},
        suggest(v){sent.push(v);throw Error('No model expected');},
        release(){}
    };
    return {ui:candleAnswers({current:()=>view,bridge}),a,b,view,sent,bridge};
}
test('same aggregate, split selected by deck before model work',async()=>{
    const {ui,a,b,view,sent}=fixture();
    const r=ui.ask(q);
    assert.equal(r.initial.state,'scan');
    const out=await r.settled;
    assert.equal(out.text,'Tape A · 0 continuity errors · 2 transport error indicators · 297 packets scanned.');
    assert.equal(out.suggestion,'Compare TEI counts for Tape A in MPEG-TS → PIDs.');
    assert.match(out.message,/No model request/);
    assert.deepEqual(sent,[]);
    view.field='transport.b';ui.refresh();
    assert.equal((await ui.ask('CC errors on Tape A?').settled).state,'missing');
    assert.equal(sent.length,0);
    assert.equal((await ui.ask(q).settled).state,'absent');
    assert.equal(sent.length,1);
    b.cc=0;b.tei=2;view.revision++;
    const next=await ui.ask(q).settled;
    assert.equal(next.suggestion,'Compare TEI counts for Tape B in MPEG-TS → PIDs.');
    assert.equal(sent.length,1);
    view.field='';
    assert.equal((await ui.ask(q).settled).state,'missing');
    assert.equal((await ui.ask('TEI on Tape B?').settled).state,'scan');
    assert.equal(sent.length,1);
});
test('an unknown, unmeasured, zero or invalid value cannot imply TEI flags',async()=>{
    const {ui,a,sent,view}=fixture();
    for(const n of [undefined,null,-1,Infinity,1.2,298]){
        a.tei=n;
        assert.equal((await ui.ask(q).settled).state,'missing');
        assert.equal(sent.length,0);
    }
    a.tei=2;
    view.busy=true;
    assert.equal((await ui.ask(q).settled).state,'busy');
    view.busy=false;view.selection=null;
    assert.equal((await ui.ask(q).settled).state,'measured');
    view.selection='bad';
    assert.equal((await ui.ask(q).settled).state,'untrusted');
    assert.equal(sent.length,0);
    view.selection=webChoice.id;
    a.tei=0;a.errors=[0,0];
    assert.equal((await ui.ask(q).settled).state,'absent');
    assert.equal(sent.length,1);
});
test('new split invalidates pending work and explicit stop leaves the direct measurement intact',async()=>{
    const {ui,view,a,bridge}=fixture();
    let release;
    bridge.inspect=()=>new Promise(r=>release=()=>r({state:'absent'}));
    const start=async()=>{
        a.cc=1;a.tei=1;view.revision++;ui.refresh();
        const reply=ui.ask(q);
        await new Promise(r=>setImmediate(r));
        assert.equal(reply.initial.state,'pending');
        return reply;
    };
    const held=await start();
    ui.cancel();release();
    const stop=await held.settled;assert.equal(stop.state,'canceled');
    assert.match(stop.text,/1 continuity error · 1 transport error indicator/);
    assert.equal(stop.suggestion,null);
    const stale=await start();
    a.cc=0;a.tei=2;ui.refresh();
    const good=ui.ask(q);release();
    assert.equal((await stale.settled).state,'stale');
    assert.equal((await good.settled).state,'scan');
});
