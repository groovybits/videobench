// SPDX-License-Identifier: LGPL-2.1-or-later
// Invoked by browser.py with a one-use test origin and code on stdin.
const assert=require('node:assert/strict');
const {readFileSync}=require('node:fs');
const {join}=require('node:path');
const {chromium,webkit}=require('playwright');
const {base,code,answers,hosted,engine}=JSON.parse(readFileSync(0,'utf8'));
const packetQuestion='How many continuity errors and TEI indicators on Tape B?';
const counters='Tape B · 2 continuity errors · 3 transport error indicators · 297 packets scanned.';
let phase='startup';
async function test() {
    assert(/^https:\/\/127\.0\.0\.1:\d+$/.test(base));
    const browser=engine==='webkit'?await webkit.launch():await chromium.launch({executablePath:process.env.CHROME_PATH, args:['--disable-background-networking','--disable-extensions']});
    try {
        // Only the isolated TLS fixture has a disposable test certificate.
        const context=await browser.newContext({ignoreHTTPSErrors:true,serviceWorkers:'block',
            viewport:{width:390,height:844},hasTouch:true,isMobile:true});
        const posts=[],issues=[];
        const url=base+'/videobench/';
        const labs='https://ensomnia.net/lab/videobench/';
        let publicPage=true,intercept;
        const held=new Promise(resolve=>{intercept=resolve;});
        await context.route('**/*',route=>{
            const req=route.request(), target=new URL(req.url());
            if (target.protocol==='blob:') return route.continue();
            // Serve the public origin from this checkout. Only the private
            // one-use HTTPS fixture can receive any real network traffic.
            if(hosted && target.origin==='https://ensomnia.net' && req.method()==='GET' &&
                ['/lab/assets/mark.svg','/lab/workshop-small.webp'].includes(target.pathname)){
                return route.fulfill({path:join(__dirname,'../..',target.pathname)});
            }
            if(hosted && req.url().startsWith(labs) && req.method()==='GET'){
                const name=target.pathname.slice('/lab/videobench/'.length)||'index.html';
                assert(!name.includes('..'));
                return route.fulfill({path:join(__dirname,'../../lab/videobench',name)});
            }
            if(target.origin!==base){
                issues.push('nonlocal request');
                return route.abort();
            }
            if(req.method()==='POST') {
                posts.push(target.pathname);
                if(target.pathname==='/videobench/_answer/') {
                    const body=req.postDataJSON();
                    const question=phase==='manual question'?'What needs checking?':'';
                    if (phase==='packet question') {
                        if (!answers || !hosted || body.question!==packetQuestion || body.style!=='scientific' ||
                            Object.keys(body).sort().join(',')!=='evidence,instructions,question,style' ||
                            body.evidence!==counters || !/Use no numbers/.test(body.instructions))
                            issues.push('unexpected paired packet request');
                    } else if(!answers || !['manual question','manual summary'].includes(phase) ||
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
        // Model the user granting their browser's local network permission.
        if(hosted && engine==='chromium')await context.grantPermissions(
            ['local-network-access'],{origin:new URL(labs).origin});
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
        await page.goto((hosted?labs:url+'index.html')+'#gsi');
        await open();
        phase='private pairing controls';
        await q('paired-setup').waitFor();
        const connect=q('paired-connect'), input=q('paired-code');
        if(hosted){
            await q('paired-jump').click();
            const address=q('paired-address');
            for(const host of ['http://127.0.0.1','https://example.org','https://127.0.0.1:11434','https://10.0.0.2/private']){
                await address.fill(host);
                await connect.click();
                await status(/private HTTPS address/);
            }
            assert.deepEqual(posts,[]);
            await address.fill(base+'/videobench/#gsi');
        }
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
        const allow=q('paired-write');
        assert.equal(await allow.isVisible(),hosted && answers);
        if(hosted && answers){
            await allow.evaluate(el=>el.click());
            assert.equal(await q('gi-model').inputValue(),'paired');
            assert.equal(await q('gi-model').locator('[value="paired-text"]').count(),0);
            await allow.click();
            assert(await allow.isHidden());
        }
        assert.equal(await q('gi-model').inputValue(),answers?'paired-text':'paired');
        const writer=q('gi-model').locator('option[value="paired-text"]');
        assert.equal(await writer.count(),answers?1:0);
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
        assert.equal(await q('paired-disclosure').isVisible(),!answers);
        await q('gi-read').evaluate(el=>el.click());
        assert.equal(posts.length,2);
        if(answers){
            phase='private writing controls';
            assert.equal(await q('gi-model').inputValue(),'paired-text');
            assert(await q('paired-disclosure').isHidden());
            assert(await q('gi-disclosure').isVisible());
            assert.match(await q('gi-disclosure').innerText(),/paired computer/);
            assert(await q('gi-auto-write').isDisabled());
            assert(await q('gi-auto-option').isHidden());
            phase='style controls';
            if(!await q('prompt-settings').evaluate(el=>el.open))await page.locator('#prompt-settings>summary').click();
            await q('gi-style').selectOption('broadcast');
            await q('gsi-question').fill('What needs checking?');
            await q('gi-read').evaluate(el=>el.click());
            assert.equal(posts.length,2);
            phase='manual question';
            await q('gi-read').click();
            await q('gi-status').filter({hasText:/^Write with .+ · paired · Verify in Report\./}).waitFor();
            assert.match(await q('gi-from').innerText(),/Broadcast briefing/);
            assert.match(await q('gi-advice').innerText(),/Inspect the 37 trailing bytes/);
            await q('gi-style').selectOption('scientific');
            assert.equal(await q('gi-read').innerText(),'Summarize');
            assert.equal(posts.length,3);
            phase='manual summary';
            await q('gi-read').click();
            await q('gi-from').filter({hasText:/Scientific/}).waitFor();
            assert.match(await q('gi-status').innerText(),/^Write with .+ · paired · Verify in Report\./);
            if(hosted){
                phase='missing packet scan';
                await q('gsi-question').fill(packetQuestion);
                await q('gi-read').click();
                await q('gi-status').filter({hasText:/No model request/}).waitFor();
                assert.match(await q('gi-advice').innerText(),/Tape B packet scan unavailable/);
                assert.equal(posts.length,4);
                phase='packet question';
                const tape=readFileSync(join(__dirname,'../../lab/videobench/candle-example-297.ts'));
                await q('ts-scan-b').setInputFiles({name:'private.ts',mimeType:'video/mp2t',buffer:tape});
                await q('report-mux-b').filter({hasText:/2 CC · 3 TEI/}).waitFor({state:'attached'});
                await q('tab-gsi').click();
                await q('gsi-question').fill(packetQuestion);
                assert((await q('prompt-preview').textContent()).includes(counters));
                await q('gi-read').click();
                await q('gi-status').filter({hasText:'The paired computer could not produce an answer.'}).waitFor();
                assert.equal(await q('gi-advice').innerText(),counters);
                assert.equal(await q('gi-model').inputValue(),'paired-text');
                assert.equal(posts.length,5);
                // The original pairing remains usable for a deliberate retry.
                await q('gsi-question').fill(packetQuestion);
                await q('gi-read').click();
                await q('gi-status').filter({hasText:/paired · Verify in Report/}).waitFor();
                const answer=await q('gi-advice').innerText();
                assert(answer.startsWith(counters));
                assert.match(answer,/Inspect the program map/);
            }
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
        assert.equal(await writer.count(),0);
        const action=answers?'/videobench/_answer/':'/videobench/_rank/';
        assert.deepEqual(posts,['/videobench/_pair/','/videobench/_pair/',action,action,
            ...(hosted && answers?[action,action]:[]),'/videobench/_unpair/']);
        assert.deepEqual(issues,[]);
        console.log(engine,hosted?'hosted':'private',answers?'PASS opt-in private questions, manual summaries, writing styles and disconnect':
            'PASS static isolation, wrong code, pairing, cancel and retry, approved category ranking and disconnect');
    } finally {await browser.close();}
}
// Playwright action logs may contain typed input. Keep them off the console.
test().catch(()=>{console.error('FAILED paired step:',engine,phase);process.exitCode=1;});
