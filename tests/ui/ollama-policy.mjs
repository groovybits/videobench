// Local service boundary. A fake worker records only calls authorized by
// the page. The companion browser test intercepts all actual HTTP requests.
import assert from 'node:assert/strict';
import {mountLocalService} from '../../lab/videobench/report-model.js';

const controls=new Map();
function $(id) {
    if(!controls.has(id)) controls.set(id,new EventTarget());
    return controls.get(id);
}
let requests=0,stopped=0;
globalThis.Worker=class {
    postMessage(data) {
        requests++;
        if (data.question!=='wait') queueMicrotask(()=>this.onmessage({data:'A reply'}));
    }
    terminate(){stopped++;}
};
globalThis.location=new URL('https://example.invalid/videobench/');
assert.equal(mountLocalService($),null,'public pages must not initiate local requests');
globalThis.location=new URL('http://127.0.0.1:8383/videobench/');
$('gi-model').querySelector=()=>$('option');
$('gi-model').add=option=>{option.isConnected=true;};
$('option').remove=()=>{$('option').isConnected=false;};
const service=mountLocalService($);
let changes=0;
$('gi-model').addEventListener('change',()=>{changes++;});
$('ollama-model').value='mock:latest';
$('ollama-model').onchange();
assert.equal(changes,1);
assert.equal($('gi-model').value,'ollama');

const click={type:'click',isTrusted:true};
const evidence='A 50 MB, B 25 MB. B is 50% smaller.';
for(const [question,userEvent] of [['',null],['',undefined],['anything',null],['foo',{type:'click',isTrusted:false}],
    ['foo',{type:'keydown',key:'x',isTrusted:true}],['q'.repeat(161),click],['/Users/example/demo.ts',click]]) {
    assert.equal(await service.answer(question,evidence,userEvent),null);
}
for (const invalid of ['','x'.repeat(3201),'https://example.invalid/','private.mov','file:///home/test/foo.mp4']) {
    assert.equal(await service.answer('summarize',invalid,click),null);
}
$('gi-auto-write').checked=true;
assert.equal(await service.answer('do not send this',evidence,null),null);
assert.equal(await service.answer('',evidence,{type:'click',isTrusted:false}),null);
assert.equal(requests,0);
assert.equal(await service.answer('',evidence,null),'A reply');
$('gi-auto-write').checked=false;
const abort=new AbortController();
const active=service.answer('wait',evidence,click,abort.signal);
abort.abort();
assert.equal(await active,null);
assert.equal(await service.answer('wait',evidence,click,abort.signal),null);
const pending=service.answer('wait',evidence,click);
$('gi-model').value='standard';
$('gi-model').dispatchEvent(new Event('change'));
assert.equal(await pending,null);
assert.equal(await service.answer('question',evidence,click),null);
assert.equal(requests,3);
assert.equal(stopped,requests);
// Delivering text to the player does not yet mean it reached the operator.
$('ollama-model').value='mock:latest';
$('ollama-model').onchange();
const late=new AbortController(), newer=new AbortController();
await service.answer('first',evidence,click,late.signal);
assert.match($('ollama-status').textContent,/Untested/);
await service.answer('second',evidence,click,newer.signal);
service.displayed(late.signal,true);
assert.match($('ollama-status').textContent,/Untested/);
service.displayed(newer.signal,false);
assert.match($('ollama-status').textContent,/Withheld/);
service.displayed(newer.signal,true);
const canceled=new AbortController();
await service.answer('cancel',evidence,click,canceled.signal);
canceled.abort();
service.displayed(canceled.signal,true);
assert.match($('ollama-status').textContent,/Withheld/);
await service.answer('stale',evidence,click,late.signal);
$('ollama-model').value='other:latest';
$('ollama-model').onchange();
service.displayed(late.signal,true);
assert.match($('ollama-status').textContent,/other:latest .*Untested/);
$('ollama-model').value='mock:latest';
$('ollama-model').onchange();
assert.match($('ollama-status').textContent,/mock:latest .*Withheld/);
console.log('PASS late, duplicate, aborted and switched model results leave status unchanged');
console.log('PASS local-only Ollama consent, automatic mode, input limits, abort and model switch');

