import assert from 'node:assert/strict';
import {test} from 'node:test';
import {readFileSync} from 'node:fs';
import {macRoute,mountNativeModels} from '../../lab/videobench/candle-mac.js';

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
    assert.match(unconfigured.message,/Use Candle.*Download & use/);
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
    for(const value of ['3 continuity errors and 2 TEI flags','298 packets',
        'All 297 packets were delivered.','297 packets went missing.','All packets arrived intact.']) {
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

test('missing and conflicting named readings give guidance without a Mac request',async()=>{
    const {ui,view,sent}=fixture();
    view.field='';
    await ui.choose();
    for(const [field,question] of [
        ['', 'What is the width on Tape A?'],
        ['', 'What is the height on A?'],
        ['', 'How many packets were scanned on deck A?'],
        ['', 'What is the sample peak on Tape B?'],
        ['', 'Compare the dimensions on tapes A and B'],
        ['format.b','What is Tape A’s height?']
    ]) {
        view.field=field;
        const answer=await ui.ask(question).settled;
        assert.equal(answer.state,'missing');
        assert.match(answer.text,/Tape [AB] has no matching reading/);
        assert.doesNotMatch(answer.text,/640|360|297/);
    }
    assert.deepEqual(sent,[{op:'select'}]);
});

test('the Mac sees only the named tape and requested picture axis',async()=>{
    const {ui,view,sent,bridge}=fixture();
    await ui.choose();
    view.field='';
    async function ask(question,side,facts,response,state='ready') {
        const job=ui.ask(question);
        await tick();
        const request=sent.at(-1);
        assert.equal(request.op,'explain');
        assert.equal(request.tape,side);
        assert.equal(request.facts,facts);
        assert.equal(request.question,question);
        bridge.reply(response);
        const answer=await job.settled;
        assert.equal(answer.state,state);
        assert.equal(answer.generated,state==='ready');
        return answer;
    }
    const b='What is the width on Tape B?',a='What is the height of Tape A?';
    await ask(b,'b','Tape B width: 640 pixels','Tape B width: 640 pixels');
    view.report.result.metadata[0]={width:1280,height:720};
    await ask(b,'b','Tape B width: 640 pixels','Tape B width: 360 pixels','rejected');
    await ask(a,'a','Tape A height: 720 pixels','Tape A height: 720 pixels');
    await ask(a,'a','Tape A height: 720 pixels','Tape B height: 720 pixels','rejected');
    await ask(a,'a','Tape A height: 720 pixels','Tape A height: 1280 pixels','rejected');
    await ask(a,'a','Tape A height: 720 pixels','Tape A width: 720 pixels','rejected');
    await ask('What are the dimensions on deck A?','a',
        'Tape A width: 1280 pixels\nTape A height: 720 pixels','Tape A is 1280 by 720 pixels.');
});

test('a different tape cannot supply a missing answer while the Mac is working',async()=>{
    const {ui,view,sent,bridge}=fixture();
    await ui.choose();
    view.field='';
    view.report.result.metadata[0]={width:1280,height:720};
    const job=ui.ask('What is the width on Tape A?');
    await tick();
    assert.equal(sent.at(-1).facts,'Tape A width: 1280 pixels');
    view.report.result.metadata=[null,{width:1280,height:720}];
    ui.refresh();
    assert.deepEqual(sent.at(-1),{op:'cancel',id:sent[1].id,reason:'cancel'});
    bridge.reply('1280 pixels');
    assert.equal((await job.settled).state,'stale');
});

test('a named packet question cannot send the other tape’s scan or picture',async()=>{
    const {ui,view,bridge,sent}=fixture();
    view.field='';
    await ui.choose();
    const missing=await ui.ask('How many continuity errors and TEI flags are in Tape A?').settled;
    assert.equal(missing.state,'missing');
    assert.match(missing.text,/Tape A packet scan unavailable/);
    assert.deepEqual(sent,[{op:'select'}]);
    view.report.mux.a={packets:307,cc:0,tei:0,errors:[0],pids:4,programs:1};
    for(const [side,count,cc,tei] of [['A',307,0,0],['B',297,2,3]]) {
        const job=ui.ask('How many packets were scanned on Tape '+side+'?');
        await tick();
        const message=sent.at(-1);
        bridge.reply('Tape '+side+' packets scanned: '+count);
        assert.equal((await job.settled).state,'ready');
        assert.equal(message.tape,side.toLowerCase());
        assert.equal(message.facts,'Tape '+side+' packets scanned: '+count+'\nTape '+side+
            ' continuity errors: '+cc+'\nTape '+side+' TEI flags: '+tei);
    }
});

test('measured silence and unavailable original size never reach the Mac model',async()=>{
    const {ui,view,sent}=fixture();
    await ui.choose();
    view.field='';
    const r=view.report.result;
    r.audioTracks=[{peakDb:-Infinity,rmsDb:-Infinity,frames:96000},{peakDb:-9.33}];
    r.metadata=[{width:480,height:270},{width:352,height:198}];
    r.proxy=true;r.proxyTapes=['b'];
    const tone=await ui.ask('Was the audio on B digitally silent?').settled;
    assert.equal(tone.state,'measured');
    assert.match(tone.text,/Tape B.*-9.33 dBFS/);
    assert.doesNotMatch(tone.text,/Tape A/);
    const silent=await ui.ask('Is A digitally silent?').settled;
    assert.equal(silent.state,'measured');
    assert.match(silent.text,/Tape A.*samples were zero/);
    assert.doesNotMatch(silent.text,/Tape B/);
    const size=await ui.ask('What were the original dimensions of Tape B?').settled;
    assert.equal(size.state,'missing');
    assert.match(size.text,/playback copy/i);
    assert.deepEqual(sent,[{op:'select'}]);
});

test('only the playback tape carries a preview label, including the request key',async()=>{
    const {ui,view,sent,bridge}=fixture();
    view.field='';
    const r=view.report.result;
    r.metadata=[{width:480,height:270},{width:352,height:198}];
    r.proxy=true;r.proxyTapes=['b'];
    await ui.choose();
    const a=ui.ask('What is the width on A in pixels?');
    await tick();
    assert.equal(sent.at(-1).tape,'a');
    assert.equal(sent.at(-1).facts,'Tape A width: 480 pixels');
    assert.match(a.initial.text,/Loaded video/);
    bridge.reply('Tape A width: 480 pixels');
    assert.equal((await a.settled).state,'ready');
    const b=ui.ask('What is the preview width on B in pixels?');
    await tick();
    const message=sent.at(-1);
    assert.equal(message.tape,'b');
    assert.equal(message.facts,'Tape B preview width: 352 pixels');
    assert.match(b.initial.text,/Playback copy/);
    r.proxyTapes=['a'];
    ui.refresh();
    assert.deepEqual(sent.at(-1),{op:'cancel',id:message.id,reason:'cancel'});
    bridge.reply('352 pixels');
    assert.equal((await b.settled).state,'stale');
});

test('whole report binds native elementary packet labels to the right program',async()=>{
    const {ui,bridge,b}=fixture();
    b.packets=90000;
    b.services=[{program:101,streams:[{pid:256,kind:'video',packets:13704}]},
        {program:102,streams:[{pid:258,kind:'video',packets:11238}]}];
    await ui.choose();
    for(const [count,state] of [['13704','ready'],['13,704','ready'],['90000','rejected'],['11238','rejected']]){
        const job=ui.ask('',true);
        await tick();
        bridge.reply('Tape B program 101 elementary packets: '+count);
        assert.equal((await job.settled).state,state,count);
    }
});

test('a question about complete delivery cannot yield an unqualified yes or no',async()=>{
    const {ui,sent}=fixture();
    await ui.choose();
    const answer=await ui.ask('Were all packets delivered on Tape B?',true).settled;
    assert.equal(answer.state,'rejected');
    assert.match(answer.message,/delivery/);
    assert.match(answer.text,/297/);
    assert.deepEqual(sent.map(x=>x.op),['select']);
});

test('comparison reply keeps the measured program and rejects a different one on the same tape',async()=>{
    const {ui,bridge,b}=fixture();
    b.packets=90000;
    b.services=[{program:101,streams:[{pid:256,kind:'video',packets:13704}]},
        {program:102,streams:[{pid:258,kind:'video',packets:11238}]}];
    await ui.choose();
    for(const [text,state] of [['Tape B program 101: 13704 packets','ready'],
        ['Tape B program 101: 11238 packets','rejected'],['Tape B program 101: 90000 packets','rejected']]){
        const pending=ui.ask('Which program has more packets on Tape B?',true);
        await tick();
        bridge.reply(text);
        assert.equal((await pending.settled).state,state,text);
    }
});

function modelPanel(storageOnly=false) {
    const html=readFileSync(new URL('../../lab/videobench/index.html',import.meta.url),'utf8');
    const elements=new Map([...html.matchAll(/id="(candle-mac[^"]*)"/g)].map(([,id])=>[id,{}]));
    const {ui,bridge,sent,view}=fixture();
    const writer={value:'standard',events:[],dispatchEvent(event){this.events.push(event.type);}};
    elements.set('gi-model',writer);
    const get=id=>{assert.ok(elements.has(id),id);return elements.get(id);};
    const button=name=>get('candle-mac-'+name);
    const press=(name,isTrusted=true)=>button(name).onclick({isTrusted});
    let changes=0;
    const panel=mountNativeModels(get,storageOnly?null:ui,storageOnly?bridge:null,()=>view.priority,()=>changes++);
    return {ui,bridge,sent,view,panel,button,press,writer,changes:()=>changes};
}

test('Models setup uses explicit buttons and a pinned 0.5B approval receipt only',async()=>{
    const {ui,sent,button,press,bridge,changes}=modelPanel();
    assert.deepEqual(sent,[]);
    assert.equal(button('clear').disabled,true);
    assert.equal(button('open').hidden,true);
    assert.equal(button('open').onclick,undefined);
    assert.equal(button('install').textContent,'Use Candle');
    await press('install',false);
    assert.deepEqual(sent,[]);
    bridge.postMessage=m=>{sent.push(m);return {status:'selected',model:'qwen-05'};};
    await press('install');
    assert.equal(ui.ready(),true);
    assert.match(button('note').textContent,/0.5B selected/);
    await press('clear');
    assert.equal(ui.ready(),false);
    assert.equal(button('clear').disabled,true);
    await press('install');
    assert.equal(ui.ready(),true);
    assert.deepEqual(sent,[{op:'install'},{op:'clear'},{op:'install'}]);
    assert.equal(changes(),3);
});

test('Setup respects a writer change while the Mac checks the pair',async()=>{
    const {bridge,press,writer,button}=modelPanel();
    let release;
    bridge.postMessage=()=>new Promise(resolve=>{release=resolve;});
    const pending=press('install');
    writer.value='local';
    release({status:'selected',model:'qwen-05'});
    await pending;
    assert.equal(writer.value,'local');
    assert.deepEqual(writer.events,[]);
    assert.match(button('note').textContent,/Choose Candle/);
});

test('Cancelled, failed, unverified and mismatched replacements preserve the working pair',async()=>{
    const {ui,button,press,bridge,changes}=modelPanel();
    await press('choose');
    const original=bridge.postMessage.bind(bridge);
    for(const reply of [{status:'cancelled'},{status:'busy'},{status:'unavailable'},null,
        {status:'selected',model:'qwen-15'},{status:'selected',model:'qwen-05',inference:false}]){
        bridge.postMessage=()=>reply;
        await press('install');
        assert.match(button('note').textContent,/previous model is still selected/);
        assert.equal(button('clear').disabled,false);
    }
    bridge.postMessage=()=>{throw new Error('closed');};
    await press('choose');
    assert.equal(changes(),1);
    bridge.postMessage=original;
    const answer=ui.ask(q);
    await tick();
    bridge.reply('2 continuity errors');
    assert.equal((await answer.settled).state,'ready');
});

test('Immediate setup cancellation for Capture, ENC and Cancel ignores a late success',async()=>{
    for(const reason of ['capture','encoding',null]){
        const {ui,sent,view,panel,button,press,bridge,changes}=modelPanel();
        await press('choose');
        let finish;
        bridge.postMessage=m=>{
            sent.push(m);
            if(m.op==='install')return new Promise(resolve=>finish=resolve);
            return {status:'cancelled'};
        };
        const pending=press('install');
        assert.equal(button('install').disabled,true);
        assert.equal((await ui.ask(q).settled).state,'setup');
        view.priority=reason;
        if(reason)panel.refresh();else await press('cancel');
        assert.equal(button('install').disabled,false);
        assert.equal(button('cancel').hidden,true);
        if(reason)await press('install');
        view.priority=null;
        finish({status:'selected',model:'qwen-05'});
        await pending;
        assert.deepEqual(sent,[{op:'select'},{op:'install'},{op:'cancelSetup'}]);
        assert.equal(changes(),1);
        assert.equal(ui.ready(),true);
        assert.match(button('note').textContent,/previous model is still selected/);
    }
});

test('Clear while opening saved files cannot reactivate a late selection',async()=>{
    const {ui,sent,button,press,bridge}=modelPanel();
    let finish;
    bridge.postMessage=m=>{
        sent.push(m);
        if(m.op==='install')return new Promise(resolve=>finish=resolve);
    };
    const pending=press('install');
    await press('clear');
    finish({status:'selected',model:'qwen-05'});
    await pending;
    assert.equal(ui.ready(),false);
    assert.match(button('note').textContent,/Selection cleared/);
    assert.deepEqual(sent,[{op:'install'},{op:'clear'}]);
});

test('A failed Mac saved-pair check offers manual import without asking for a download',async()=>{
    const {ui,button,press,sent,bridge}=modelPanel();
    await press('choose');
    bridge.postMessage=m=>{sent.push(m);return {status:'savedUnavailable'};};
    await press('install');
    assert.equal(ui.ready(),true);
    assert.match(button('note').textContent,/No download started.*previous model is still selected/);
    assert.deepEqual(sent.map(m=>m.op),['select','install']);
    assert.equal(button('choose').disabled,false);
});

test('Apple storage cannot activate answers or send report content',async()=>{
    assert.equal(mountNativeModels(null,null,null),null);
    const {bridge,button,press,sent,changes}=modelPanel(true);
    assert.equal(button('choose').hidden,true);
    assert.equal(button('clear').hidden,true);
    bridge.postMessage=m=>{sent.push(m);return {status:'selected',model:'qwen-05',inference:false};};
    await press('install');
    assert.match(button('note').textContent,/verified.+unavailable/);
    await press('open');
    assert.deepEqual(sent,[{op:'install'},{op:'useInstalled'}]);
    assert.equal(changes(),0);
    bridge.postMessage=()=>({status:'selected',model:'qwen-05'});
    await press('open');
    assert.match(button('note').textContent,/No verified saved pair/);
});
