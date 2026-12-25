// Run with node tests/ui/direct.cjs FOLDER containing the generated AVC control in tests/quality/cli-vmaf.py.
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
        const dir=process.argv[2];
        const widths=process.env.TEST_WIDTHS ? process.env.TEST_WIDTHS.split(',').map(Number):[390,1280];
        for(const width of widths) {
            const narrow=width<1180;
            const page=await browser.newPage({viewport:{width,height:width===320?568:844},hasTouch:narrow,isMobile:narrow});
            const errors=[];
            page.on('pageerror',e=>{errors.push(e.message);console.log(e.message)});
            page.on('console',m=>{if(m.type()==='error')console.log(m.text().slice(0,220));});
            page.on('request',r=>{
                if (/^https?:/.test(r.url()) && new URL(r.url()).origin!==new URL(url).origin) errors.push('off-site request');
            });
            page.setDefaultTimeout(5000);
            await page.goto(url);
            const button=key=>page.locator('#'+key+'-open');
            // The direct test chooses Run VMAF manually after recording.
            await button('options').click();
            await page.locator('#auto-preview').uncheck();
            await page.locator('#options-close').click();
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
            const q=id=>page.locator('#'+id);
            async function pick(btn,name) {
                const [dialog]=await Promise.all([page.waitForEvent('filechooser'),q(btn).click()]);
                await dialog.setFiles(path.join(dir,name+'.mp4'));
            }
            async function scored() {
                await q('vmaf-view').waitFor();
                await page.waitForFunction(()=>!document.getElementById('vmaf-readings').hidden ||
                    document.getElementById('vmaf-stop').hidden,null,{timeout:120000});
                console.log('VMAF',await q('vmaf-state').textContent());
                assert(await q('vmaf-readings').isVisible());
                await layout('#vmaf-view');
                await photo('scores');
                console.log(await q('vmaf-readings').locator('.vm-coverage').innerText(),
                    await q('vmaf-readings').locator('.vm-models').innerText());
            }
            await button('encoder').click();
            await layout('#encoder-view');
            await photo('empty');
            assert(await q('encoder-run').isDisabled());
            await pick('encoder-source','reference');
            await photo('encode');
            await q('encoder-preflight[data-state=ready]').waitFor();
            assert(await q('encoder-run').isEnabled());
            async function encode(cancel=false) {
                // The 16-frame fixture can finish between two Playwright calls.
                // Observe actual meter updates and cancel on the first partial frame.
                const trace=await q('encoder-progress').evaluateHandle((panel,cancel)=>{
                    const bar=panel.querySelector('progress'), stop=document.getElementById('encoder-stop');
                    const label=panel.querySelector('strong'), samples=[];
                    const observer=new MutationObserver(()=>{
                        if(!bar.getClientRects().length || getComputedStyle(bar).visibility!=='visible')return;
                        const value=bar.hasAttribute('value')?bar.value:null;
                        const frame=panel.querySelector('span').textContent.match(/^Frame (\d+) of (\d+)$/);
                        samples.push({value,frame:frame?.slice(1).map(Number),text:label.innerText,
                            accessible:bar.getAttribute('aria-valuetext'),active:!stop.hidden});
                        if(cancel && value>0 && value<99 && !stop.hidden && !stop.disabled)stop.click();
                    });
                    observer.observe(bar,{attributes:true,attributeFilter:['hidden','value']});
                    return {samples,observer};
                },cancel);
                await q('encoder-run').click();
                await q('encoder-stop').waitFor({state:'hidden',timeout:60000});
                const samples=await trace.evaluate(({samples,observer})=>{observer.disconnect();return samples;});
                await trace.dispose();
                const partial=samples.find(s=>s.active && s.value>0 && s.value<99 && s.frame);
                assert(partial,JSON.stringify(samples));
                const [frame,total]=partial.frame;
                assert.equal(total,16);
                assert.equal(partial.value,Math.floor(100*frame/total));
                assert.equal(partial.text,partial.value+'%');
                assert(partial.accessible.startsWith(partial.text+' · '));
                if(cancel) {
                    assert(!samples.some(s=>s.value===100));
                    assert(await q('encode-meter').isHidden());
                    assert.match(await q('encoder-status').textContent(),/cancelled/i);
                    await q('encoder-preflight[data-state=ready]').waitFor();
                    assert(await q('encoder-run').isEnabled());
                    return;
                }
                assert.equal(samples.at(-1)?.value,100);
                assert.equal(samples.at(-1).text,'100%');
                assert.equal(samples.at(-1).accessible,'100% · Ready in deck B');
                assert(await q('encode-meter').isVisible());
            }
            if(width===320)await encode(true);
            await encode();
            console.log('Encode',await q('encoder-status').textContent());
            await photo('ready');
            assert(await q('encoder-editor').getByText('Run VMAF',{exact:true}).isVisible());
            if(width===390 || process.env.RUN_SCORE) {
                await q('encoder-editor').getByText('Run VMAF',{exact:true}).click();
                await scored();
                await q('vmaf-close').click();
            } else await q('encoder-close').click();
            await button('vmaf').click();
            await layout('#vmaf-view');
            await pick('vmaf-b','encode');
            await photo('vmaf');
            await q('vmaf-run').click();
            if(width===1280 || process.env.RUN_SCORE) {
                await scored();
                assert.match(await q('vmaf-readings').innerText(),/15\/16 scored/);
                const [file]=await Promise.all([page.waitForEvent('download'),q('vmaf-json').click()]);
                const report=JSON.parse(fs.readFileSync(await file.path()));
                assert.deepEqual(report.alignment.pairs.map(([a,b])=>[a,b]),Array.from({length:15},(_,i)=>[i+(i>=7),i]));
                if(process.env.BENCH_SHOTS)await file.saveAs(path.join(process.env.BENCH_SHOTS,'quality.json'));
            } else {
                await q('vmaf-stop').click();
                assert(await q('vmaf-readings').isHidden());
            }
            if (width===320) {
                await pick('vmaf-b','smaller');
                await q('vmaf-run').click();
                await scored();
                assert.match(await q('vmaf-readings').innerText(),/640×360 → 1920×1080/);
                assert(await q('vmaf-meter').isHidden());
                await pick('vmaf-b','untagged');
                await q('vmaf-run').click();
                await page.locator('#vmaf-feedback[data-state=error]').waitFor();
                assert.match(await q('vmaf-state').textContent(),/VMAF stopped.*Deck B.*BT.709/);
                assert.equal(await q('vmaf-run').innerText(),'Retry VMAF');
                assert(await q('vmaf-readings').isHidden());
                await pick('vmaf-b','encode');
                assert.equal(await q('vmaf-run').innerText(),'Run VMAF');
            }
            await q('vmaf-close').click();
            await page.close();
            assert.deepEqual(errors,[]);
            console.log('PASS',width,'direct encode and score');
        }
    } finally {
        server.kill();
        if(browser)await browser.close();
    }
})().catch(err=>{console.error(err);process.exitCode=1});
