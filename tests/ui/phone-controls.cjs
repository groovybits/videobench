// Run with node tests/ui/phone-controls.cjs [local quality.json].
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
        for(const width of [320,390,768,1280,1728]) {
            const narrow=width<1180;
            const page=await browser.newPage({viewport:{width,height:width===320?568:844},hasTouch:narrow,isMobile:narrow});
            const errors=[];
            page.on('pageerror',e=>errors.push(e.message));
            page.on('request',r=>{
                if (/^https?:/.test(r.url()) && new URL(r.url()).origin!==new URL(url).origin) errors.push('off-site request');
            });
            page.setDefaultTimeout(5000);
            await page.goto(url);
            const button=key=>page.locator('#'+key+(narrow?'-quick':'-open'));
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
            for(const name of ['encoder','vmaf']){
                const b=await button(name).boundingBox();
                assert(b && b.y<180 && b.x>=0 && b.x+b.width<=width+1 && (!narrow || b.height>=40));
            }
            await photo('main');
            await button('encoder').click();
            await layout('#encoder-view');
            await photo('encoder');
            const editor=page.locator('#encoder-editor');
            await page.locator('#encoder-help summary').click();
            await page.locator('#encoder-plan').check();
            await editor.getByLabel('Width (px)').first().fill('320');
            await editor.getByLabel('Height (px)').first().fill('180');
            await editor.getByLabel('Frame rate (fps)').first().selectOption('30000/1001');
            await editor.getByLabel('AAC (kb/s)').first().selectOption('128');
            const [file]=await Promise.all([page.waitForEvent('download'),editor.getByRole('button',{name:/Export/}).click()]);
            assert.equal(file.suggestedFilename(),'settings.json');
            const config=JSON.parse(fs.readFileSync(await file.path()));
            assert.equal(config.schema,'videobench.sweep.v1');
            const {width:w,height:h,fps,audio_kbps}=config.variants[0];
            assert.deepEqual([w,h,fps,audio_kbps],[320,180,'30000/1001',128]);
            if(process.env.BENCH_SHOTS && width===390)await file.saveAs(path.join(process.env.BENCH_SHOTS,'settings.json'));
            await page.locator('#encoder-close').click();
            await button('vmaf').click();
            await layout('#vmaf-view');
            assert(await page.locator('#vmaf-run').isDisabled());
            await page.locator('#vmaf-help summary').click();
            assert(await page.locator('#vmaf-choose').isVisible());
            await photo('vmaf');
            if(width===390 && process.argv[2]){
                await page.locator('#vmaf-file').setInputFiles(path.resolve(process.argv[2]));
                await page.locator('#vmaf-readings').waitFor();
                await layout('#vmaf-view');
                await photo('results');
            }
            await page.locator('#vmaf-close').click();
            await page.close();
            assert.deepEqual(errors,[]);
            console.log('PASS',width,'encoder export and VMAF controls');
        }
    } finally {
        server.kill();
        if(browser)await browser.close();
    }
})().catch(err=>{console.error(err);process.exitCode=1});
