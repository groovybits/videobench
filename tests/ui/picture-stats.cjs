const assert=require('node:assert/strict');
const {execFileSync}=require('node:child_process');
const {readFileSync}=require('node:fs');
require('./local-player.cjs')(async p=>{
    const q=id=>p.locator('#'+id);
    p.on('pageerror',e=>console.error(e.message));
    const stats=()=>q('frame-stats').innerText();
    const save=async id=>{
        const [download]=await Promise.all([p.waitForEvent('download'),q(id).click()]);
        return await download.path();
    };
    await require('./test-card.cjs')(p);
    await q('download').waitFor();
    const before=readFileSync(await save('download'));
    await q('rewind').click();
    assert(await q('frame-stats').isHidden());
    const pixels=()=>q('image').evaluate(canvas=>canvas.toDataURL());
    const original=await pixels();
    await q('show-stats').click();
    assert.equal(await pixels(),original);
    assert.match(await stats(),/Pair 1 · Δ .*RGB.*dB/);
    await q('next').click();
    assert.match(await stats(),/A p2 .*00:00.125.*B p2 .*00:00.125/);
    for(const width of [320,390,1280]){
        await p.setViewportSize({width,height:850});
        assert(await q('frame-stats').evaluate(n=>{
            const r=n.getBoundingClientRect(),b=n.parentElement.getBoundingClientRect();
            return r.left>=b.left && r.right<=b.right && r.bottom<=b.bottom && r.top>=b.top && n.scrollWidth<=n.clientWidth+1;
        }),'stats bounds '+width);
        if(process.env.STAT_SHOT) await q('screen').screenshot({path:process.env.STAT_SHOT+width+'.png'});
    }
    await q('enlarge').click();
    await q('monitor-clean').click();
    assert(await q('frame-stats').isVisible());
    await p.locator('.review').click();
    await q('show-gaps').check();
    await q('gap-next').click();
    await p.locator('.monitor-close').click();
    assert.match(await stats(),/A p10 .*B —\nUnpaired · Unscored/);
    assert.doesNotMatch(await stats(),/VMAF|SSIM|RGB|dB/);
    const gap=await stats(),split=await q('split').inputValue();
    const size=()=>q('copy-screen').evaluate(c=>[c.width,c.height]);
    // Observe only the exported labels, leaving the actual raster and encoder in place.
    await q('copy-screen').evaluate(canvas=>{
        const ctx=canvas.getContext('2d',{alpha:false}), draw=ctx.fillText.bind(ctx);
        canvas.labels=[];
        ctx.fillText=(text,...args)=>{canvas.labels.push(text);draw(text,...args);};
    });
    const labels=()=>q('copy-screen').evaluate(c=>c.labels.splice(0).join('\n'));
    const openCopy=async view=>{
        await q('copy-open').click();
        assert.equal(await q('copy-shape').inputValue(),'auto');
        assert.equal(await q('copy-fit').inputValue(),'fit');
        assert.equal(await q('copy-view').inputValue(),view);
        assert.equal(await q('copy-length').inputValue(),'120');
        assert.equal(await q('copy-split').inputValue(),split);
        assert(await q('copy-scores').isChecked());
        assert(!await q('copy-cursor').isChecked());
        assert(await q('copy-save').isHidden());
        assert.deepEqual(await size(),[1280,720]);
        assert.match(await q('copy-info').innerText(),/24 pictures · 3\.000 s/);
        assert.match(await q('copy-info').innerText(),/00:00\.000/);
    };
    const buildCopy=async (width,height,frames,seconds)=>{
        await q('copy-build').click();
        await p.waitForFunction(()=>!document.getElementById('copy-save').hidden || document.getElementById('copy-status').textContent.includes('stopped'),null,{timeout:40000});
        assert(await q('copy-save').isVisible(),await q('copy-status').innerText());
        const file=await save('copy-save');
        const {streams}=JSON.parse(execFileSync('ffprobe',['-v','error','-of','json','-show_streams',file]));
        assert.equal(streams.length,1);
        const [video]=streams;
        assert.equal(video.codec_name,'h264');
        assert.deepEqual([video.width,video.height],[width,height]);
        assert.equal(Number(video.nb_frames),frames);
        assert.equal(Number(video.start_time),0);
        assert.equal(Number(video.duration),seconds);
        return file;
    };
    await q('tab-report').click();
    await openCopy('wipe');
    assert.match(await labels(),/RGB/);
    for (const width of [320,390,1280]) {
        await p.setViewportSize({width,height:850});
        const dialog=q('copy-review');
        assert(await dialog.evaluate(n=>n.scrollWidth<=n.clientWidth+1),'Review copy width '+width);
        if (process.env.STAT_SHOT) await dialog.screenshot({path:process.env.STAT_SHOT+'copy'+width+'.png'});
    }
    await q('copy-cursor').check();
    assert.match(await q('copy-info').innerText(),/15 pictures/);
    await q('copy-view').selectOption('b');
    assert(await q('copy-balance').isHidden());
    assert.match(await labels(),/No B picture/);
    // The first event is A-only. A B-only file should start on a slate and
    // resume on real B pictures without substituting any image from A.
    await q('copy-length').selectOption('1');
    const slate=await buildCopy(1280,720,8,1);
    const band=execFileSync('ffmpeg',['-nostdin','-v','error','-i',slate,'-vf',
        'crop=400:100:440:50,scale=16:4:flags=area,format=gray','-frames:v','2','-f','rawvideo','pipe:1']);
    assert.equal(band.length,128);
    assert(Math.max(...band.subarray(0,64))<30 && Math.max(...band.subarray(64))>100);
    await q('copy-length').selectOption('120');
    await q('copy-view').selectOption('wipe');
    await q('copy-cursor').uncheck();
    const file=await buildCopy(1280,720,24,3);
    if(process.env.STAT_SHOT)execFileSync('ffmpeg',['-loglevel','error','-y','-ss','1.125','-i',file,'-frames:v','1',process.env.STAT_SHOT+'gap.png']);

    await labels();
    await q('copy-scores').uncheck();
    assert.doesNotMatch(await labels(),/RGB|VMAF|SSIM|PSNR|CAMBI|linked file score/);
    assert(await q('copy-save').isHidden());
    assert.equal(await q('copy-save').getAttribute('href'),null);
    assert(await q('copy-build').isVisible());
    await q('copy-shape').selectOption('square');
    assert.deepEqual(await size(),[960,960]);
    await q('copy-length').selectOption('1');
    await buildCopy(960,960,8,1);
    await q('copy-shape').selectOption('wide');
    assert.deepEqual(await size(),[1280,720]);
    await q('copy-shape').selectOption('tall');
    assert.deepEqual(await size(),[720,1280]);
    await q('copy-view').selectOption('delta');
    await q('copy-view').selectOption('wipe');
    await q('copy-fit').selectOption('crop');
    await q('copy-split').fill('35');
    assert.match(await labels(),/A 35% \/ B 65%/);
    assert.deepEqual(await q('copy-screen').evaluate(c=>Array.from(
        c.getContext('2d').getImageData(252,100,1,1).data)),[244,250,251,255]);
    await q('copy-cursor').check();
    await q('copy-length').selectOption('1');
    assert.equal(await q('copy-view').inputValue(),'wipe');
    assert(!await q('copy-scores').isChecked());
    assert.equal(await q('copy-split').inputValue(),'35');
    assert.match(await q('copy-info').innerText(),/\b8 pictures · 1\.000 s/);
    assert.match(await q('copy-info').innerText(),/00:01\.125/);
    await buildCopy(720,1280,8,1);
    const exported=await labels();
    assert.match(exported,/Unpaired · Unscored/);
    assert.match(exported,/A 35% \/ B 65%/);
    assert.doesNotMatch(exported,/RGB|VMAF|SSIM|PSNR|CAMBI|linked file score/);
    await q('copy-close').click();
    assert.equal(await stats(),gap);
    assert.equal(await q('split').inputValue(),split);
    await q('mode-a').click();
    await openCopy('a');
    await q('copy-close').click();
    assert.equal(await stats(),gap);
    await q('next').click();
    assert.match(await stats(),/Pair 10 · Δ −?-?125.0 ms/);
    assert.deepEqual(readFileSync(await save('download')),before);
    await q('eject-b').click();
    assert.match(await stats(),/Solo · Unscored/);
    assert(await q('copy-open').isHidden());
    await q('eject-a').click();
    assert(await q('frame-stats').isHidden());
    console.log('PASS steps, clocks, gaps, expanded controls, unchanged measurements and 24-frame wide and 8-frame square and tall review MP4s');
},'empty');
