// SPDX-License-Identifier: LGPL-2.1-or-later
// Run once per browser. All media generated locally and player requests intercepted.
'use strict';
const assert=require('node:assert/strict');
const {execFileSync}=require('node:child_process');
const {join}=require('node:path');
const {tmpdir}=require('node:os');
const {mkdtempSync,readFileSync,rmSync}=require('node:fs');
const {chromium,webkit}=require('playwright');
const {advanced,external}=require('./encoder-panels.cjs');
const apple=process.env.VIDEOBENCH_WEBKIT==='1';
const ff=(...args)=>execFileSync('ffmpeg',['-nostdin','-n','-v','error','-threads','1',...args],{timeout:20000});

async function check(page,tmp) {
    const q=id=>page.locator('#'+id), preset=q('delivery-preset'), codec=q('out-codec');
    const help=q('delivery-local-guide'), action=q('delivery-to-b'), command=q('delivery-command');
    const option=id=>preset.locator('option[value="'+id+'"]');
    // Playwright's isDisabled() resolves an option to its parent select.
    const blockedOption=el=>el.evaluate(o=>o.disabled && o.matches(':disabled'));
    const openOption=el=>el.evaluate(o=>!o.disabled && o.matches(':enabled'));
    const file=join(tmp,'master.mp4');
    const input=['-f','lavfi','-i','testsrc2=size=640x360:rate=24:duration=1',
        '-f','lavfi','-i','aevalsrc=0.1*sin(2*PI*440*t)|0.1*sin(2*PI*880*t):s=48000:d=1',
        '-c:v','libx264','-threads:v','1','-bf','0','-pix_fmt','yuv420p','-c:a','aac'];
    ff(...input,'-vf','setparams=range=limited:color_primaries=bt709:color_trc=bt709:colorspace=bt709','-color_range','tv','-colorspace','bt709','-color_primaries','bt709','-color_trc','bt709',file);
    const master=readFileSync(file);
    await q('options-open').click();
    for(const key of ['auto-preview','auto-vmaf','auto-audio','auto-mux','auto-ai']) {
        await q(key).uncheck();
        await q(key).dispatchEvent('change');
    }
    await q('options-close').click();
    const open=async source=>{
        await q('a').setInputFiles(source);
        await q('encoder-open').click();
        await advanced(page);
    };
    const state=async()=>{
        const result=q('encoder-preflight:is([data-state=ready],[data-state=blocked])');
        await result.waitFor({timeout:12000});
        const blocked=await result.getAttribute('data-state')==='blocked';
        assert.equal(await action.isDisabled(),blocked);
        return blocked?await result.innerText():'';
    };
    async function refused(id,kind) {
        const message=await state();
        assert(message);
        assert.equal(await preset.inputValue(),id);
        assert.equal(await codec.inputValue(),id==='17'?'av1':'hevc');
        assert(await blockedOption(option(id)));
        assert(await blockedOption(codec.locator('option:checked')));
        assert.match(await option(id).textContent(),/^Unavailable/);
        const actual=await help.innerText();
        assert(actual.includes(message),actual);
        assert(actual.includes(kind),actual);
        assert.equal(await page.locator('#quick-panel .encoder-path').innerText(),actual);
        assert((await preset.getAttribute('aria-describedby')).includes('delivery-local-guide'));
        assert(await help.evaluate(el=>el.previousElementSibling.classList.contains('delivery-top')));
        assert(await help.evaluate(el=>el.scrollWidth<=el.clientWidth+1));
        console.log('PASS blocked with reason',actual);
    }
    await open(file);
    for (const id of ['16','17']) assert.match(await option(id).textContent(),/^Check here/);
    await page.evaluate(()=>{
        const original=VideoEncoder.isConfigSupported.bind(VideoEncoder);
        window.restore=()=>{VideoEncoder.isConfigSupported=original};
        window.release=[];
        VideoEncoder.isConfigSupported=config=>{
            if (!config.codec.startsWith('av01.')) return original(config);
            if (config.bitrate===4000000) return new Promise(resolve=>window.release.push(()=>resolve({supported:false})));
            return Promise.resolve({supported:false});
        };
    });
    await preset.selectOption('17');
    await page.waitForFunction(()=>window.release.length>0);
    assert(await action.isDisabled());
    assert.match(await help.innerText(),/Checking AV1/);
    await q('out-bitrate').fill('3500');
    const changed=await state();
    assert.match(changed,/AV1 Main encoding is unavailable/);
    assert(await openOption(option('17')),'custom settings cannot disable a different preset');
    assert.match(await option('17').textContent(),/^Check here/);
    await q('out-codec').selectOption('h264');
    assert.equal(await preset.inputValue(),'');
    assert.equal(await state(),'');
    await page.evaluate(async()=>{
        for (const release of window.release) release();
        await new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(r)));
    });
    assert(await action.isEnabled());
    assert.doesNotMatch(await help.innerText(),/AV1 Main encoding is unavailable/);
    console.log('PASS late AV1 result discarded after settings and codec change');
    await page.evaluate(()=>{window.restore();const real=VideoEncoder.isConfigSupported;
        VideoEncoder.isConfigSupported=c=>c.codec.startsWith('av01.')?Promise.resolve({supported:false}):real(c);});
    await preset.selectOption('17');
    await refused('17','Browser encoder');
    const original=await command.inputValue();
    assert.match(original,/libsvtav1/);
    await external(page);
    assert(await openOption(option('17')));
    assert(await q('delivery-copy-command').isEnabled());
    assert(await action.isDisabled());
    assert.equal(await command.inputValue(),original);
    await q('delivery-external').locator(':scope > summary').click();
    await q('delivery-panel[data-local]').waitFor();
    assert(await blockedOption(option('17')));
    assert.equal(await command.inputValue(),original);
    await page.evaluate(()=>window.restore());
    await preset.selectOption('16');
    if(await state()) await refused('16','Browser encoder');
    else console.log('HEVC available here');
    await q('out-bitrate').fill('25000');
    assert.match(await help.innerText(),/Settings.*20,000/);
    assert(await action.isDisabled());
    await q('encoder-close').click();
    const other=join(tmp,'untagged.mp4');
    ff(...input,other);
    await open({name:'master.mp4',mimeType:'video/mp4',buffer:readFileSync(other)});
    await preset.selectOption('17');
    await refused('17','Source');
    assert.match(await help.innerText(),/BT.709/);
    await q('encoder-close').click();
    await open(file);
    await preset.selectOption('17');
    let expected='av1';
    if(await state()) {
        await refused('17','Browser encoder');
        await q('delivery-adjust').tap();
        assert.equal(await preset.inputValue(),'');
        expected='h264';
        assert.equal(await state(),'');
    } else {
        assert.match(await option('17').textContent(),/^Ready/);
        assert.match(await help.innerText(),/AV1.*Ready/);
    }
    assert.equal(await codec.inputValue(),expected);
    assert.equal(await action.innerText(),'Encode A → B');
    await action.tap();
    await q('delivery-feedback').filter({hasText:/Ready in B/}).waitFor({timeout:30000});
    const save=q('encoder-view').getByRole('button',{name:/^Save (?:AV1 )?MP4$/});
    const [download]=await Promise.all([page.waitForEvent('download'),save.tap()]);
    const saved=join(tmp,'out.mp4');
    await download.saveAs(saved);
    const streams=JSON.parse(execFileSync('ffprobe',['-v','error','-threads','1','-count_frames','-show_streams','-of','json',saved])).streams;
    assert.deepEqual(streams.map(s=>s.codec_name),[expected,'aac']);
    assert.deepEqual([streams[0].width,streams[0].height,+streams[0].nb_read_frames,streams[1].channels],[640,360,24,2]);
    assert(readFileSync(file).equals(master));
    console.log('PASS real tap and saved B',expected,'640x360, 24 pictures + stereo AAC, A intact');
}
async function main(){
    const tmp=mkdtempSync(join(tmpdir(),'delivery-choice-'));
    let browser;
    try {
        browser=apple?await webkit.launch({executablePath:process.env.WEBKIT_PATH}):
            await chromium.launch({executablePath:process.env.CHROME_PATH,args:['--disable-background-networking','--disable-extensions',
                '--mute-audio','--host-resolver-rules=MAP * ~NOTFOUND']});
        console.log(browser.browserType().name(),browser.version());
        const page=await browser.newPage({viewport:{width:390,height:844},isMobile:true,hasTouch:true,serviceWorkers:'block'});
        page.setDefaultTimeout(10000);
        const errors=[];
        page.on('pageerror',e=>errors.push(e.message));
        await page.context().route('**/*',route=>{
            const url=new URL(route.request().url());
            if(url.protocol==='blob:')return route.continue();
            if(url.origin!=='https://fixture.invalid'||route.request().method()!=='GET' ||
                !/^\/videobench\/(?:engine\/)?[a-zA-Z0-9_-]+\.(?:html|css|js|webp|wasm)$/.test(url.pathname))
                return route.abort();
            return route.fulfill({path:join(__dirname,'../../lab',url.pathname)});
        });
        await page.goto('https://fixture.invalid/videobench/index.html');
        await check(page,tmp);
        assert.deepEqual(errors,[]);
    }finally{
        try{await browser?.close()}finally{rmSync(tmp,{recursive:true,force:true})}
    }
}
main().catch(e=>{console.error(e);process.exitCode=1;});
