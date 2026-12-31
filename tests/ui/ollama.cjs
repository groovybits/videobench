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
        const question='Summarize the transport stream';
        const answer='The report counts 137 packets. Check the end of the file for 37 trailing bytes.';
        await context.route('**/*',async route=>{
            const r=route.request(), method=r.method(), path=r.url();
            if (path.startsWith(origin+'/') && method==='GET') return route.continue();
            if (!['tags','show','chat','pull'].some(op=>path===api+op)) {
                issues.push(method+' '+path);
                return route.abort();
            }
            const headers={'access-control-allow-origin':origin,
                'access-control-allow-methods':'GET, POST','access-control-allow-headers':'content-type'};
            if (method==='OPTIONS') return route.fulfill({status:204,headers});
            const op=path.slice(api.length);
            calls.push({op,method,body:r.postData(),headers:r.headers()});
            if(mode==='memory' && op==='chat') return route.fulfill({status:500,headers,
                json:{error:'llama-server insufficient memory /Users/example/private-model'}});
            if (mode==='wait' && op==='chat') await new Promise(resolve=>{release=resolve;});
            const response=mode==='units'?{answer:'There are 137 programs.'}:mode==='bad'?{id:99}:mode==='html'?{answer:'<b>bad</b>'}:
                mode==='invented'?{answer:'Lost 9876 frames.'}:mode==='oversized'?{answer:'x'.repeat(1201)}:mode==='one'?{answer:'There are 136 packets.'}:{answer};
            if(op==='pull'){
                assert.deepEqual(r.postDataJSON(),{model:'qwen3:4b',stream:true});
                return route.fulfill({headers,contentType:'application/x-ndjson',body:[
                    {total:3000,completed:1210},{total:3000,completed:3000},{status:'success'}
                ].map(event=>JSON.stringify(event)).join('\n')});
            }
            const more=calls.some(c=>c.op==='pull')?[{...local,name:'qwen3:4b'}]:[];
            const json=op==='tags'?{models:[local,...more,{...local,name:'other:cloud'},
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
                    if (window.failModelWorker && new URL(url,location.href).pathname.endsWith('/report-model.js'))
                        throw Error('synthetic worker failure');
                    super(url,options);
                    if(new URL(url,location.href).pathname.endsWith('/report-model.js')) ++window.modelWorkers;
                }
            };
        });
        await page.goto(url);
        const q=id=>page.locator('#'+id);
        const sources=id=>q(id).locator('.gi-sources button');
        const ops=()=>calls.map(c=>c.method+' '+c.op);
        const explain=async()=>{
            await q('gi-read').click();
            await page.locator('#gi-read:enabled').waitFor();
            const rows=q('gi-notes').locator('li');
            await rows.nth(1).waitFor({state:'attached'});
            return rows.allTextContents();
        };

        // Null packets and one short final packet give two distinct readings.
        const buffer=Buffer.alloc(137*188+37,0xff);
        for(let i=0;i<buffer.length;i+=188) buffer.set([0x47,0x1f,0xff,0x10],i);
        await q('ts-scan-a').setInputFiles({name:'private-recording.ts',mimeType:'video/mp2t',buffer});
        await q('report-mux-a').filter({hasText:/137 packets/}).waitFor({state:'attached'});
        await q('tab-gsi').click();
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
        const label=name=>select.locator('option[value="'+name+'"]').textContent();
        assert.match(await label(local.name),/Installed · Untested/);
        assert.equal(await select.inputValue(),'');
        await select.selectOption(local.name);
        assert.equal(await q('gi-model').inputValue(),'ollama');
        assert.match(await q('ollama-status').innerText(),/Untested.*sample data/);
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
        assert.match(await label(local.name),/Answered$/);
        assert.deepEqual(await sources('gi-references').allTextContents(),['TS A · 137 packets','TS A · 37 trailing bytes']);
        await q('gi-reference-label').click();
        await sources('gi-references').nth(1).press('Enter');
        await q('ts-finding').filter({hasText:/Deck A .*37/}).waitFor();
        assert.equal(await page.evaluate(()=>document.activeElement.id),'ts-finding');
        await q('tab-gsi').click();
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
        assert.doesNotMatch(calls[2].body,/gi-sources|Check against measurements|bay-ts/);
        await explain();
        await q('gi-history-toggle').click();
        assert.deepEqual(await sources('gi-history').allTextContents(),['TS A · 137 packets','TS A · 37 trailing bytes']);
        await sources('gi-history').first().click();
        assert(await q('bay-ts').isVisible());
        await q('tab-gsi').click();
        for (mode of ['bad','html','invented','oversized','remote','units','memory']) {
            const start=calls.length;
            assert.deepEqual(await explain(),measured);
            assert.equal(await sources('gi-references').count(),0);
            assert(!/bad|xxx|9876|137 packets\. Check/.test(await q('gi-advice').innerText()));
            assert.match(await label(local.name),/No usable answer$/);
            if(mode==='units') assert.doesNotMatch(await q('gi-advice').innerText(),/137 programs/);
            if(mode==='memory'){
                assert.match(await q('gi-status').innerText(),/out of memory/);
                assert.doesNotMatch(await q('gi-status').innerText(),/\/Users|private-model/);
                assert.match(await q('gi-advice').innerText(),/137 packets/);
            }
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
        assert.equal(await sources('gi-references').count(),0);

        const beforeMissing=calls.length;
        await q('gsi-question').fill('What is the audio drift?');
        await q('gi-read').click();
        await q('gi-advice').filter({hasText:'A/V drift is unknown'}).waitFor();
        assert.equal(calls.length,beforeMissing,'absent readings must stay local');

        // A single available finding still supports a written answer.
        mode='one';
        await q('ts-scan-a').setInputFiles({name:'different-private.ts',mimeType:'video/mp2t',buffer:buffer.subarray(0,136*188)});
        await q('report-mux-a').filter({hasText:/136 packets/}).waitFor({state:'attached'});
        await q('tab-gsi').click();
        if (!await q('gi-review').evaluate(el=>el.open)) await page.locator('#gi-review summary').click();
        await q('gsi-question').fill('How many packets?');
        await q('gsi-question').press('Enter');
        await q('gi-advice').filter({hasText:'There are 136 packets.'}).waitFor();
        assert.equal(await q('gi-notes').locator('li').count(),1);
        assert.deepEqual(await sources('gi-references').allTextContents(),['TS A · 136 packets']);
        assert.equal(await sources('gi-history').count(),0);
        assert.match(calls.at(-1).body,/How many packets/);
        assert.doesNotMatch(calls.at(-1).body,/different-private|private-recording/);
        await q('prompt-settings').locator('summary').first().click();
        await q('prompt-task').selectOption({label:'Transport integrity'});
        await q('prompt-instructions').fill('Focus on the packet count.');
        await q('prompt-temp').fill('0.35');
        await q('prompt-top').fill('0.85');
        await q('prompt-tokens').fill('384');
        assert.equal(await q('prompt-context').inputValue(),'');
        assert.equal(JSON.parse(calls.filter(c=>c.op==='chat').at(-1).body).options.num_ctx,1024);
        await q('prompt-context').selectOption('8192');
        await q('prompt-seed').fill('42');
        const beforeTuning=calls.length;
        await q('prompt-tokens').fill('20000');
        await q('gi-read').click();
        assert.equal(calls.length,beforeTuning);
        await q('prompt-tokens').fill('384');
        await q('gsi-question').fill('Count the packets');
        const preview=await q('prompt-preview').textContent();
        await q('gi-read').click();
        await q('gi-advice').filter({hasText:'There are 136 packets.'}).waitFor();
        const tuned=JSON.parse(calls.at(-1).body);
        assert.deepEqual(tuned.options,{temperature:0.35,top_p:0.85,num_predict:384,num_ctx:8192,seed:42});
        assert(tuned.messages[0].content.includes('Focus on the packet count.'));
        assert(tuned.messages.every(m=>preview.includes(m.content)));
        await q('prompt-reset').click();
        assert.equal(await q('prompt-instructions').inputValue(),'');
        assert.equal(await q('prompt-temp').inputValue(),'0');
        const afterManual=calls.length;
        await q('gi-style').selectOption('scientific');
        await q('gi-auto-write').check();
        await q('tab-report').click();
        await q('gi-written').filter({hasText:'There are 136 packets.'}).waitFor();
        assert.deepEqual(ops().slice(afterManual),['POST show','POST chat']);
        assert.doesNotMatch(calls.at(-1).body,/How many packets|private-recording|different-private/);
        assert.match(calls.at(-1).body,/Summarize the results/);
        assert.match(JSON.parse(calls.at(-1).body).messages[0].content,/testable hypothesis/);
        assert.deepEqual(await sources('gi-overview').allTextContents(),['TS A · 136 packets']);
        await sources('gi-overview').first().click();
        assert(await q('bay-ts').isVisible());
        // Replacing the recording invalidates both answers even at equal counts.
        const previous=await sources('gi-overview').first().elementHandle();
        await q('ts-scan-a').setInputFiles({name:'replacement.ts',mimeType:'video/mp2t',buffer:buffer.subarray(0,136*188)});
        await page.waitForFunction(el=>!el.isConnected,previous);
        assert.equal(await sources('gi-references').count(),0);
        await q('tab-report').click();
        await previous.evaluate(el=>el.click());
        assert(await q('bay-report').isVisible());
        await q('gi-written').filter({hasText:'There are 136 packets.'}).waitFor();
        assert.equal(await sources('gi-overview').count(),1);
        await q('tab-gsi').click();
        await q('gi-auto-write').uncheck();
        assert(await q('gi-written').isHidden());
        assert.deepEqual(await sources('gi-overview').allTextContents(),['TS A · 136 packets']);
        await q('model-open').click();
        const download=q('ollama-download');
        const before=calls.length;
        await q('ollama-choice').selectOption('custom');
        for(const name of ['../bad:tag','https://example.invalid/bad:tag','x:cloud','host.invalid/path:tag','--bad']){
            await q('ollama-tag').fill(name);
            await download.click();
            await q('ollama-update').filter({hasText:/Enter a local/}).waitFor();
        }
        await q('ollama-choice').selectOption('qwen3:4b');
        await download.evaluate(b=>b.click());
        assert.equal(calls.length,before,'synthetic clicks and malformed tags must not reach the registry');
        await download.click();
        await q('ollama-update').filter({hasText:/qwen3:4b is installed/}).waitFor();
        assert.equal(await select.inputValue(),'qwen3:4b');
        assert.match(await label('qwen3:4b'),/Installed · Untested/);
        assert.match(await q('ollama-status').innerText(),/Untested/);
        assert.deepEqual(ops().slice(before),['GET tags','POST pull','POST show','GET tags']);
        await download.click();
        await q('ollama-update').filter({hasText:/is installed/}).waitFor();
        assert.equal(calls.filter(c=>c.op==='pull').length,1,'reuse installed tag without a download');
        // A Mac may also offer Apple Intelligence. Its availability is
        // independent of the selected writer and the local test outcome.
        await page.addInitScript(()=>{
            Object.defineProperty(window,'webkit',{value:{messageHandlers:{videoBenchCapture:{
                postMessage:async body=>body.op==='modelAvailability'?'available':false
            }}}});
        });
        // No report yet. Check model readiness without sharing any media.
        await page.reload();
        await q('tab-gsi').click();
        await q('apple-idle').filter({hasText:/ready.*Apple Intelligence/i}).waitFor();
        await q('gi-idle-action').filter({hasText:/Choose reference/i}).waitFor();
        await q('gi-idle-models').click();
        await find.click();
        await select.selectOption(local.name);
        await find.click();
        await q('ollama-status').filter({hasText:/Selected tiny:latest.*Untested/}).waitFor();
        assert.equal(await select.inputValue(),local.name);
        const ready=calls.length;
        await q('ollama-test').evaluate(el=>el.click());
        assert.equal(calls.length,ready,'a synthetic click cannot start a test');
        await page.evaluate(()=>{window.failModelWorker=true;});
        await q('ollama-test').click();
        await q('ollama-status').filter({hasText:/worker could not run.*Reload/}).waitFor();
        assert.equal(calls.length,ready,'worker failure cannot send a question');
        await page.evaluate(()=>{window.failModelWorker=false;});
        mode='memory';
        await q('ollama-test').click();
        await q('ollama-status').filter({hasText:/out of memory/}).waitFor();
        assert.doesNotMatch(await q('ollama-status').innerText(),/private-model|Test passed/);
        assert.match(await label(local.name),/No usable answer$/);
        await select.selectOption('qwen3:4b');
        assert.match(await q('ollama-status').innerText(),/Untested/);
        await select.selectOption(local.name);
        assert.match(await q('ollama-status').innerText(),/out of memory.*smaller installed model/);
        await q('ollama-auto').check();
        assert(await q('gi-auto-write').isChecked());
        await q('options-close').click();
        mode='valid';
        await q('gi-idle-test').click();
        await q('gi-idle-source').filter({hasText:/Test passed/}).waitFor();
        assert(await q('apple-idle').isHidden());
        assert.equal(await q('gi-model').inputValue(),'ollama');
        assert.match(await label(local.name),/Answered$/);
        assert.match(await label('qwen3:4b'),/Untested$/);
        assert.deepEqual(ops().slice(ready),['POST show','POST chat','POST show','POST chat']);
        assert.match(calls.at(-1).body,/3 programs, 14 PIDs/);
        await q('ts-scan-a').setInputFiles({name:'new.ts',mimeType:'video/mp2t',buffer});
        await q('tab-report').click();
        await q('gi-written').filter({hasText:/137 packets/}).waitFor();
        assert.match(calls.at(-1).body,/0 programs/);
        assert.doesNotMatch(calls.at(-1).body,/3 programs|new\.ts/);
        await q('tab-gsi').click();
        assert(await q('gi-idle').isHidden());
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
