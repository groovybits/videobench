import assert from 'node:assert/strict';
import {test} from 'node:test';
import {macRoute} from '../../lab/videobench/candle-mac.js';

const q='How many continuity errors and TEI flags are in Tape B?';
const measured='Tape B · 2 continuity errors · 3 transport error indicators · 297 packets scanned.';
function fixture() {
    const b={packets:297,cc:2,tei:3,errors:[5],pids:5,programs:1,name:'private'};
    const report={mux:{b},result:{metadata:[null,{width:640,height:360,name:'secret'}]}};
    const view={report,field:'transport.b',selection:'mac',revision:3,priority:null};
    const sent=[],bridge={
        postMessage(m) {
            sent.push(m);
            if(m.op==='select')return {status:'selected',model:'qwen-15'};
            if(m.op==='explain')return new Promise(resolve=>{bridge.reply=suggestion=>resolve({id:m.id,status:'complete',suggestion});});
        }
    };
    const options={desktop:true,webkit:{messageHandlers:{videoBenchCandle:bridge}},current:()=>view};
    return {ui:macRoute(options),options,bridge,sent,view,b};
}
const tick=()=>new Promise(resolve=>setImmediate(resolve));

test('Mac caller needs both native handlers and an explicit choice',async()=>{
    const {ui,options,sent}=fixture();
    assert.equal(macRoute({...options,desktop:false}),null);
    assert.equal(macRoute({...options,webkit:{}}),null);
    const unconfigured=await ui.ask(q).settled;
    assert.equal(unconfigured.state,'absent');
    assert.equal(unconfigured.text,measured);
    assert.deepEqual(sent,[]);
    assert.equal(await ui.choose(),'qwen-15');
    assert.deepEqual(sent,[{op:'select'}]);
    assert.equal((await ui.ask('What was the missing peak?').settled).state,'unknown');
    assert.equal((await ui.ask('Open /tmp/user').settled).state,'invalid');
    assert.equal(sent.length,1);
    ui.clear();
    assert.equal(ui.ready(),false);
    assert.deepEqual(sent[1],{op:'clear'});
});

test('one reading, then whole report, without metadata strings',async()=>{
    const {ui,bridge,sent,view}=fixture();
    await ui.choose();
    const one=ui.ask(q);
    assert.equal(one.initial.text,measured);
    await tick();
    const message=sent[1];
    assert.deepEqual(Object.keys(message).sort(),['facts','id','op','question','revision','scope','tape']);
    assert.equal(message.op,'explain');
    assert.equal(message.tape,'b');
    assert.equal(message.question,q);
    assert.equal(message.facts,'Tape B packets scanned: 297\nTape B continuity errors: 2\nTape B TEI flags: 3');
    bridge.reply('There are 2 continuity errors and 3 TEI flags.');
    const ok=await one.settled;
    assert.equal(ok.text,measured);
    assert.equal(ok.generated,true);
    view.field='';
    const all=ui.ask('What is the width?');
    await tick();
    assert.equal(sent[2].scope,'Whole report');
    assert.match(sent[2].facts,/640 pixels/);
    assert.doesNotMatch(JSON.stringify(sent),/secret|private/);
    bridge.reply('640 pixels');
    assert.equal((await all.settled).state,'ready');
});
test('no swapped counts, new numbers or stale replies after an equal total',async()=>{
    const {ui,bridge,b}=fixture();
    await ui.choose();
    for(const value of ['3 continuity errors and 2 TEI flags','298 packets']) {
        const wait=ui.ask(q);
        await tick();
        bridge.reply(value);
        const denied=await wait.settled;
        assert.equal(denied.state,'rejected');
        assert.equal(denied.text,measured);
    }
    const wait=ui.ask(q);
    await tick();
    b.cc=3;b.tei=2;
    bridge.reply('2 continuity errors');
    assert.equal((await wait.settled).state,'stale');
});
test('recording and encoding preempt local answers and keep measurements',async()=>{
    for(const reason of ['encoding','capture']) {
        const {ui,bridge,view,sent}=fixture();
        await ui.choose();
        const wait=ui.ask(q);
        await tick();
        view.priority=reason;
        ui.refresh();
        assert.deepEqual(sent[2],{op:'cancel',id:sent[1].id,reason});
        bridge.reply('2 continuity errors');
        const held=await wait.settled;
        assert.equal(held.state,'busy');
        assert.equal(held.generated,false);
        assert.equal(held.text,measured);
        assert.equal((await ui.ask(q).settled).state,'busy');
        assert.equal(sent.length,3);
    }
});

test('program IDs are labels and program totals differ from tape totals',async()=>{
    const {ui,bridge,b}=fixture();
    b.services=[{program:101,streams:[{pid:256,kind:'video',packets:277}]}];
    await ui.choose();
    for(const [id,total,state] of [[101,277,'ready'],[101,297,'rejected'],[297,277,'rejected'],[101,101,'rejected']]){
        const job=ui.ask('',true);
        await tick();
        bridge.reply('Tape B has 2 continuity errors and 3 TEI flags. Program '+id+' has '+total+' packets.');
        assert.equal((await job.settled).state,state);
    }
});

test('a correction on the same tape cancels pending inference even if total errors stay equal',async()=>{
    const {ui,bridge,sent,b}=fixture();
    await ui.choose();
    const pending=ui.ask(q);
    await tick();
    ui.refresh();
    assert.deepEqual(sent.map(m=>m.op),['select','explain']);
    b.cc=3;
    b.tei=2;
    ui.refresh();
    ui.refresh();
    assert.deepEqual(sent[2],{op:'cancel',id:sent[1].id,reason:'cancel'});
    bridge.reply('2 continuity errors');
    assert.equal((await pending.settled).state,'stale');
    assert.equal(sent.length,3);
});
