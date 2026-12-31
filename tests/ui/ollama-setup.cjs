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
        await page.addInitScript(()=>{
            if (window.name==='browser') return;
            const bridge={postMessage:async data=>data.op==='ollamaChoice'?window.testChoice(data):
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
        await setup.evaluate(x=>x.click());
        assert.equal(calls.length,0);
        await setup.click();await wait(/Could not reach/);
        assert(await test.isHidden());
        state='memory';
        await setup.click();await wait(/Test tiny:latest with a sample/);
        assert(await candidate.isHidden());
        await test.evaluate(x=>x.click());
        assert.deepEqual(calls.map(x=>x.op),['tags','tags']);
        await test.click();await wait(/out of memory/);
        assert.doesNotMatch(await note.innerText(),/Ready|private-data/);
        assert.equal(await q('gi-model').inputValue(),'local');
        state='bad';
        await test.click();await wait(/No usable sample/);
        assert.equal(await q('gi-model').inputValue(),'local');
        state='ok';
        await test.click();await wait(/Ready · Ollama · tiny:latest/);
        assert.equal(await q('gi-model').inputValue(),'ollama');
        assert.equal(await q('ollama-model').inputValue(),local.name);
        for(const id of ['model-result','apple-idle','apple-check','report-apple-status'])assert(await q(id).isHidden(),id);
        assert(!await q('gi-auto-write').isChecked());
        assert(!await q('ollama-auto').isChecked());
        many=true;
        await setup.click();await wait(/Choose an installed/);
        assert.equal(await candidate.inputValue(),'');
        assert(await test.isHidden());
        await candidate.selectOption('other:1b');
        assert.equal(await q('ollama-model').inputValue(),local.name);
        await test.click();await wait(/Ready · Ollama · other:1b/);
        assert.equal(await q('ollama-model').inputValue(),'other:1b');
        const chats=calls.filter(c=>c.op==='chat').map(c=>JSON.parse(c.body));
        assert.deepEqual(chats.map(c=>c.model),[local.name,local.name,local.name,'other:1b']);
        for (const c of chats)assert.match(c.messages[1].content,/137 packets.*3 programs.*14 PIDs/);
        state='waiting';
        await setup.click();await wait(/Choose an installed/);
        await candidate.selectOption(local.name);
        await test.click();
        for(let i=0;i<100&&!release;i++)await page.waitForTimeout(25);
        assert(release);
        await q('options-close').click();
        release();
        await page.waitForFunction(()=>!document.querySelector('#mac-ai-test').disabled);
        assert.equal(await q('ollama-model').inputValue(),'other:1b');
        assert.equal(await q('gi-model').inputValue(),'ollama');
        assert(!await q('gi-auto-write').isChecked());
        state='ok';
        const remember=q('mac-ai-remember'), forget=q('mac-ai-forget');
        const saved=q('mac-ai-saved');
        const reopen=async()=>{
            const before=calls.length;
            await page.reload();
            await q('tab-gsi').click();
            await q('gi-idle-models').click();
            await setup.waitFor();
            assert.equal(calls.length,before);
            assert.notEqual(await q('gi-model').inputValue(),'ollama');
        };
        await q('gi-idle-models').click();
        await remember.evaluate(b=>b.click());
        assert.deepEqual(writes,[]);
        await remember.click();
        await saved.filter({hasText:'Saved choice · other:1b'}).waitFor();
        assert.deepEqual(writes,[{op:'ollamaChoice',tag:'other:1b'}]);
        many=false;
        await reopen();
        await setup.click();await wait(/Saved model not found/);
        assert.equal(await candidate.inputValue(),'');
        assert(await test.isHidden());
        many=true;
        await setup.click();await wait(/Test other:1b with a sample/);
        assert.equal(await candidate.inputValue(),'other:1b');
        assert.equal(await q('gi-model').inputValue(),'local');
        await test.click();await wait(/Ready · Ollama · other:1b/);
        await forget.click();
        await forget.waitFor({state:'hidden'});
        assert.equal(tag,'');
        assert.equal(await q('ollama-model').inputValue(),'other:1b');
        await q('options-close').click();
        await q('ts-scan-b').setInputFiles(join(__dirname,'../../lab/videobench/candle-example-297.ts'));
        await q('report-mux-b').filter({hasText:'2 CC · 3 TEI'}).waitFor({state:'attached'});
        await q('tab-gsi').click();
        if(!await q('gi-review').evaluate(e=>e.open)) await page.locator('#gi-review>summary').click();
        await q('gsi-question').fill('What should I check on Tape B?');
        await q('gi-read').click();
        await q('gi-advice').filter({hasText:'Inspect the program map.'}).waitFor();
        const last=JSON.parse(calls.filter(x=>x.op==='chat').at(-1).body);
        assert.equal(last.model,'other:1b');
        assert.match(last.messages[1].content,/297 packets/);
        assert.doesNotMatch(last.messages[1].content,/example-297/);
        // The loopback web player can remember a name in its own origin.
        await page.evaluate(()=>{window.name='browser';});
        await reopen();
        assert.match(await setup.innerText(),/this computer/);
        await setup.click();await wait(/Choose an installed/);
        await candidate.selectOption(local.name);
        await test.click();await wait(/Ready · Ollama · tiny:latest/);
        const stored=()=>page.evaluate(()=>localStorage.getItem('videobench.preferredOllamaTag'));
        assert.equal(await stored(),null);
        await remember.click();
        await saved.filter({hasText:'Saved choice · tiny:latest'}).waitFor();
        assert.equal(await stored(),local.name);
        await reopen();
        await setup.click();await wait(/Test tiny:latest with a sample/);
        await forget.click();
        assert.equal(await stored(),null);
        assert.equal(writes.length,2);
        assert.deepEqual(issues,[]);
        console.log('PASS explicit Mac setup, unavailable, memory, rejected reply, usable sample, writer status, two tags, no auto opt-in, canceled replacement, explicit remember, unavailable saved model, Tape B, forget and loopback reload');
    } finally {
        server.kill();
        await browser?.close();
    }
}
run().catch(error=>{console.error(error);process.exitCode=1;});