// Exercise the real worker with intercepted, synthetic loopback responses.
globalThis.DedicatedWorkerGlobalScope=class {};
globalThis.self=new DedicatedWorkerGlobalScope();
let offered,submitted,reply;
self.postMessage=value=>{reply=value;};
globalThis.fetch=async(url,options)=>{
    assert.equal(options.credentials,'omit');
    assert.equal(options.redirect,'error');
    if(url==='http://127.0.0.1:11434/api/show')
        return Response.json({details:{format:'gguf'},capabilities:['completion']});
    assert.equal(url,'http://127.0.0.1:11434/api/chat');
    submitted=JSON.parse(options.body).messages[1].content;
    return Response.json({done:true,message:{content:JSON.stringify({answer:offered})}});
};
await import('../../lab/videobench/report-model.js?policy-worker');
const lead='B’s average file bitrate is 50% lower than A’s. No VMAF score is available for this comparison.';
const facts=lead+'\nWhole-file rates in kb/s. A 1000, B 500.';
const run=async(question,answer,model='qwen2.5:0.5b')=>{
    offered=answer;
    await self.onmessage({data:{action:'answer',model,question,evidence:facts}});
    return reply;
};
const tip='Inspect fine texture in motion.';
assert.equal(await run('',tip),tip);
assert.equal(await run('Summarize compression efficiency',tip),lead+' '+tip);
assert.equal(await run('Summarize compression efficiency','A is 50% lower.'),null);
for (const question of ['Summarize the audio drift','What would I change in the encoder?']) {
    assert.equal(await run(question,tip),tip);
    assert(submitted.includes(facts) && submitted.includes(question));
}
assert.equal(await run('Summarize the compression efficiency',tip,'larger:8b'),tip);
assert(submitted.includes(facts));
assert.equal(await run('Was there loss?','VMAF was 99.0.'),null);
console.log('PASS small-model compression check, automatic report and unrestricted technical questions');
const ts='MPEG-TS A · 137 packets, 0 mux errors, 3 programs, 14 PIDs.';
const askTS=async(model,answer)=>{
    offered=answer;
    await self.onmessage({data:{action:'answer',model,question:'How many programs?',evidence:ts}});
    return reply;
};
const check='Check the program map in the transport analyzer.';
assert.equal(await askTS('qwen2.5:0.5b',check),ts+' '+check);
assert.equal(await askTS('qwen2.5:0.5b','There are 137 programs.'),null);
assert.equal(await askTS('qwen3:8b','There are 137 programs.'),null);
assert.equal(await askTS('qwen3:8b','There are 3 programs.'),'There are 3 programs.');
console.log('PASS TS program counts, unit checks and grounded small-model answers');

// Observed packets are neither missing packets nor verified delivery.
const counterFacts='MPEG-TS B · 297 packets, 5 mux errors, 2 continuity errors, 3 transport error indicators.';
for (const model of ['qwen2.5:0.5b','qwen3:8b']) {
    for (const answer of ['297 network losses.', 'The network lost 297 packets.', '297 packets were missing.',
        'The tape dropped 297 packets.', 'Network packet loss was 297.', 'All 297 packets arrived intact.']) {
        offered=answer;
        await self.onmessage({data:{action:'answer',model,question:'What is wrong with this tape?',evidence:counterFacts}});
        assert.equal(reply,null,model+' '+answer);
    }
}
offered='Inspect the affected PIDs.';
await self.onmessage({data:{action:'answer',model:'qwen3:8b',question:'What is wrong with this tape?',evidence:counterFacts}});
assert.equal(reply,offered);
console.log('PASS observed packets cannot be interpreted as verified losses or delivery');

offered='The PCR interval is 137 packets.';
await self.onmessage({data:{action:'answer',model:'qwen2.5:0.5b',question:'',evidence:ts,
    instructions:'Describe transport health and suggest a check.'}});
assert.equal(reply,null);
assert(!submitted.includes('137'));
assert(submitted.includes('PMT'));

offered=check;
await self.onmessage({data:{action:'answer',manual:true,model:'qwen2.5:0.5b',question:'',evidence:ts,
    instructions:'Suggest a practical check.'}});
assert.equal(reply,ts+' '+check);

