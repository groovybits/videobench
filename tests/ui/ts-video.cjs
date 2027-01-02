// Select pictures independently on two decks that share the same multiplex.
const assert=require('node:assert/strict');
const {execFileSync}=require('node:child_process');
require('./local-player.cjs')(async(page,fixture)=>{
    const q=id=>page.locator('#'+id);
    const ffmpeg=(...args)=>execFileSync('ffmpeg',['-nostdin','-v','error','-n',...args]);
    const mux=fixture('both.ts'), single=fixture('single.ts');
    // A has 48 pictures. The B fixture omits picture 16.
    ffmpeg('-i',fixture('sound-a.mp4'),'-i',fixture('sound-b.mp4'),
        '-map','0:v','-map','0:a','-map','1:v','-map','1:a','-c','copy',
        '-bsf:v','h264_metadata=colour_primaries=1:transfer_characteristics=1:matrix_coefficients=1:video_full_range_flag=0',
        '-streamid','0:256','-streamid','1:257','-streamid','2:512','-streamid','3:513',
        '-program','program_num=101:st=0:st=1','-program','program_num=202:st=2:st=3',mux);
    ffmpeg('-i',mux,'-map','0:p:101','-c','copy','-mpegts_service_id','101',single);
    const a=q('ts-video-a'), b=q('ts-video-b');
    const reportCompare=q('report-action').filter({hasText:/^Compare clips$/});
    const loaded=(side,program,pid)=>page.waitForFunction(({side,title})=>
        document.getElementById('ready-'+side).dataset.state==='loaded' &&
        document.getElementById('name-'+side).title===title,
        {side,title:'Program '+program+' · Video PID '+pid});

    // Manual analysis lets us inspect the invalidated report before recomputing it.
    await q('options-open').click();
    await q('auto-preview').uncheck();
    // Keep the default-off switch off when the TS pair would enable it.
    assert(!(await q('auto-vmaf').isChecked()));
    await q('auto-vmaf').dispatchEvent('change');
    await q('auto-ai').uncheck();
    await q('options-close').click();
    await q('a').setInputFiles(mux);
    await a.selectOption('202:512');
    await q('compare-programs').click();
    await loaded('b',101,256);
    assert.equal(await b.inputValue(),'101:256');
    assert.equal(await a.inputValue(),'202:512','Selected reference should remain on deck A');
    await q('clear').click();
    for(const side of ['a','b']){
        await q(side).setInputFiles(mux);
        const video=q('ts-video-'+side);
        await video.waitFor();
        assert.equal(await video.inputValue(),'');
        assert.deepEqual(await video.evaluate(s=>[...s.options].map(o=>o.value).sort()),['','101:256','202:512']);
    }
    await q('choose-track').click();
    assert(await a.evaluate(el=>el===document.activeElement));
    await a.selectOption('101:256');
    await loaded('a',101,256);
    assert(await reportCompare.isHidden(),'Comparison offered before B has a selected video');
    await q('choose-track').click();
    assert(await b.evaluate(el=>el===document.activeElement));
    await b.selectOption('202:512');
    await loaded('b',202,512);
    const compare=async()=>{
        if (await q('compare').isVisible()) await q('compare').click();
        else {
            await q('tab-report').click();
            await reportCompare.click();
        }
        await page.waitForFunction(()=>!document.querySelector('#show-tapes').disabled &&
            document.querySelector('#count').textContent.trim() !== '',null,{timeout:30000}).catch(async error=>{
            throw Error('Comparison did not produce a report: '+await q('status').innerText(),{cause:error});
        });
        await q('tab-report').click();
        if (await q('show-gaps').isVisible() && await q('show-gaps').isChecked()) await q('show-gaps').uncheck();
        assert.equal(await q('count').textContent(),'47',await q('status').innerText());
    };
    await compare();
    assert.equal(await q('unpaired-a').textContent(),'1 of 48 unpaired');
    assert.equal(await q('unpaired-b').textContent(),'0 of 47 unpaired');
    const picture=()=>q('image').evaluate(canvas=>canvas.toDataURL());
    const first=await picture();
    await q('next').click();
    assert.notEqual(await picture(),first);

    await q('tab-ts').click();
    await q('ts-quality').click();
    await page.locator('#vmaf-feedback:is([data-state=success],[data-state=error])').waitFor({timeout:60000});
    assert.equal(await q('vmaf-feedback').getAttribute('data-state'),'success',await q('vmaf-state').innerText());
    assert.match(await page.locator('#vmaf-readings .vm-coverage').innerText(),
        /A · 47\/48 scored · 1 unpaired[\s\S]*B · 47\/47 scored · 0 unpaired/);
    await q('vmaf-close').click();

    // Switching only A must invalidate both the pair report and its saved scores.
    if (await q('deck-setup[aria-expanded=false]').isVisible()) await q('deck-setup').click();
    await q('tab-ts').click();
    await a.selectOption('202:512');
    await loaded('a',202,512);
    assert.equal(await b.inputValue(),'202:512');
    assert.equal(await q('count').textContent(),'');
    assert(await q('download').isDisabled());
    assert(await q('timeline').isDisabled());
    assert.equal(await q('vmaf-readings').textContent(),'');
    assert(await q('vmaf-json').evaluate(button=>button.hidden));
    await compare();
    assert.equal(await q('unpaired-a').textContent(),'0 of 47 unpaired');
    assert.equal(await q('quality').textContent(),'∞ dB');
    await q('a').setInputFiles(single);
    await loaded('a',101,256);
    assert.equal(await a.inputValue(),'101:256');
    assert.equal(await b.inputValue(),'202:512');
    await page.waitForFunction(()=>!document.querySelector('#compare').disabled);
    console.log('PASS TS program selection, paired pictures, VMAF, stale result reset and single-program auto-selection.');
});
