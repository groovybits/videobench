// SPDX-License-Identifier: LGPL-2.1-or-later
// Generated media, simulated clipboard and a local text download. Never run the command.
'use strict';
const assert=require('node:assert/strict');
const {external,quick}=require('./encoder-panels.cjs');
const {execFileSync}=require('node:child_process');
const ff=(...args)=>execFileSync('ffmpeg',['-nostdin','-v','error','-n',...args],{timeout:20000});

function multiplex(path,reversed) {
    // Reverse both absolute stream order and video/audio ordinals, keeping the
    // program numbers, elementary PIDs, pictures and channel markers fixed.
    const programs=[
        {number:101,pid:256,lang:'eng',yuv:'63:cb=102:cr=240',hz:440},
        {number:202,pid:512,lang:'spa',yuv:'32:cb=240:cr=118',hz:660}
    ];
    if (reversed) programs.reverse();
    ff(...programs.flatMap(({yuv,hz})=>[
        '-f','lavfi','-i','nullsrc=size=320x180:rate=30:duration=4,format=yuv420p,geq=lum='+yuv,
        '-f','lavfi','-i',`aevalsrc=0.2*sin(2*PI*${hz}*t)|0.2*sin(2*PI*${2*hz}*t):s=48000:d=4:c=stereo`
    ]),'-map','0:v','-map','1:a','-map','2:v','-map','3:a',
    ...programs.flatMap(({number,pid,lang},i)=>[
        '-streamid',2*i+':'+pid,'-streamid',(2*i+1)+':'+(pid+1),'-metadata:s:a:'+i,'language='+lang,
        '-program',`program_num=${number}:st=${2*i}:st=${2*i+1}`
    ]),'-c:v','mpeg2video','-pix_fmt','yuv420p','-colorspace','bt709','-q:v','3','-bf','0','-g','15',
    '-threads:v','2','-c:a','ac3','-b:a','192k','-ar','48000','-ac','2','-f','mpegts',path);
    const {streams}=JSON.parse(execFileSync('ffprobe',['-v','error','-of','json','-show_entries',
        'stream=index,id,codec_type:stream_tags=language',path],{encoding:'utf8',timeout:10000}));
    assert.deepEqual(streams.map(s=>[s.index,s.codec_type,Number(s.id),s.tags?.language]),
        programs.flatMap(({pid,lang},i)=>[[2*i,'video',pid,undefined],[2*i+1,'audio',pid+1,lang]]));
}

require('./local-player.cjs')(async(page,file)=>{
    const q=id=>page.locator('#'+id);
    const command=q('delivery-command'), status=q('delivery-audio-status'), preset=q('delivery-preset');
    const actions=[q('delivery-copy-command'),q('delivery-save-command')];
    await q('options-open').click();
    for (const id of ['auto-vmaf','auto-preview','auto-audio','auto-ai','auto-mux']) {
        await q(id).uncheck();
        await q(id).dispatchEvent('change');
        assert(!await q(id).isChecked());
    }
    await q('options-close').click();

    let downloads=0;
    page.on('download',()=>downloads++);
    await page.evaluate(()=>{
        // Simulate a late permission failure without using the system clipboard.
        window.copied=[];
        Object.defineProperty(navigator,'clipboard',{value:{writeText(text) {
            window.copied.push(text);
            if (window.copied.length===1) return new Promise((resolve,reject)=>window.rejectCopy=reject);
            return Promise.resolve();
        }}});
    });
    const control=file('ordinary.mp4');
    ff('-f','lavfi','-i','testsrc2=s=320x180:r=24:d=2','-f','lavfi','-i','sine=f=440:r=48000:d=2',
        '-c:v','libx264','-threads:v','1','-g','24','-c:a','aac','-metadata:s:a:0','language=eng',control);
    async function movie() {
        await q('a').setInputFiles(control);
        await page.waitForFunction(()=>document.querySelector('#name-a').textContent.includes('ordinary.mp4'));
        await openPreset();
        await q('delivery-use-language').waitFor();
    }
    async function openPreset() {
        await q('encoder-open').click();
        await external(page);
        await preset.selectOption('15');
        assert.equal(await preset.inputValue(),'15');
    }
    async function expectGuard() {
        const editing=await preset.isVisible();
        await status.filter({hasText:/program 101\b/i}).waitFor({state:editing?'visible':'attached'});
        const warning=await status.textContent();
        assert.match(warning,/PID 256\b/i);
        assert.match(warning,/even with one program/i);
        assert.match(warning,/wrong picture or sound/);
        assert.match(warning,/MP4 or MOV/);
        assert(await command.isHidden() && await command.isDisabled());
        assert.equal(await command.inputValue(),'','A stream ordinal must not stand in for a selected PID');
        for (const button of actions) {
            // Terminal actions belong to the Advanced section.
            if (await preset.isVisible()) assert(await button.isVisible());
            else assert(await button.evaluate(el=>!!el.closest('#delivery-options:not([open])')));
            assert(await button.isDisabled());
            assert((await button.getAttribute('aria-describedby')).split(' ').includes('delivery-audio-status'));
            await button.dispatchEvent('click');
        }
        assert.equal(await page.evaluate(()=>window.copied.length),1);
        assert.equal(downloads,0);
    }
    await movie();
    await actions[0].click();
    await q('encoder-close').click();
    for (const reversed of [false,true]) {
        const path=file(reversed?'202-first.ts':'101-first.ts');
        multiplex(path,reversed);
        await q('ts-scan-a').setInputFiles(path);
        await page.waitForFunction(()=>{
            const menu=document.querySelector('#ts-video-a');
            return menu.options.length===3 && menu.value==='';
        });
        assert.equal(await command.inputValue(),'');
        for (const button of actions) assert(await button.isDisabled());
        await q('ts-video-a').selectOption('101:256');
        await page.waitForFunction(()=>document.querySelector('#name-a').title==='Program 101 · Video PID 256' &&
            !document.querySelector('#play-a').disabled);
        await openPreset();
        if (!reversed) {
            await page.evaluate(()=>window.rejectCopy(new Error('Delayed clipboard failure')));
            assert(!(await command.evaluate(el=>el.closest('details').open)));
        }
        await expectGuard();
        await quick(page);
        assert(await preset.isHidden());
        await expectGuard();
        await q('encoder-close').click();
    }
    console.log('PASS selected program 101 has no terminal command in either order, including collapsed controls');

    const single=file('single.ts');
    ff('-i',file('101-first.ts'),'-map','0:p:101','-c','copy','-mpegts_service_id','101',single);
    await q('ts-scan-a').setInputFiles(single);
    await page.waitForFunction(()=>document.querySelector('#name-a').title==='Program 101 · Video PID 256' &&
        document.querySelector('#name-a').textContent.includes('single.ts'));
    await openPreset();
    await expectGuard();
    await q('encoder-close').click();
    console.log('PASS single program, no additional clipboard writes or downloads');

    await movie();
    const text=await command.inputValue();
    assert(text.startsWith('ffmpeg '));
    assert(await status.isHidden());
    await actions[0].click();
    assert.equal(await page.evaluate(()=>window.copied[1]),text);
    const [download]=await Promise.all([page.waitForEvent('download'),actions[1].click()]);
    assert.equal(require('node:fs').readFileSync(await download.path(),'utf8').trim(),text);
    assert.equal(downloads,1);
    console.log('PASS normal local MP4 restores both Copy and Save');
},'empty');
