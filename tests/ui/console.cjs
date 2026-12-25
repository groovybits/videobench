// Exercise the real worklet over a loopback origin, with generated media only.
const assert=require('node:assert/strict');
const {spawn,execFileSync}=require('node:child_process');
const {mkdtempSync,rmSync,readFileSync}=require('node:fs');
const {join}=require('node:path');
const {once}=require('node:events');
const {createInterface}=require('node:readline');
const {tmpdir}=require('node:os');
const {chromium,webkit,firefox}=require('playwright');

function makePair(dir) {
    const rate=48000;
    const samples=Buffer.alloc(rate*5*4);
    let seed=19,level=0;
    for (let i=0;i<rate*5;i++) {
        if (i%960===0) {
            seed=(Math.imul(1664525,seed)+1013904223)>>>0;
            level=.02+.47*Math.pow(seed/4294967296,3);
        }
        samples.writeFloatLE(level*Math.sin(2*Math.PI*440*i/rate),4*i);
    }
    const at=2*rate*4,delay=3840*4;
    const delayed=Buffer.concat([samples.subarray(0,at),Buffer.alloc(delay),samples.subarray(at,-delay)]);
    for (const [name,input] of [['a',samples],['b',delayed]]) {
        execFileSync('ffmpeg',['-nostdin','-v','error','-n','-f','lavfi','-i','testsrc2=size=256x144:rate=12:duration=5',
            '-f','f32le','-ar','48000','-ac','1','-i','pipe:0','-c:v','libx264','-threads','1','-c:a','aac',
            '-b:a','128k','-movflags','+faststart',join(dir,name+'.mp4')],{input});
    }
}
async function run() {
    const dir=mkdtempSync(join(tmpdir(),'bench-instruments-'));
    const server=spawn('python3',['-B','tools/serve.py','--port','0'],{
        cwd:join(__dirname,'../..'),stdio:['ignore','pipe','inherit']});
    const lines=createInterface({input:server.stdout});
    let browser;
    try {
        const [url]=await once(lines,'line',{signal:AbortSignal.timeout(6000)});
        assert.match(url,/^http:\/\/127\.0\.0\.1:\d+\/videobench\/$/);
        makePair(dir);
        // A silent track is valid PCM. A video without a track has no levels.
        for (const kind of ['silent','video-only']) {
            const audio=kind==='silent'?['-f','lavfi','-i','anullsrc=r=48000:cl=mono:d=2','-c:a','aac']:['-an'];
            execFileSync('ffmpeg',['-nostdin','-v','error','-n','-f','lavfi','-i','testsrc2=size=256x144:rate=12:duration=2',
                ...audio,'-c:v','libx264','-threads','1',join(dir,kind+'.mp4')]);
        }
        const mobile=process.env.VIDEOBENCH_WEBKIT==='1';
        browser=mobile?await webkit.launch():process.env.VIDEOBENCH_FIREFOX==='1'?await firefox.launch():
            await chromium.launch({executablePath:process.env.CHROME_PATH||undefined,args:['--mute-audio']});
        const p=await browser.newPage({viewport:{width:mobile?390:1366,height:900},isMobile:mobile,hasTouch:mobile,serviceWorkers:'block'});
        p.setDefaultTimeout(9000);
        const issues=[];
        p.on('response',response=>{
            if (response.url().includes('/_queue/') && !response.ok()) {
                const request=response.request();
                issues.push('Queue '+response.status()+' origin '+request.headers().origin);
            }
        });
        p.on('pageerror',e=>issues.push(e.message));
        p.on('request',r=>{
            if (!r.url().startsWith('blob:') && (new URL(r.url()).origin!==new URL(url).origin ||
                (r.method()==='POST' && (!r.url().includes('/_queue/') || r.postData())))) issues.push(r.url());
        });
        const click=id=>p.locator('#'+id).click();
        const tab=id=>click('tab-'+id);
        const snap=async name=>{
            if (!process.env.BENCH_SHOTS) return;
            await p.screenshot({path:join(process.env.BENCH_SHOTS,name+(mobile?'-mobile':'')+'.png'),fullPage:true});
        };
        await p.goto(url);
        await p.locator('#show-tapes:enabled').waitFor({state:'attached'});
        assert.equal(await p.locator('.q-example').count(),0);
        assert.equal(await p.locator('#count').textContent(),'');
        await snap('idle');
        assert(await p.locator('#bay-report').isVisible());
        await p.locator('#tab-report').press('ArrowRight');
        assert(await p.locator('#bay-ratings .idle').isVisible());
        assert(await p.locator('#ratings').isHidden());
        await p.locator('#tab-ratings').press('ArrowRight');
        assert(await p.locator('#bay-gsi').isVisible());
        await p.locator('#tab-gsi').press('ArrowRight');
        assert(await p.locator('#bay-scopes').isVisible());
        await p.locator('#tab-scopes').press('ArrowRight');
        assert(await p.locator('#bay-streams').isVisible());
        await require('./test-card.cjs')(p);
        await p.locator('#show-tapes:enabled').waitFor({state:'attached'});
        assert.equal(await p.locator('#count').textContent(),'23',[await p.locator('#status').innerText(), ...issues].join(' '));
        await tab('audio');
        const audio=p.locator('#audio-panel');
        assert.equal(await audio.locator('.trace').count(),4);
        assert.match(await audio.innerText(),/Demo tone · 400 Hz/);
        assert.match(await audio.innerText(),/Demo tone · 600 Hz/);
        assert.doesNotMatch(await audio.innerText(),/Load and inspect|empty/);
        assert.equal(await p.locator('#sound-off').getAttribute('aria-pressed'),'true');
        await snap('demo-levels');
        await tab('sync');
        assert.equal(await p.locator('#sync-panel .trace').count(),2);
        const [demoTiming]=await Promise.all([p.waitForEvent('download'),
            p.getByRole('button',{name:'Save A/V timing'}).click()]);
        const drift=readFileSync(await demoTiming.path(),'utf8').trim().split(/\r?\n/).slice(1).map(row=>row.split(',')[3]);
        assert.deepEqual(drift,['0','0','0','0','','','125','125','125','125','']);
        await snap('demo-drift');
        await tab('cadence');
        await p.locator('.cd-next').click();
        assert.match(await p.locator('.cd-index').innerText(),/Gap 1\/1.*Possible B skip/);
        await snap('gap');
        await p.locator('.cd-before').click();
        assert.match(await p.locator('#position').innerText(),/Pair 9 /);
        await p.locator('.cd-next').click();
        await p.locator('.cd-after').click();
        assert.match(await p.locator('#position').innerText(),/Pair 10 /);
        for (const width of [320,390,768,1061,1366]) {
            await p.setViewportSize({width,height:900});
            for (const button of await p.locator('.selector button').all()) {
                await button.click();
                assert.equal(await p.locator('.bay:visible').count(),1);
                const excess=await p.evaluate(()=>Math.max(document.body.scrollWidth-innerWidth,
                    ...[...document.querySelectorAll('.bay:not([hidden]),.selector')].map(n=>n.scrollWidth-n.clientWidth)));
                assert(excess<3,(await button.innerText())+' overflow '+excess+' at '+width);
            }
        }
        await p.setViewportSize({width:mobile?390:1366,height:900});
        const [limits] = await Promise.all([
            p.context().waitForEvent('page',{timeout:9000}),
            p.locator('#limits a').click(),
        ]);
        await limits.locator('#limits-details[open]').waitFor({timeout:9000});
        assert.equal(limits.url(),new URL('tools.html#limits-details',url).href);
        assert(await limits.evaluate(()=>window.opener===null));
        await limits.close();
        await p.bringToFront();
        assert.equal(await p.locator('#count').textContent(),'23');
        await p.locator('#deck-more summary').click(); await click('clear');
        await p.goto(new URL('tools.html#filters-panel',url).href);
        await p.locator('#filters-panel').waitFor();
        assert.equal(await p.locator('#decoding, #demo').count(),0);
        const bar=p.locator('.fx > .fx-bar');
        assert.equal(await bar.locator('select').first().locator('option').count(),34);
        await bar.locator('input').fill('blockdetect');
        await bar.locator('select').last().selectOption('b');
        assert.match(await p.locator('.fx-details pre').innerText(),/encode\.mp4[\s\S]*blockdetect/);
        await p.locator('.fx-inventory summary').click();
        const buffer=execFileSync('ffmpeg',['-hide_banner','-filters']);
        await p.locator('.fx-inventory input[type=file]').setInputFiles({name:'filters.txt',mimeType:'text/plain',buffer});
        await p.locator('.fx-inventory input[type=search]').fill('blockdetect');
        assert.match(await p.locator('.fx-inventory ul').innerText(),/blockdetect/);
        await snap('filters');
        for (const width of [320,390,768,1061,1366]) {
            await p.setViewportSize({width,height:900});
            assert(await p.evaluate(()=>document.body.scrollWidth<=innerWidth+1),'Tools overflow at '+width);
        }
        await p.setViewportSize({width:mobile?390:1366,height:900});
        await p.goto(url);
        await p.locator('#show-tapes:enabled').waitFor({state:'attached'});
        for (const side of ['a','b']) await p.locator('#'+side).setInputFiles(join(dir,side+'.mp4'));
        await click('compare');
        await p.locator('#show-tapes:enabled').waitFor({state:'attached',timeout:60000});
        assert(Number(await p.locator('#count').textContent())>=40,await p.locator('#status').innerText());
        await tab('streams');
        assert.match(await p.locator('#streams-panel').innerText(),/256 × 144/);
        await snap('streams');
        await tab('audio');
        // The file preset has already started A. Verify that cancelling it
        // stops the chain before B, then exercise both manual controls.
        await p.locator('#measure-a').filter({hasText:'Cancel'}).waitFor();
        await click('measure-a');
        await p.getByText('Scan cancelled.').waitFor();
        await p.locator('#measure-b:enabled').filter({hasText:'Measure B'}).waitFor();
        assert.match(await p.locator('#report-sound').textContent(),/Audio scan cancelled/);
        await click('measure-a');
        await p.locator('#measure-a').filter({hasText:'Cancel'}).waitFor();
        await click('measure-a');
        await p.getByText('Scan cancelled.').waitFor();
        for (const side of ['a','b']) {
            await click('measure-'+side);
            await p.locator('#measure-'+side).filter({hasText:'Measure'}).waitFor({timeout:16000});
        }
        assert(await p.locator('#audio-panel .trace').count()>=4,await p.locator('#audio-panel').innerText());
        await snap('levels');
        await tab('sync');
        await snap('drift');
        const save=p.getByRole('button',{name:'Save A/V timing'});
        assert(await save.isVisible(),await p.locator('#sync-panel').innerText());
        const [file]=await Promise.all([p.waitForEvent('download'),save.click()]);
        const rows=readFileSync(await file.path(),'utf8').trim().split(/\r?\n/).slice(1).map(s=>s.split(',')).filter(r=>r[3]!=='');
        const end=rows.filter(r=>Number(r[0])>2450);
        assert(end.length>=3 && end.every(r=>Math.abs(Number(r[3])-80)<=15),JSON.stringify(rows));
        console.log('Measured 80 ms step in '+end.length+' windows:',end.map(r=>r[3]).join(', '),'ms');
        await p.locator('#deck-more summary').click(); await click('clear');
        assert.equal(await p.locator('.trace,.cd-map,.readings').count(),0);
        await click('options-open');
        await p.locator('#auto-audio').uncheck();
        await click('options-close');
        for (const kind of ['silent','video-only']) {
            await p.locator('#a').setInputFiles(join(dir,kind+'.mp4'));
            await click('inspect');
            await p.locator('#show-tapes:enabled').waitFor({state:'attached',timeout:30000});
            await tab('audio');
            assert.match(await audio.innerText(),/Deck B is empty/,kind+' inspection · '+await p.locator('#status').innerText());
            assert.equal(await audio.locator('.trace').count(),0);
            await click('measure-a');
            await p.locator('#measure-a').filter({hasText:'Measure'}).waitFor({timeout:16000});
            if (kind==='silent') {
                assert.match(await audio.innerText(),/100.0%/,await audio.innerText());
                assert(await audio.locator('.trace').count()>=2);
            } else {
                assert.match(await audio.innerText(),/No playable audio track/,await audio.innerText());
                assert.equal(await audio.locator('.trace').count(),0);
            }
            await p.locator('#deck-more summary').click(); await click('clear');
        }
        assert.deepEqual(issues,[]);
        console.log('PASS single instrument, gap navigation, 320–1366 px, filter inventory, clip data, audio, drift, reset.');
    } finally {
        await browser?.close();
        lines.close();
        server.kill();
        rmSync(dir,{recursive:true,force:true});
    }
}
run().catch(e=>{console.error(e);process.exitCode=1;});
