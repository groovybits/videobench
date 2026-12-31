// Real packet meter and player controls. The model is eleven synthetic bytes.
// The test worker verifies those bytes and then fails or delays its response.
const assert=require('node:assert/strict');
const {join}=require('node:path');
const {readFileSync}=require('node:fs');
const {createHash}=require('node:crypto');
const asset=file=>readFileSync(join(__dirname,'../../lab/videobench',file));
require('./local-player.cjs')(async page=>{
    const q=id=>page.locator('#'+id),click=id=>q(id).click();
    const tape=asset('candle-example-297.ts');
    assert.equal(tape.length,297*188);
    const question='How many continuity errors and TEI flags are in Tape B?';
    const {webReceipt}=await import('../../lab/videobench/candle-web.js');
    const digest=t=>createHash('sha256').update(t).digest('hex');
    const synthetic={...webReceipt,weightsSha256:digest('12345678'),tokenizerSha256:digest('ABC')};
    await page.addInitScript(()=>{
        window.calls=[];window.stops=0;
        const later=window.setTimeout;
        window.setTimeout=(fn,ms,...args)=>later(fn,ms===120000 && window.fault==='timeout'?400:ms,...args);
        const send=Worker.prototype.postMessage,stop=Worker.prototype.terminate;
        Worker.prototype.postMessage=function(data,...args){
            if(data?.op==='explain'){
                this.isAnswer=true;
                window.calls.push(data.question);
                data={...data,fault:window.fault};
            }
            return send.call(this,data,...args);
        };
        Worker.prototype.terminate=function(){
            if(this.isAnswer)window.stops++;
            return stop.call(this);
        };
    });
    await page.context().route(/\/videobench\/candle-(?:web|worker)\.js(?:\?.*)?$/,route=>{
        const file=new URL(route.request().url()).pathname.split('/').at(-1);
        const body=file==='candle-web.js'?asset(file).toString().replace('weights:491400032,tokens:7031645','weights:8,tokens:3')
            .replace(webReceipt.weightsSha256,synthetic.weightsSha256).replace(webReceipt.tokenizerSha256,synthetic.tokenizerSha256):`
            const receipt=${JSON.stringify(synthetic)};
            self.onmessage=async({data})=>{
                if(data.weights){
                    const ok=(await data.weights.text())==='12345678' && (await data.tokens.text())==='ABC';
                    postMessage(ok?{step:'verified',receipt}:{step:'untrusted'});
                } else if(data.fault==='unavailable')postMessage({step:'unavailable'});
                else if(data.fault!=='timeout')setTimeout(()=>postMessage({step:'answer',reply:{
                    request:data.request,field:data.field,recordSha256:receipt.recordSha256,
                    text:'Late interpretation.',used:1}}),600);
            };
            postMessage({step:'ready'});`;
        return route.fulfill({body,contentType:'text/javascript'});
    });
    const load=async n=>{
        await q('b').setInputFiles({name:'example.ts',mimeType:'video/mp2t',buffer:tape.subarray(0,n*188)});
        await page.waitForFunction(n=>document.getElementById('report-mux-b').textContent.includes(n+' packets'),n);
        if(n===297)assert.match(await q('report-mux-b').textContent(),/297 packets · 2 CC · 3 TEI/);
        await click('tab-gsi');
        if(!await q('gi-review').evaluate(el=>el.open))await page.locator('#gi-review>summary').click();
    };
    await page.reload();
    await click('options-open');
    if(!await q('model-setup').evaluate(el=>el.open))await page.locator('#model-setup>summary').click();
    for(const [key,name,data] of [['weights','sample.gguf','12345678'],['tokens','tokenizer.json','ABC']])
        await q('candle-'+key).setInputFiles({name,mimeType:'application/octet-stream',buffer:Buffer.from(data)});
    await click('options-close');
    await load(297);
    await q('gi-model').selectOption('candle');
    assert.equal(await q('gi-model').inputValue(),'candle');
    const messages={unavailable:/could not finish|unavailable|could not run/i,timeout:/timed out/i,cancel:/cancel+ed/i};
    try{
        for(const auto of [false,true]){
            for(const fault of ['unavailable','timeout','cancel','replace']){
                const before=await page.evaluate(f=>{window.fault=f;return window.calls.length;},fault);
                if(auto)await q('gi-auto-write').check();
                else{await q('gsi-question').fill(question);await click('gi-read');}
                await page.waitForFunction(n=>window.calls.length===n+1,before);
                assert.equal(await page.evaluate(()=>window.calls.at(-1)),auto?'':question);
                if(fault==='cancel'){
                    if(auto)await q('gi-auto-write').uncheck();
                    else await click('gi-cancel');
                }
                if(fault==='replace'){
                    await page.evaluate(()=>{window.fault='unavailable';});
                    await load(250);
                }
                await page.waitForFunction(n=>window.stops>=n+1,before);
                if(fault==='replace'){
                    await page.waitForTimeout(700);
                    for(const id of ['gi-advice','gi-written'])
                        if(!await q(id).evaluate(el=>el.hidden))assert.doesNotMatch(await q(id).textContent(),/297 packets|Late interpretation/);
                    if(auto)await q('gi-auto-write').uncheck();
                    else await load(297);
                }else if(auto && fault==='cancel'){
                    assert.equal(await q('gi-written').textContent(),'');
                    assert(await q('gi-written').isHidden());
                }else{
                    const detail=auto?'gi-written':'gi-advice';
                    if(auto)await click('tab-report');
                    await q(detail).waitFor({state:'visible'});
                    await q(auto?detail:'gi-status').filter({hasText:messages[fault]}).waitFor();
                    const text=await q(detail).textContent();
                    assert.match(text,/297 packets/);
                    assert.match(text,/2 continuity errors|2 CC/);
                    assert.match(text,/3 (?:transport error indicators|TEI)/);
                    assert.doesNotMatch(text,/Late interpretation/);
                    if(auto)assert.match(text,/^Measurements · /);
                    else assert(await q('gi-status').isVisible());
                    assert.match(auto?text:await q('gi-status').textContent(),messages[fault]);
                    if(auto){await click('tab-gsi');await q('gi-auto-write').uncheck();}
                }
                console.log('PASS',auto?'auto':'Ask',fault);
            }
        }
    }catch(error){
        for(const id of ['report-mux-b','gi-status','gi-advice','gi-written'])console.error(id,await q(id).textContent());
        throw error;
    }
},'empty');
