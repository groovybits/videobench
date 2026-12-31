// Real player and worker, synthetic TS packets and intercepted Ollama responses.
// The temporary player server is the only permitted network destination.
const assert=require('node:assert/strict');
const {spawn}=require('node:child_process');
const {once}=require('node:events');
const {join}=require('node:path');
const {createInterface}=require('node:readline');
const {chromium}=require('playwright');

async function run() {
    const server=spawn('python3',['-B','tools/serve.py','--port','0'],{
        cwd:join(__dirname,'../..'),stdio:['ignore','pipe','inherit']});
    let browser;
    try {
        const [url]=await once(createInterface({input:server.stdout}),'line',{signal:AbortSignal.timeout(8000)});
        assert.match(url,/^http:\/\/127\.0\.0\.1:\d+\/videobench\/$/);
        const {origin,host}=new URL(url);
        // Even if a request escapes interception, Chrome sends it to the
        // test server, which rejects foreign Host headers and cannot proxy.
        browser=await chromium.launch({executablePath:process.env.CHROME_PATH,args:[
            '--mute-audio','--disable-background-networking','--disable-extensions',
            '--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE 127.0.0.1',
            '--proxy-server='+origin,'--proxy-bypass-list=<-loopback>;'+host]});
        const context=await browser.newContext({viewport:{width:1400,height:980},serviceWorkers:'block'});
        const api='http://127.0.0.1:11434/api/', calls=[], issues=[];
        const local={name:'tiny:latest',size:100000000,details:{format:'gguf'}};
        const remote={remote_host:'https://remote.invalid',remote_model:'other'};
        let state='offline',many=false,release;
        await context.route('**/*',async route=>{
            const r=route.request(), path=r.url();
            if(path.startsWith(origin+'/') && r.method()==='GET')return route.continue();
            const op=path.slice(api.length);
            if(!path.startsWith(api)||!['tags','show','chat'].includes(op)){
                issues.push(path);
                return route.abort();
            }
            const headers={'access-control-allow-origin':origin,'access-control-allow-methods':'GET, POST','access-control-allow-headers':'content-type'};
            if(r.method()==='OPTIONS')return route.fulfill({status:204,headers});
            calls.push({op,body:r.postData()});
            if(state==='offline')return route.abort();
            if(state==='waiting'&&op==='chat')await new Promise(resolve=>{ release=resolve; });
            if(state==='memory'&&op==='chat')return route.fulfill({status:500,headers,json:{error:'insufficient memory private-data'}});
            const models=[local,{...local,name:'fake:cloud'},{...local,name:'alias:small',...remote}];
            if(many)models.push({...local,name:'other:1b'});
            const answer=state==='bad'?'There are 99999 packets.':'Inspect the program map.';
            const json=op==='tags'?{models}:op==='show'?{capabilities:['completion'],details:local.details}:
                {done:true,message:{role:'assistant',content:JSON.stringify({answer})}};
            return route.fulfill({headers,json});
        });
        const page=await context.newPage();
        page.setDefaultTimeout(5000);
        page.on('pageerror',e=>issues.push(e.message));
        let tag='';
        const writes=[];
        await page.exposeFunction('testChoice',data=>{
            if ('tag' in data) { writes.push(data); tag=data.tag; }
            return tag;
        });
        const nativeCalls=[];
        let delayed, pendingSetup, outcome={issue:'No verified tape answer. Try again.'};
        await page.exposeFunction('setupBridge',async data=>{
            nativeCalls.push(data);
            switch (data.op){
                case 'ollamaSetupAvailable':return true;
                case 'ollamaSetup':return delayed?new Promise(r=>pendingSetup=r):outcome;
                case 'ollamaSetupProgress':return {stage:'Downloading model',done:3,total:4};
                case 'ollamaSetupCancel':pendingSetup?.({model:'qwen3:4b-instruct'});return true;
            }
        });
        await page.addInitScript(()=>{
            if (window.name==='browser') return;
            const bridge={postMessage:async data=>data.op.startsWith('ollamaSetup')?window.setupBridge(data):data.op==='ollamaChoice'?window.testChoice(data):
                data.op==='modelAvailability'?'available':false};
            Object.defineProperty(window,'webkit',{configurable:true,value:{messageHandlers:{videoBenchCapture:bridge}}});
        });
        await page.goto(url);
        const q=id=>page.locator('#'+id);
        const setup=q('mac-ai-setup'),test=q('mac-ai-test'),note=q('mac-ai-note'),candidate=q('mac-ai-candidate');
        const wait=re=>note.filter({hasText:re}).waitFor();
        await q('tab-gsi').click();
        await q('gi-idle-models').click();
        await q('model-status').filter({hasText:/Apple Intelligence can/}).waitFor();
        assert.equal(await q('gi-model').inputValue(),'local');
        const install=q('mac-ai-install'), stop=q('mac-ai-install-stop');
        await install.waitFor();
        assert.match(await note.innerText(),/asks before downloading/);
        assert.doesNotMatch(await note.innerText(),/No downloads/);
        assert.match(await q('mac-ai-install-info').innerText(),/2.74 GB/);
        await install.evaluate(b=>b.click());
        assert.deepEqual(nativeCalls,[{op:'ollamaSetupAvailable'}]);
        await install.click();await wait(/No verified tape answer/);
        assert.equal(await q('gi-model').inputValue(),'local');
        delayed=true;
        await install.click();await wait(/75%/);
        await stop.click();await wait(/Setup canceled/);
        assert.equal(await q('gi-model').inputValue(),'local');
        assert.equal(calls.length,0);
        delayed=false;
        outcome={model:'qwen3:4b-instruct'};
        await install.click();await wait(/Ready · Ollama · qwen3:4b-instruct/);
        assert.equal(await q('gi-model').inputValue(),'ollama');
        assert.equal(await q('ollama-model').inputValue(),outcome.model);
        assert(!await q('gi-auto-write').isChecked());
        assert.deepEqual(writes,[]);
        assert(nativeCalls.every(m=>Object.keys(m).length===1));
        assert.equal(nativeCalls.filter(x=>x.op==='ollamaSetup').length,3);
        // Generated transport scan through the real reader and prompt worker.
        assert.equal(calls.length,0);
        state='ok';
        await q('options-close').click();
        await q('ts-scan-b').setInputFiles(join(__dirname,'../../lab/videobench/candle-example-297.ts'));
        await q('report-mux-b').filter({hasText:'2 CC · 3 TEI'}).waitFor({state:'attached'});
        await q('tab-gsi').click();
        if (!await q('gi-review').evaluate(e=>e.open)) await page.locator('#gi-review>summary').click();
        await q('gsi-question').fill('Which reading should I review on Tape B?');
        await q('gi-read').click();
        await q('gi-advice').filter({hasText:'Inspect the program map.'}).waitFor();
        const sent=calls.filter(x=>x.op==='chat');
        assert.equal(sent.length,1);
        const manual=JSON.parse(sent[0].body);
        assert.equal(manual.model,outcome.model);
        assert.match(manual.messages[1].content,/297 packets/);
        assert.doesNotMatch(manual.messages[1].content,/example-297/);
        console.log('PASS manual Ask used exact tested tag and generated B evidence once, reply simulated');
        assert.deepEqual(issues,[]);
        console.log('PASS generated setup events, consent boundary, fallback, cancel on progress, late Ready ignored, retry, active writer, no persistence');
    } finally {
        server.kill();
        await browser?.close();
    }
}
run().catch(error=>{console.error(error);process.exitCode=1;});
