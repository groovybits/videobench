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
        let mode='valid',release;
        const question='Summarize the compression efficiency';
        const answer='The report counts 137 packets. Check the end of the file for 37 trailing bytes.';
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
            if (mode==='wait' && op==='chat') await new Promise(resolve=>{release=resolve;});
            const response=mode==='bad'?{id:99}:mode==='html'?{answer:'<b>bad</b>'}:
                mode==='invented'?{answer:'Lost 9876 frames.'}:mode==='oversized'?{answer:'x'.repeat(1201)}:mode==='one'?{answer:'There are 136 packets.'}:{answer};
            const json=op==='tags'?{models:[local,{...local,name:'other:cloud'},
                {...local,name:'alias:latest',...remote}]}:
                op==='show'?{capabilities:['completion'],details:local.details,...(mode==='remote'?remote:{})}:
                {done:true,message:{role:'assistant',content:JSON.stringify(response)}};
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
            await page.locator('#gi-read:enabled').waitFor();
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
        await page.locator('#gi-review[open] #gi-model').waitFor();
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
        assert(await q('gsi-question').isVisible(),'selecting Ollama should reveal the question');
        assert(!await q('gi-auto-write').isChecked(),'background questions require explicit opt-in');
        assert.equal(await q('gi-read').innerText(),'Summarize');
        await q('gsi-question').fill(question);
        assert.equal(await q('gi-read').innerText(),'Send');
        await q('gi-read').evaluate(b=>b.click());
        assert.equal(await page.evaluate(()=>window.modelWorkers),1,'synthetic click must not ask the model');
        assert.deepEqual(ops(),['GET tags']);
        assert.equal(calls[0].body,null);

        assert.deepEqual(await explain(),measured);
        assert.equal(await q('gi-advice').innerText(),answer);
        assert.equal(await q('gi-prompt').textContent(),question);
        assert.equal(await q('gsi-question').inputValue(),'');
        await q('gsi-question').fill('Check the same measurements');
        assert.equal(await q('gi-advice').innerText(),answer,'drafting must leave the last answer visible');
        assert.match(await q('gi-status').innerText(),/Ollama/);
        assert.deepEqual(ops(),['GET tags','POST show','POST chat']);
        assert.deepEqual(JSON.parse(calls[1].body),{model:local.name});
        const chat=JSON.parse(calls[2].body);
        assert.equal(chat.model,local.name);
        assert.equal(chat.stream,false);
        assert.doesNotMatch(calls[2].body,/private-recording|video\/mp2t|\/Users\/|https?:|data:|blob:/i);
        assert.deepEqual(chat.messages.map(m=>m.role),['system','user']);
        assert(chat.messages[1].content.includes(question));
        assert.match(chat.messages[1].content,/137 packets/);
        assert.match(chat.messages[1].content,/37 (extra|trailing) bytes/);
        assert.deepEqual(chat.format.required,['answer']);
        assert.equal(chat.format.additionalProperties,false);
        assert.equal(chat.tools,undefined);
        for (mode of ['bad','html','invented','oversized','remote']) {
            const start=calls.length;
            assert.deepEqual(await explain(),measured);
            assert(!/bad|xxx|9876|137 packets\. Check/.test(await q('gi-advice').innerText()));
            assert.deepEqual(ops().slice(start),mode==='remote'?['POST show']:['POST show','POST chat']);
        }
        assert.doesNotMatch(calls.filter(c=>c.op==='chat').at(-1).body,new RegExp(question.replace(/[^a-z ]/gi,''),'i'),'do not send prior questions');
        await q('gi-history-toggle').click();
        assert(await q('gi-history').isVisible());
        await q('gi-clear').click();
        assert.equal(await q('gi-history').textContent(),'');
        assert.equal(await q('gi-prompt').textContent(),'');
        assert(await q('gi-answer').isHidden());
        mode='wait';
        await q('gi-read').click();
        for (let i=0;i<100 && !release;i++) await new Promise(resolve=>setTimeout(resolve,50));
        assert(release,'test worker should reach chat');
        await q('gi-cancel').click();
        release();
        await q('gi-cancel').waitFor({state:'hidden'});
        assert.notEqual(await q('gi-advice').innerText(),answer);

        // A single available finding still supports a written answer.
        mode='one';
        await q('ts-scan-a').setInputFiles({name:'different-private.ts',mimeType:'video/mp2t',buffer:buffer.subarray(0,136*188)});
        await q('report-mux-a').filter({hasText:/136 packets/}).waitFor({state:'attached'});
        await q('tab-report').click();
        if (!await q('gi-review').evaluate(el=>el.open)) await page.locator('#gi-review summary').click();
        await q('gsi-question').fill('How many packets?');
        await q('gsi-question').press('Enter');
        await q('gi-advice').filter({hasText:'There are 136 packets.'}).waitFor();
        assert.equal(await q('gi-notes').locator('li').count(),1);
        assert.match(calls.at(-1).body,/How many packets/);
        assert.doesNotMatch(calls.at(-1).body,/different-private|private-recording/);
        const afterManual=calls.length;
        await q('gi-auto-write').check();
        await q('gi-written').filter({hasText:'There are 136 packets.'}).waitFor();
        assert.deepEqual(ops().slice(afterManual),['POST show','POST chat']);
        assert.doesNotMatch(calls.at(-1).body,/How many packets|private-recording|different-private/);
        assert.match(calls.at(-1).body,/Summarize the results/);
        await q('gi-auto-write').uncheck();
        assert(await q('gi-written').isHidden());
        for (const {headers} of calls)
            for (const name of ['authorization','cookie','referer']) assert.equal(headers[name],undefined,name);
        assert.deepEqual(issues,[]);
        console.log('PASS Ollama opt-in, installed model filtering, question, grounded answer, cancellation and measured fallback');
    } finally {
        server.kill();
        await browser?.close();
    }
}
run().catch(error=>{console.error(error);process.exitCode=1;});
