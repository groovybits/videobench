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
        let mode='valid';
        await context.route('**/*',async route=>{
            const r=route.request(), method=r.method(), path=r.url();
            if (path.startsWith(origin+'/') && method==='GET') return route.continue();
            if (!['tags','show','chat'].some(op=>path===api+op)) {
                issues.push(method+' '+path);
                return route.abort();
            }
            const headers={'access-control-allow-origin':origin,
                'access-control-allow-methods':'GET, POST','access-control-allow-headers':'content-type'};
            if (method==='OPTIONS') return route.fulfill({status:204,headers});
            const op=path.slice(api.length);
            calls.push({op,method,body:r.postData(),headers:r.headers()});
            const json=op==='tags'?{models:[local,{...local,name:'other:cloud'},
                {...local,name:'alias:latest',...remote}]}:
                op==='show'?{capabilities:['completion'],details:local.details,...(mode==='remote'?remote:{})}:
                {done:true,message:{content:mode==='bad'?'{"id":99}':'{"id":1}'}};
            await route.fulfill({headers,json});
        });
        const page=await context.newPage();
        page.setDefaultTimeout(8000);
        page.on('pageerror',e=>issues.push(e.message));
        await page.addInitScript(()=>{
            Object.defineProperty(globalThis,'LanguageModel',{value:undefined});
            window.modelWorkers=0;
            window.Worker=class extends Worker {
                constructor(url,options) {
                    super(url,options);
                    if(new URL(url,location.href).pathname.endsWith('/report-model.js')) ++window.modelWorkers;
                }
            };
        });
        await page.goto(url);
        const q=id=>page.locator('#'+id);
        const ops=()=>calls.map(c=>c.method+' '+c.op);
        const explain=async()=>{
            await q('gi-read').click();
            const rows=q('gi-notes').locator('li');
            await rows.nth(1).waitFor();
            return rows.allTextContents();
        };

        // Null packets and one short final packet give two distinct readings.
        const buffer=Buffer.alloc(137*188+37,0xff);
        for(let i=0;i<buffer.length;i+=188) buffer.set([0x47,0x1f,0xff,0x10],i);
        await q('ts-scan-a').setInputFiles({name:'private-recording.ts',mimeType:'video/mp2t',buffer});
        await q('report-mux-a').filter({hasText:/137 packets/}).waitFor({state:'attached'});
        await q('tab-report').click();
        await page.locator('#gi-review summary').click();
        const measured=await explain();
        assert.equal(measured.length,2);
        assert.match(measured[0],/137 packets/);
        assert.match(measured[1],/37 extra bytes/);
        await q('model-open').click();
        const find=q('ollama-find'), select=q('ollama-model');
        await find.waitFor();
        await find.evaluate(b=>b.click());
        assert.equal(await page.evaluate(()=>window.modelWorkers),0);
        assert.deepEqual(ops(),[],'opening setup or a synthetic click must not probe Ollama');
        await find.click();
        await select.locator('option[value="tiny:latest"]').waitFor({state:'attached'});
        assert.deepEqual(await select.locator('option').evaluateAll(os=>os.map(o=>o.value)),['',local.name]);
        assert.equal(await select.inputValue(),'');
        await select.selectOption(local.name);
        assert.equal(await q('gi-model').inputValue(),'ollama');
        await q('options-close').click();
        await q('gi-read').evaluate(b=>b.click());
        assert.equal(await page.evaluate(()=>window.modelWorkers),1,'synthetic click must not initiate ranking');
        assert.deepEqual(ops(),['GET tags']);
        assert.equal(calls[0].body,null);

        assert.deepEqual(await explain(),[measured[1],measured[0]]);
        assert.match(await q('gi-status').innerText(),/Ollama/);
        assert.deepEqual(ops(),['GET tags','POST show','POST chat']);
        assert.deepEqual(JSON.parse(calls[1].body),{model:local.name});
        const chat=JSON.parse(calls[2].body);
        assert.equal(chat.model,local.name);
        assert.equal(chat.stream,false);
        assert.doesNotMatch(calls[2].body,/private-recording|video\/mp2t|Deck A|\b(?:137|37)\b|\/Users\/|https?:|data:|blob:/i);
        assert.equal(chat.messages.length,1);
        const [message]=chat.messages;
        assert.deepEqual(Object.keys(message).sort(),['content','role']);
        assert.equal(message.role,'user');
        assert.deepEqual(message.content.split('\n').slice(1),
            ['0. No transport errors detected','1. Incomplete final packet']);
        assert.deepEqual(chat.format.properties.id.enum,[0,1]);

        for (mode of ['bad','remote']) {
            const start=calls.length;
            assert.deepEqual(await explain(),measured);
            assert.match(await q('gi-status').innerText(),/measured/i);
            assert.deepEqual(ops().slice(start),mode==='bad'?['POST show','POST chat']:['POST show']);
        }
        for (const {headers} of calls)
            for (const name of ['authorization','cookie','referer']) assert.equal(headers[name],undefined,name);
        assert.deepEqual(issues,[]);
        console.log('PASS Ollama opt-in, installed model filtering, private observations, ranking and measured fallback');
    } finally {
        server.kill();
        await browser?.close();
    }
}
run().catch(error=>{console.error(error);process.exitCode=1;});
