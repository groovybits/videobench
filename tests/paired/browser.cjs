// SPDX-License-Identifier: LGPL-2.1-or-later
// Invoked by browser.py with a one-use test origin and code on stdin.
const assert=require('node:assert/strict');
const {readFileSync}=require('node:fs');
const {join}=require('node:path');
const {webkit}=require('playwright');
const {base,code,answers}=JSON.parse(readFileSync(0,'utf8'));
let phase='startup';
async function test() {
    assert(/^https:\/\/127\.0\.0\.1:\d+$/.test(base));
    const browser=await webkit.launch();
    try {
        // Only the isolated TLS fixture has a disposable test certificate.
        const context=await browser.newContext({ignoreHTTPSErrors:true,serviceWorkers:'block',
            viewport:{width:390,height:844},hasTouch:true,isMobile:true});
        const posts=[],issues=[];
        const url=base+'/videobench/';
        let publicPage=true,intercept;
        const held=new Promise(resolve=>{intercept=resolve;});
        await context.route('**/*',route=>{
            const req=route.request(), target=new URL(req.url());
            if (target.protocol==='blob:') return route.continue();
            if(target.origin!==base){
                issues.push('nonlocal request');
                return route.abort();
            }
            if(req.method()==='POST') {
                posts.push(target.pathname);
                if(target.pathname==='/videobench/_answer/') {
                    const body=req.postDataJSON();
                    const question=phase==='manual question'?'What needs checking?':'';
                    if(!answers || !['manual question','manual summary'].includes(phase) ||
                        Object.keys(body).sort().join(',')!=='evidence,question,style' ||
                        body.question!==question || body.style!==(question?'broadcast':'scientific') ||
                        !body.evidence.includes('137 packets') || /private\.ts|What needs checking/.test(body.evidence))
                        issues.push('unexpected answer request');
                }
                if(target.pathname==='/videobench/_rank/') {
                    const body=req.postDataJSON();
                    if (phase==='held rank') {
                        intercept(route);
                        return;
                    }
                    if(JSON.stringify(body)!=='{"keys":["muxClear","tail"]}') issues.push('invalid rank payload');
                }
            }
            if(publicPage && target.pathname==='/videobench/') {
                return route.fulfill({contentType:'text/html; charset=utf-8',
                    body:readFileSync(join(__dirname,'../../lab/videobench/index.html'))});
            }
            return route.continue();
        });
        const page=await context.newPage();
        page.setDefaultTimeout(6000);
        page.on('pageerror',()=>issues.push('script error'));
        const q=id=>page.locator('#'+id);
        const open=async()=>{
            await q('options-view').waitFor();
            await page.locator('#model-setup summary').click();
        };
        const status=pattern=>q('paired-status').filter({hasText:pattern}).waitFor();
        phase='static player';
        await page.goto(url+'#gsi');
        await open();
        assert(await q('paired-setup').isHidden());
        await q('paired-connect').evaluate(el=>el.click());
        assert.deepEqual(posts,[]);
        phase='private player';
        publicPage=false;
        await page.goto(url+'index.html#gsi');
        await open();
        phase='private pairing controls';
        await q('paired-setup').waitFor();
        const connect=q('paired-connect'), input=q('paired-code');
        await input.fill(String((Number(code)+1)%100000000).padStart(8,'0'));
        await connect.evaluate(el=>el.click());
        assert.deepEqual(posts,[]);
        phase='incorrect code';
        await connect.click();
        await status(/Code not accepted/);
        phase='pair';
        await input.fill(code);
        await connect.click();
        await status(/Paired for up to/);
        assert((await input.inputValue()).length===0);
        assert.equal(await q('gi-model').inputValue(),'paired');
        const writer=q('gi-model').locator('option[value="paired-text"]');
        assert.equal(await writer.evaluate(el=>el.hidden && el.disabled),!answers);
        assert.deepEqual(posts,['/videobench/_pair/','/videobench/_pair/']);
        await q('options-close').click();
        phase='transport scan';
        const buffer=Buffer.alloc(137*188+37,0xff);
        for(let i=0;i<buffer.length;i+=188)buffer.set([0x47,0x1f,0xff,0x10],i);
        await q('ts-scan-a').setInputFiles({name:'private.ts',mimeType:'video/mp2t',buffer});
        await q('report-mux-a').filter({hasText:/137 packets/}).waitFor({state:'attached'});
        await q('tab-gsi').click();
        if(!await q('gi-review').evaluate(el=>el.open))await page.locator('#gi-review summary').click();
        phase='rank';
        assert(await q('paired-disclosure').isVisible());
        await q('gi-read').evaluate(el=>el.click());
        assert.equal(posts.length,2);
        if(answers){
            phase='private writing controls';
            await q('gi-model').selectOption('paired-text');
            assert(await q('paired-disclosure').isHidden());
            assert(await q('gi-disclosure').isVisible());
            assert.match(await q('gi-disclosure').innerText(),/paired computer/);
            assert(await q('gi-auto-write').isDisabled());
            assert(await q('gi-auto-option').isHidden());
            await q('gi-style').selectOption('broadcast');
            await q('gsi-question').fill('What needs checking?');
            await q('gi-read').evaluate(el=>el.click());
            assert.equal(posts.length,2);
            phase='manual question';
            await q('gi-read').click();
            await q('gi-status').filter({hasText:/Written by/}).waitFor();
            assert.match(await q('gi-from').innerText(),/Broadcast briefing/);
            assert.match(await q('gi-advice').innerText(),/Inspect the 37 trailing bytes/);
            await q('gi-style').selectOption('scientific');
            assert.equal(await q('gi-read').innerText(),'Summarize');
            assert.equal(posts.length,3);
            phase='manual summary';
            await q('gi-read').click();
            await q('gi-from').filter({hasText:/Scientific/}).waitFor();
            assert.match(await q('gi-status').innerText(),/Written by/);
        } else {
            phase='held rank';
            await q('gi-read').click();
            const stalled=await held;
            await q('gi-cancel').click();
            await q('gi-status').filter({hasText:/Review canceled/}).waitFor();
            assert.match(await q('gi-notes').locator('li').first().innerText(),/137 packets/);
            phase='retry';
            await q('gi-read').click();
            await stalled.abort().catch(()=>{});
            await q('gi-status').filter({hasText:/First check selected by/}).waitFor();
            assert.match(await q('gi-notes').locator('li').first().innerText(),/37 extra bytes/);
        }
        phase='disconnect';
        await q('model-open').click();
        await q('paired-disconnect').click();
        await status(/Disconnected\./);
        assert.equal(await q('gi-model').inputValue(),'standard');
        assert(await writer.evaluate(el=>el.hidden && el.disabled));
        const action=answers?'/videobench/_answer/':'/videobench/_rank/';
        assert.deepEqual(posts,['/videobench/_pair/','/videobench/_pair/',action,action,'/videobench/_unpair/']);
        assert.deepEqual(issues,[]);
        console.log(answers?'PASS WebKit opt-in private questions, manual summaries, writing styles and disconnect':
            'PASS WebKit static isolation, wrong code, pairing, cancel and retry, approved category ranking and disconnect');
    } finally {await browser.close();}
}
// Playwright action logs may contain typed input. Keep them off the console.
test().catch(()=>{console.error('FAILED paired WebKit step:',phase);process.exitCode=1;});
