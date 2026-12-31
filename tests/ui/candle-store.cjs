// Real player controls and IndexedDB. Eleven synthetic bytes, a controlled
// worker, and no network model source. No claim of model inference.
const assert=require('node:assert/strict');
const {join}=require('node:path');
const {readFileSync}=require('node:fs');
const asset=f=>readFileSync(join(__dirname,'../../lab/videobench',f),'utf8');
const provider=`({
    model:webChoice.id,recordSha256:webChoice.recordSha256,
    providerName:'Generated example',license:'Test data',
    async open(model,signal) {
        window.starts.push(model);
        const data=window.scenario;
        if(data==='pending')return new Promise(()=>{});
        const stream=(text,hold=false)=>new ReadableStream({
            start(controller){
                controller.enqueue(new TextEncoder().encode(text));
                if(!hold) controller.close();
            }
        });
        return {model,recordSha256:data==='record'?'wrong':webChoice.recordSha256,
            tokens:stream(data==='token'?'ABD':'ABC'),
            weights:stream(data==='hold'?'1':data==='over'?'123456789':data==='bad'?'00000000':'12345678',data==='hold')};
    }
})`;
require('./local-player.cjs')(async page=>{
    const q=id=>page.locator('#'+id),click=id=>q(id).click();
    const notes=q('candle-storage-note');
    async function open(){
        await click('options-open');
        if(!await q('model-setup').evaluate(el=>el.open)) await page.locator('#model-setup>summary').click();
        await q('candle-save').waitFor();
    }
    const note=pattern=>notes.filter({hasText:pattern}).waitFor();
    const starts=()=>page.evaluate(()=>window.starts);
    const action=async scenario=>{
        await page.evaluate(x=>{window.scenario=x;},scenario);
        await click('candle-download');
    };
    const read=()=>page.evaluate(async()=>{
        const db=await new Promise((resolve,reject)=>{
            const req=indexedDB.open('videobench-candle-05',1);
            req.onsuccess=()=>resolve(req.result);
            req.onerror=()=>reject(req.error);
        });
        try{
            const pair=await new Promise((resolve,reject)=>{
                const get=db.transaction('model').objectStore('model').get('qwen-05');
                get.onsuccess=()=>resolve(get.result);
                get.onerror=()=>reject(get.error);
            });
            return pair?[await pair.weights.text(),await pair.tokens.text()]:null;
        }finally{db.close();}
    });
    // The development server normally permits the local queue. Replay the
    // shipping page verbatim, including its stricter connect-src policy.
    await page.route(page.url(),route=>route.fulfill({body:asset('index.html'),contentType:'text/html; charset=utf-8'}));
    await page.reload();
    await open();
    assert.equal(await q('candle-download').count(),0);
    assert.match(await q('candle-space').textContent(),/498 MB/);
    assert.equal(await page.locator('meta[http-equiv="Content-Security-Policy"]').count(),1);
    assert.match(await page.locator('meta[http-equiv="Content-Security-Policy"]').getAttribute('content'),/connect-src 'none'/);
    console.log('PASS default build has no automatic transfer or download provider');
    await page.addInitScript(()=>{
        // Exercise the fallback in browsers without writable private files.
        Object.defineProperty(navigator.storage,'getDirectory',{value:undefined});
        window.starts=[];window.explanations=[];
        // Force the report timer to win the race with the pending solo preview.
        // The packet scan is real. Only the ordering of the two timers is controlled.
        const later=window.setTimeout;
        window.setTimeout=(fn,ms,...args)=>{
            if (window.holdPreview && ms===900) {
                const timer=later(fn,60000,...args);
                window.runPreview=()=>{clearTimeout(timer);window.holdPreview=false;fn(...args);};
                return timer;
            }
            if (window.watchSummary && ms===550) return later(()=>{
                fn(...args);
                window.summaryTimerRan=true;
            },ms);
            return later(fn,ms,...args);
        };
        const send=Worker.prototype.postMessage;
        Worker.prototype.postMessage=function(data,...args){
            if(data?.op==='explain')window.explanations.push(data.question);
            return send.call(this,data,...args);
        };
    });
    const sent=()=>page.evaluate(()=>window.explanations);
    const ask=async text=>{
        await q('gsi-question').fill(text);
        await click('gi-read');
        await q('gsi-question:not([readonly])').waitFor();
    };
    const question='How many continuity errors and TEI flags are in Tape B?';
    const {webReceipt}=await import('../../lab/videobench/candle-web.js');
    // The unmodified storage worker hashes all eleven bytes. Only inference is simulated.
    const digest=t=>require('node:crypto').createHash('sha256').update(t).digest('hex');
    const synthetic={...webReceipt,weightsSha256:digest('12345678'),tokenizerSha256:digest('ABC')};
    let online=true;
    const routes=page.context();
    await routes.route(/\/videobench\/(?:bench|candle-web|candle-worker)\.js(?:\?.*)?$/,async route=>{
        const file=new URL(route.request().url()).pathname.split('/').at(-1);
        let body=asset(file);
        if(file==='bench.js'&&online)body=body.replace('mountCandleStorage($,candleBridge,candleBusy)',
            'mountCandleStorage($,candleBridge,candleBusy,'+provider+')');
        if(file==='candle-web.js')body=body.replace('weights:491400032,tokens:7031645','weights:8,tokens:3')
            .replace(webReceipt.weightsSha256,synthetic.weightsSha256)
            .replace(webReceipt.tokenizerSha256,synthetic.tokenizerSha256);
        if(file==='candle-worker.js')body=`
            const receipt=${JSON.stringify(synthetic)};
            self.onmessage=async({data})=>{
                if (data.weights) {
                    const ok=(await data.weights.text())==='12345678' && (await data.tokens.text())==='ABC';
                    postMessage(ok?{step:'verified',receipt}:{step:'untrusted'});
                } else {
                    const {request,field}=data,recordSha256=receipt.recordSha256;
                    postMessage({step:'answer',reply:data.op==='explain'?
                        {request,field,recordSha256,text:data.question==='Explain this packet scan.'?
                            'All 297 packets arrived intact.':'Review the selected packet scan.',used:1}:
                        {request,field,recordSha256,check:'continuity'}});
                }
            };
            postMessage({step:'ready'});`;
        await route.fulfill({body,contentType:'text/javascript'});
    });
    try{
        await page.reload();
        await open();
        assert.deepEqual(await starts(),[]);
        assert.equal(await read(),null);
        await q('candle-download').evaluate(el=>el.click());
        assert.deepEqual(await starts(),[]);
        await action('ok');await note(/Verified and selected/);
        assert.deepEqual(await starts(),['qwen-05']);
        assert.equal(await q('gi-model').inputValue(),'candle');
        const saved=['12345678','ABC'];
        assert.deepEqual(await read(),saved);
        console.log('PASS one click, real IndexedDB commit and exact bytes, selected Candle');
        for(const fault of ['hold','pending','bad','token','over','record','quota']){
            if(fault==='quota')await page.evaluate(()=>Object.defineProperty(navigator.storage,'estimate',
                {configurable:true,value:async()=>({quota:10,usage:2})}));
            const n=(await starts()).length;
            await action(fault);
            if(fault==='pending'){await note(/Receiving/);await click('candle-cancel');}
            if(fault==='hold'){
                await page.waitForFunction(()=>document.getElementById('candle-progress').value===4);
                await click('candle-cancel');
            }
            await note(/Stopped|failed|Could not|Not enough/);
            await q('candle-save:enabled').waitFor();
            assert.equal((await starts()).length,n+Number(fault!=='quota'));
            if(fault==='quota')await page.evaluate(()=>{delete navigator.storage.estimate;});
            assert.deepEqual(await read(),saved);
            assert.equal(await q('gi-model').inputValue(),'candle');
            console.log('PASS retained pair on',fault,await notes.textContent());
        }
        // Failure after verification must leave the previous IDB transaction intact.
        await page.evaluate(()=>{
            const old=IDBObjectStore.prototype.put;
            IDBObjectStore.prototype.put=function(...args){
                const result=old.apply(this,args);
                if(this.name==='model'){
                    IDBObjectStore.prototype.put=old;
                    result.onsuccess=()=>this.transaction.abort();
                }
                return result;
            };
        });
        await action('ok');await note(/Could not/);
        assert.deepEqual(await read(),saved);
        console.log('PASS aborted write transaction preserves both files');
        online=false;
        await page.reload();await open();
        assert.equal(await q('candle-download').count(),0);
        await click('candle-reopen');await note(/Verified and selected/);
        assert.equal(await q('gi-model').inputValue(),'candle');
        assert.deepEqual(await starts(),[]);
        assert.deepEqual(await read(),saved);
        console.log('PASS provider absent after reload, explicit recheck and use');
        await click('options-close');
        await page.evaluate(()=>{window.holdPreview=true;});
        await q('b').setInputFiles(join(__dirname,'../../lab/videobench/candle-example-297.ts'));
        await page.waitForFunction(()=>document.getElementById('report-mux-b').textContent.includes('297 packets'));
        await click('tab-gsi');
        if(!await q('gi-review').evaluate(el=>el.open))await page.locator('#gi-review>summary').click();
        assert.deepEqual(await sent(),[]);
        assert.equal(await q('gi-auto-write').isChecked(),false);
        assert.equal(await q('report-writer').evaluate(el=>el.hidden),false);
        await ask('Were all packets delivered on Tape B?');
        assert.match(await q('gi-status').textContent(),/cannot establish complete delivery/);
        assert.deepEqual(await sent(),[]);
        await ask('Explain this packet scan.');
        assert.match(await q('gi-status').textContent(),/cannot verify that claim/);
        assert.doesNotMatch(await q('gi-advice').textContent(),/arrived intact/);
        assert.equal(await page.locator('[data-candle-hint]').count(),0);
        assert.deepEqual(await sent(),['Explain this packet scan.']);
        console.log('PASS no standby questions, no model request for unmeasured delivery, fabricated packet claim suppressed');
        await ask(question);
        await page.waitForFunction(()=>document.querySelector('[data-candle-hint]'));
        const answer=await q('gi-advice').textContent();
        assert.match(answer,/297 packets/);
        assert.match(answer,/Tape B · 2 continuity errors · 3 transport error indicators/);
        assert.match(answer,/Candle · Review the selected packet scan/);
        console.log('PASS actual measurements, controlled suggestion',answer);
        await page.waitForFunction(()=>typeof window.runPreview==='function');
        await page.evaluate(()=>{window.watchSummary=true;});
        await q('gi-auto-write').check();
        await page.waitForFunction(()=>window.summaryTimerRan);
        assert.equal(await q('gi-written').textContent(),'','Do not start the model for a provisional report');
        await page.evaluate(()=>{window.watchSummary=false;window.runPreview();});
        await page.waitForFunction(()=>document.getElementById('gi-written').textContent.includes('Review the selected packet scan.'));
        const first=['Explain this packet scan.',question,''];
        assert.deepEqual(await sent(),first);
        console.log('PASS one report summary via same stored pair after automatic preview');
        await q('gsi-question').fill('Keep this unsent question.');
        await open();await click('candle-reopen');await note(/Verified and selected/);
        assert.equal(await q('gi-auto-write').isChecked(),false);
        assert.equal(await q('gsi-question').inputValue(),'Keep this unsent question.');
        assert.deepEqual(await sent(),first);
        await click('options-close');
        console.log('PASS selection change retained draft and reset prior summary request');
        await open();await click('candle-remove');await note(/Saved model removed/);
        assert.equal(await read(),null);
        assert.deepEqual(await starts(),[]);
        assert.match(await q('report-mux-b').textContent(),/297 packets/);
        console.log('PASS Remove leaves prior measurements intact');
        // The same controls also accept a user-provided local pair when no provider exists.
        for (const [field,name,data] of [['weights','sample.gguf','12345678'],['tokens','tokenizer.json','ABC']])
            await q('candle-'+field).setInputFiles({name,mimeType:'application/octet-stream',buffer:Buffer.from(data)});
        assert.deepEqual(await sent(),first);
        await click('options-close');
        assert.equal(await q('report-writer').evaluate(el=>el.hidden),false);
        await ask(question);
        assert.match(await q('gi-advice').textContent(),/Candle · Review the selected packet scan/);
        await q('gi-auto-write').check();
        await page.waitForFunction(()=>document.getElementById('gi-written').textContent.includes('Review the selected packet scan.'));
        const both=[...first,question,''];
        assert.deepEqual(await sent(),both);
        console.log('PASS manual pair uses the same Ask and Auto-summary before saving');
        await open();await click('candle-save');await note(/Verified and selected/);
        assert.equal(await q('gi-auto-write').isChecked(),false);
        assert.deepEqual(await read(),saved);
        assert.equal(await q('candle-weights').evaluate(e=>e.files.length),0);
        await click('candle-clear');
        await note(/saved copy is available/);
        assert.deepEqual(await read(),saved);
        await click('candle-reopen');await note(/Verified and selected/);
        await click('candle-remove');await note(/Saved model removed/);
        assert.equal(await read(),null);
        assert.deepEqual(await starts(),[]);
        assert.deepEqual(await sent(),both);
        assert.equal(await q('report-writer').evaluate(el=>el.hidden),true);
        assert.match(await q('report-mux-b').textContent(),/297 packets/);
        console.log('PASS manual save, Clear selections, reopen, Remove, zero provider calls or new questions');
    }catch(e){
        console.error('Storage',await notes.textContent(),'model',await q('candle-note').textContent(),
            'advice',await q('gi-advice').textContent(),'summary',await q('gi-written').textContent());
        throw e;
    }
},'empty');