// Local context sizing uses the composed messages. Reject unrelated failures
// and preserve explicit window choices even on an oversized request.
{
    const answer='Check the affected PIDs.';
    const tooBig=n=>'request ('+n+' tokens) exceeds the available context size (1024 tokens), try increasing it';
    async function trial({settings,errors=[],instructions='',evidence=counterFacts,remote=false}={}) {
        const calls=[];
        let shows=0;
        globalThis.fetch=async(url,options)=>{
            if(url==='http://127.0.0.1:11434/api/show'){
                ++shows;
                return Response.json({details:{format:'gguf'},capabilities:['completion'],
                    ...(remote && shows>1?{remote_host:'remote.invalid'}:{})});
            }
            assert.equal(url,'http://127.0.0.1:11434/api/chat');
            calls.push(JSON.parse(options.body));
            const error=errors.shift();
            if(error) return Response.json({error},{status:400});
            return Response.json({done:true,message:{content:JSON.stringify({answer})}});
        };
        reply=undefined;
        await self.onmessage({data:{action:'answer',model:'qwen3:4b-instruct',question:'What should I check?',
            settings,instructions,evidence}});
        for(const call of calls){
            assert(call.messages[1].content.endsWith(evidence));
            assert(call.messages[0].content.includes(instructions));
            assert.deepEqual(call.messages,calls[0].messages);
            assert.equal(call.options.num_predict,settings?.num_predict??200);
        }
        return [calls.map(c=>c.options.num_ctx),reply];
    }
    assert.deepEqual(await trial(),[[1024],answer]);
    assert.deepEqual(await trial({settings:{num_predict:1024}}),[[2048],answer]);
    assert.deepEqual(await trial({evidence:'界'.repeat(3200)}),[[16384],answer]);
    assert.deepEqual(await trial({instructions:'界'.repeat(1000)}),[[4096],answer]);
    for(const [need,tier] of [[1586,2048],[1900,4096],[4100,8192],[16184,16384]])
        assert.deepEqual(await trial({errors:[tooBig(need)]}),[[1024,tier],answer]);
    assert.deepEqual(await trial({errors:[tooBig(16185)]}),[[1024],{issue:'context'}]);
    assert.deepEqual(await trial({errors:[tooBig(1586),tooBig(5000)]}),[[1024,2048],{issue:'context'}]);
    assert.deepEqual(await trial({errors:[tooBig(1586)],remote:true}),[[1024],null]);
    assert.deepEqual(await trial({settings:{num_ctx:8192}}),[[8192],answer]);
    assert.deepEqual(await trial({settings:{num_ctx:1024},errors:[tooBig(1586)]}),[[1024],{issue:'context'}]);
    for(const [error,issue] of [['out of memory','memory'],['context size','service'],[tooBig(1),'service']])
        assert.deepEqual(await trial({errors:[error]}),[[1024],{issue}]);
    console.log('PASS automatic context tiers, output budget, one explicit resize, unchanged prompt and manual choice');
}

// Hosted pairing starts a second instance of this module as a worker.
// Reimport for each simulated worker URL. All responses stay in memory.
const labs='https://ensomnia.net/lab/videobench/';
let imports=0;
async function hostedWorker(url) {
    globalThis.location=new URL(url);
    globalThis.self=new DedicatedWorkerGlobalScope();
    await import('../../lab/videobench/report-model.js?hosted-worker='+(++imports));
    return self.onmessage;
}
let posts=[];
globalThis.fetch=async (url,options)=>{
    posts.push({url,options});
    return Response.json({model:'fixture'},{headers:{'Content-Length':'19'}});
};
const helper='https://127.0.0.1:8443';
const pair={host:helper,path:'pair',data:{code:'12345678'}};
for(const name of ['report-model.js?v=studio0613','report-model-pd42594ebd4.js']) {
    const onmessage=await hostedWorker(labs+name);
    assert.equal(typeof onmessage,'function',name);
    let result;
    self.postMessage=value=>{result=value;};
    assert.equal(posts.length,0);
    for(const refused of [{...pair,host:'https://example.invalid'}, {...pair,host:'https://127.0.0.1:11434'},
        {...pair,data:{code:'short'}}, {...pair,path:'answer'}]) {
        result=undefined;
        await onmessage({data:refused});
        assert.equal(result,null);
    }
    assert.equal(posts.length,0);
    await onmessage({data:pair});
    assert.deepEqual(result,{model:'fixture'});
    assert.equal(posts.length,1);
    const {url,options}=posts.pop();
    assert.equal(url,helper+'/videobench/_pair/');
    assert.equal(options.credentials,'omit');
    assert.equal(options.redirect,'error');
    assert.deepEqual(JSON.parse(options.body),pair.data);
}
for(const url of ['https://example.invalid/lab/videobench/report-model-pd42594ebd4.js',
    'http://ensomnia.net/lab/videobench/report-model-pd42594ebd4.js',
    'https://ensomnia.net/videobench/report-model-pd42594ebd4.js',
    ...['','index.html','nested/report-model.js','report-model-pd42594ebd.js','report-model-pd42594ebd40.js',
        'report-model-pD42594EBD4.js','report-model-pd42594ebdg.js','report-model-pd42594ebd4.js.map',
        'report-model-d42594ebd4.js'].map(name=>labs+name)]) {
    assert.equal(await hostedWorker(url),undefined,url);
}
assert.equal(posts.length,0);
console.log('PASS hosted pair worker, exact published filename, origin, path and consent checks');
