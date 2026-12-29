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
            assert(await page.locator('#auto-preview').isChecked());
            for (const side of ['a','b']) assert(await page.locator('#inspect-'+side).isHidden());
            await photo('main');
            await page.locator('#options-open').click();
            await page.locator('#auto-preview').uncheck();
            await page.locator('#options-close').click();
            for(const side of ['a','b']){
                const deck=page.locator('.deck-'+side), area=await deck.boundingBox();
                const encode=side==='a'?'#encoder-open':'#encoder-open-b';
                let previous;
                for(const id of [encode,'#play-'+side,'#inspect-'+side]){
                    const key=await deck.locator(id).boundingBox();
                    assert(area && key && key.width>0 && key.height>0 && key.x>=0 && key.x+key.width<=width+1 &&
                        key.x>=area.x-1 && key.x+key.width<=area.x+area.width+1 &&
                        key.y>=area.y-1 && key.y+key.height<=area.y+area.height+1 &&
                        (!narrow || key.height>=40),id+' missing or clipped at '+width);
                    if(previous) assert(previous.x+previous.width<=key.x+1 && Math.abs(previous.y-key.y)<=1,
                        id+' overlaps or wraps at '+width);
                    previous=key;
                }
            }
            await page.locator('#encoder-open').click();
            await layout('#encoder-view');
            await photo('encoder');
            const editor=page.locator('#encoder-editor');
            assert(await page.locator('#out-fps').isVisible());
            await require('./encoder-panels.cjs').quick(page);
            const recipe=page.locator('#encoder-plan');
            assert(await recipe.isVisible());
            assert.match(await editor.locator('.direct-title').innerText(),/This browser · H.264/);
            assert.match(await page.locator('#encoder-help summary').innerText(),/two bitrates/);
            await recipe.check();
            assert(await page.locator('#encoder-help').evaluate(el=>el.open));
            assert(await page.locator('#encoder-run').isHidden());
            await layout('#encoder-view');
            await editor.getByLabel('Codec').first().selectOption('libx265');
            await editor.getByLabel('Pixel format').first().selectOption('yuv420p10le');
            await editor.getByLabel('Max GOP').first().fill('90');
            await editor.getByLabel('B-frames').first().fill('0');
            await editor.getByLabel('Width (px)').first().fill('320');
            await editor.getByLabel('Height (px)').first().fill('180');
            await editor.getByLabel('Frame rate (fps)').first().selectOption('30000/1001');
            await editor.getByLabel('AAC (kb/s)').first().selectOption('128');
            const summary=await editor.locator('.direct-title').innerText();
            for (const field of ['FFmpeg recipe only','HEVC','4:2:0 10-bit','29.97 fps','Max GOP 90','0 B-frames','AAC 128 kb/s'])
                assert(summary.includes(field),field+' missing from '+summary);
            await layout('#encoder-view');
            const [file]=await Promise.all([page.waitForEvent('download'),editor.getByRole('button',{name:/Export/}).click()]);
            assert.equal(file.suggestedFilename(),'settings.json');
            const config=JSON.parse(fs.readFileSync(await file.path()));
            assert.equal(config.schema,'videobench.sweep.v1');
            const {width:w,height:h,fps,audio_kbps}=config.variants[0];
            assert.deepEqual([w,h,fps,audio_kbps],[320,180,'30000/1001',128]);
            const {codec,pixel_format,max_gop,max_b_frames}=config.variants[0];
            assert.deepEqual([codec,pixel_format,max_gop,max_b_frames],['libx265','yuv420p10le',90,0]);
            await recipe.uncheck();
            assert(await page.locator('#encoder-run').isVisible());
            assert.match(await editor.locator('.direct-title').innerText(),/This browser · H.264/);
            assert.equal(await editor.getByLabel('Width (px)').first().getAttribute('max'),'1920');
            if(process.env.BENCH_SHOTS && width===390)await file.saveAs(path.join(process.env.BENCH_SHOTS,'settings.json'));
            await page.locator('#encoder-close').click();
            await page.locator('#tab-vmaf').click();
            const inspect=page.locator('#bay-vmaf #vmaf-inspect');
            const button=await inspect.boundingBox();
            assert(button && button.x>=0 && button.x+button.width<=width+1 && (!narrow || button.height>=40));
            await inspect.click();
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
