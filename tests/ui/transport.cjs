// Driven by python3 -IB prove_compare.py --browser in transport/.
const {chromium}=require('playwright');
const {spawn}=require('node:child_process');
const {once}=require('node:events');
const {createInterface}=require('node:readline');
const fs=require('node:fs');
const path=require('node:path');
const assert=require('node:assert/strict');

(async()=>{
    const server=spawn('python3',['-B','tools/serve.py','--port','0'],{stdio:['ignore','pipe','inherit']});
    let browser;
    try {
        const [url]=await once(createInterface({input:server.stdout}),'line',{signal:AbortSignal.timeout(8000)});
        assert.match(url,/^http:\/\/127\.0\.0\.1:\d+\/videobench\/$/);
        browser=await chromium.launch({executablePath:process.env.CHROME_PATH,args:['--mute-audio',
            '--disable-background-networking','--disable-extensions','--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE 127.0.0.1']});
        for(const width of [320,390,1280]) {
            const narrow=width<1180;
            const page=await browser.newPage({viewport:{width,height:width===320?568:844},hasTouch:narrow,isMobile:narrow});
            const errors=[];
            page.on('pageerror',e=>errors.push(e.message));
            page.on('request',r=>{
                if (/^https?:/.test(r.url()) && new URL(r.url()).origin!==new URL(url).origin) errors.push('off-site request');
            });
            page.setDefaultTimeout(5000);
            await page.goto(url);
            async function checkHeight(){
                if(narrow) return;
                const [used,available]=await page.locator('#ts-view').evaluate(el=>[el.scrollHeight,el.clientHeight]);
                assert(used<=available+1,'transport readout should fit on desktop '+used+'/'+available);
            }
            const layout=async id=>{
                const view=page.locator(id);
                assert(await view.isVisible(),id);
                const dims=await view.evaluate(v=>[v.scrollWidth,v.clientWidth]);
                assert(dims[0]<=dims[1]+1,JSON.stringify([width,id,dims]));
            };
            const photo=async label=>{
                if(process.env.BENCH_SHOTS && (width===390 || width===1280))
                    await page.screenshot({path:path.join(process.env.BENCH_SHOTS,width+'-'+label+'.png')});
            };
            await page.locator('#encoder-editor select').first().waitFor({state:'attached'});
            await layout('html');
            const root=process.argv[2], file=name=>path.join(root,name);
            const get=id=>page.locator('#ts-'+id);
            const click=id=>get(id).click();
            const load=async name=>{
                await get('file').setInputFiles(file(name+'.json'));
                await get('selector').waitFor({state:'visible'});
                assert.match(await get('status').innerText(),/unverified/);
                await layout('#ts-view');
            };
            const waitStatus=async text=>get('status').filter({hasText:text}).waitFor({state:'visible'});
            const read=async side=>get('deck-'+side).locator('dd').allTextContents();
            const cut=JSON.parse(fs.readFileSync(file('trimmed.json')));
            await page.locator('#tab-streams').click();
            await click('open');
            await layout('#ts-view');
            await load('trimmed');
            assert.equal(await get('counts').innerText(),'38 pairs · Unpaired A 12 / B 0');
            for(const side of [0,1]){
                const d=cut.decks[side],frame=d.frames[cut.pairs[0][side]];
                assert.deepEqual(await read(side),[d.program,d.pid,...frame.slice(0,5),'Located'].map(x=>String(x??'—')));
            }
            await click('next');
            assert.equal(await get('label').innerText(),'Pair 2 of 38');
            await click('prev');
            await get('mode').selectOption({index:1});
            await get('position').press('End');
            assert.equal(await get('label').innerText(),'Picture A 11');
            assert.equal((await read(1))[7],'No pair');
            assert(await get('next').isDisabled());
            await get('verify').locator('summary').click();
            await get('a').setInputFiles(file('a.ts'));
            assert(await get('selector').isHidden());
            await get('b').setInputFiles(file('b.ts'));
            await waitStatus('Recording B does not match');
            assert(await get('selector').isHidden());
            await get('b').setInputFiles(file('trimmed.ts'));
            await waitStatus('Both recordings match');
            await get('verify').locator('summary').click();
            await layout('#ts-view');
            await checkHeight();
            await photo('transport');
            await get('counters').locator('summary').click();
            await layout('#ts-view');
            for(const side of [0,1]) {
                const stats=get('stats-'+side);
                const tr=cut.decks[side].transport;
                assert.match(await stats.innerText(),new RegExp('Multiplex '+tr.rates.reduce((a,r)=>a+r[2],0)+' bit/s'));
                assert.equal(await stats.locator('select[aria-label$="packet identifier"]').inputValue(),String(cut.decks[side].pid));
                await stats.locator('select[aria-label$="packet identifier"]').selectOption('0');
                assert.match(await stats.innerText(),new RegExp(tr.pids[0][1]+' packets · 0 CC'));
            }
            const strip=get('stats-0').locator('canvas');
            await strip.click({position:{x:2,y:20}});
            assert.match(await get('label').innerText(),/^Picture A [0-9]+$/);
            await strip.press('Home');
            assert.equal(await get('label').innerText(),'Picture A 0');
            await strip.press('End');
            assert.equal(await get('label').innerText(),'Pair 38 of 38');
            await get('stats-1').locator('canvas').press('Home');
            assert.equal(await get('label').innerText(),'Pair 1 of 38');
            await get('stats-0').scrollIntoViewIfNeeded();
            await photo('packet-details');
            await load('full');
            await get('counters').locator('summary').click();
            assert.match(await get('stats-0').innerText(),/Rate unavailable/);
            assert.equal(await get('counts').innerText(),'50 pairs · Unpaired A 0 / B 0');
            await get('verify').locator('summary').click();
            await get('a').setInputFiles(file('b.ts'));
            await get('b').setInputFiles(file('a.ts'));
            await waitStatus('Recording A does not match');
            assert(await get('selector').isHidden());
            await click('unverify');
            await waitStatus('unverified');
            if(process.argv[3]){
                const input=path.resolve(process.argv[3]);
                await get('file').setInputFiles(path.join(input,'cues.json'));
                await get('selector').waitFor({state:'visible'});
                const panel=get('cues');
                await panel.locator('summary').click();
                assert.match(await get('counts').innerText(),/50 pairs/);
                assert.match(await get('cue-label').innerText(),/Event 77/);
                assert.match(await get('cue-status').innerText(),/Shifted.*\+40 ms.*3600 ticks/);
                assert.match(await get('cue-clock').innerText(),/0 ticks/);
                const card=panel.locator('article').first();
                assert.match(await card.innerText(),/1 repeat/);
                await card.getByRole('button',{name:'Next record on A'}).click();
                assert.match(await card.innerText(),/Record 2\/2/);
                await layout('#ts-view');
                await get('cue-status').scrollIntoViewIfNeeded();
                await photo('cues');
                await click('cue-next');
                assert.match(await get('cue-label').innerText(),/Event 88/);
                assert.match(await get('cue-status').innerText(),/Cancelled.*unavailable/);
                await click('cue-next');
                assert.match(await get('cue-label').innerText(),/Event 99/);
                assert.match(await get('cue-status').innerText(),/Missing B.*unavailable/);
                await click('cue-next');
                assert.match(await get('cue-label').innerText(),/Time signal/);
                assert.match(await get('cue-status').innerText(),/No splice event ID/);
                await get('file').setInputFiles(path.join(input,'segments','cues.json'));
                await panel.locator('summary').click();
                const descriptor=panel.locator('.ts-descriptor').first();
                assert.match(await descriptor.innerText(),/Segment ID 4275878552.*0x34.*8589934715 ticks/);
                await panel.getByRole('button',{name:'Next descriptor on A'}).click();
                assert.match(await descriptor.innerText(),/0x80.*Unsupported/);
                await layout('#ts-view');
                console.log('PASS',width,'recorded cue shift, repeat, cancellation, missing event and segmentation');
            }
            if (process.argv[4]) {
                const panel=get('sei');
                const root=path.resolve(process.argv[4]);
                for (const name of ['avc','hevc','transcode']) {
                    await get('file').setInputFiles(path.join(root,name+'.json'));
                    await panel.locator('summary').waitFor({state:'visible'});
                    await checkHeight();
                    await panel.locator('summary').click();
                    assert.match(await get('counts').innerText(),/25 pairs/);
                    const cards=panel.locator('article');
                    if (name==='transcode') {
                        assert.equal(await get('sei-status').innerText(),'Messages only on A');
                        assert.match(await cards.first().innerText(),/Content light/);
                        assert.match(await cards.last().innerText(),/No recorded SEI/);
                        await panel.getByRole('button',{name:'Next message on A'}).click();
                        assert.match(await cards.first().innerText(),/Mastering display/);
                        await panel.getByRole('button',{name:'Next picture with SEI on A'}).click();
                        assert.equal(await get('label').innerText(),'Pair 13 of 25');
                    } else {
                        assert.equal(await get('sei-status').innerText(),'Same message types and sizes');
                        await panel.getByRole('button',{name:'Next picture with SEI on B'}).click();
                        assert.equal(await get('label').innerText(),'Pair 2 of 25');
                        assert.equal(await get('sei-status').innerText(),'Message structure differs');
                        assert.match(await cards.first().innerText(),/CEA-608/);
                        assert.match(await cards.last().innerText(),/CEA-708/);
                        await layout('#ts-view');
                        await panel.evaluate(e=>e.scrollIntoView({block:'center'}));
                        if(name==='hevc') await photo('sei');
                        await panel.getByRole('button',{name:'Next message on A'}).click();
                        assert.match(await cards.first().innerText(),/Type 511.*300 bytes/);
                    }
                    await layout('#ts-view');
                }
                console.log('PASS',width,'AVC and HEVC reorder, changed caption markers and removed metadata');
            }
            await load('unrelated');
            const clean=JSON.parse(fs.readFileSync(file('unrelated.json')));
            if(clean.decks.some(d=>d.transport?.cues)){
                assert.match(await get('cues').locator('summary').innerText(),/A 0 .* B 0/);
                assert.equal(await get('cue-label').count(),0);
            } else assert(await get('cues').isHidden());
            assert(await get('sei').isHidden());
            assert.equal(await get('counts').innerText(),'0 pairs · Unpaired A 50 / B 25');
            assert.equal(await get('mode').locator('option').count(),2);
            await get('mode').selectOption({index:1});
            assert.equal((await read(0))[7],'No pair');
            await get('file').setInputFiles({name:'bad.json',mimeType:'application/json',buffer:Buffer.from('{')});
            await waitStatus('Could not read');
            assert(await get('selector').isHidden());
            await load('trimmed');
            await click('clear');
            assert(await get('selector').isHidden());
            await click('close');
            await page.close();
            assert.deepEqual(errors,[]);
            console.log('PASS',width,'pair clocks, unpaired ranges, local verification and reset');
        }
    } finally {
        server.kill();
        if(browser)await browser.close();
    }
})().catch(err=>{console.error(err);process.exitCode=1});
