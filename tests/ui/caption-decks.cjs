// SPDX-License-Identifier: LGPL-2.1-or-later
// The actual signal picker, packaged TS files and caption readers on both tapes.
const assert=require('node:assert/strict');
const {readFileSync}=require('node:fs');
require('./local-player.cjs')(async (p,file)=>{
    const q=id=>p.locator('#'+id);
    const pick=async (kind,button)=>{
        await q('show-signals').click();
        await p.locator('#signal-grid button[value='+kind+']').click();
        await q(button).click();
    };
    const both=async count=>{
        await p.waitForFunction(n=>['a','b'].every((s,i)=>
            document.getElementById('text-service-'+s).options.length===n[i]),count);
        assert.equal(await q('ts-tab-captions').getAttribute('aria-selected'),'true');
        assert(await q('tape-text').evaluate(t=>t.open));
    };
    const cues=async()=>{
        for (const s of 'ab') assert.match(await q('text-cue-'+s).innerText(),/FIRST FLASH/);
    };
    await q('options-open').click();
    await q('auto-preview').uncheck();
    // Explicitly opt out even when the initial default for ordinary files is off.
    await q('auto-vmaf').check();
    await q('auto-vmaf').uncheck();
    await q('options-close').click();
    await pick('captions','demo-run');
    await q('ts-cc-status').waitFor();
    const rows=p.locator('.ts-current-cc span');
    for (const service of ['1','d1']) {
        await q('ts-cc-service').selectOption(service);
        assert.deepEqual(await rows.allTextContents(),['FIRST FLASH','FIRST FLASH']);
    }
    if (await q('ts-cc-overlay').isEnabled()) {
        for (const s of 'ab') await q('ts-cc-'+s).locator('canvas').waitFor({timeout:16000});
    }
    if (process.env.SNAP) await q('ts-view').screenshot({path:process.env.SNAP});
    await q('ts-close').click();
    await both([2,2]);
    await cues();
    assert.equal(await q('text-show').locator('option[value=both]').count(),1);
    await pick('captions','demo-clean-pages');
    await both([4,4]);
    await cues();
    assert.equal(await q('text-delivery-status').textContent(),'Service check · 4 consistent');
    await pick('captions','demo-caption-mpts');
    await both([4,2]);
    await cues();
    for(const [s,id] of [['a','101:256'],['b','202:512']]) {
        assert.equal(await q('ts-video-'+s).inputValue(),id);
        assert.equal(await q('text-service-'+s).inputValue(),'CC1');
    }
    assert.equal(await q('text-delivery-status').textContent(),'Service check · 2 to check');
    assert.equal(await q('text-delivery-rows').locator('tr[data-state=missing]').count(),2);
    assert(await q('text-delivery').evaluate(t=>t.open));
    if(process.env.SNAP) await q('tape-text').screenshot({path:process.env.SNAP.replace('.png','-mpts.png')});
    const [download]=await Promise.all([p.waitForEvent('download'),pick('captions','save-caption-mpts')]);
    await download.saveAs(file('captions.ts'));
    assert.equal(readFileSync(file('captions.ts')).length,6904*188);
    await q('close-tapes').click();
    await pick('spts','demo-ts-b');
    await p.waitForFunction(()=>document.getElementById('name-b').title.endsWith('Video PID 256'));
    assert.equal(await q('ts-video-a').inputValue(),'101:256');
    assert.equal(await q('ts-video-b').inputValue(),'101:256');
    assert(!(await q('auto-vmaf').isChecked()));
    console.log('PASS A+B flash captions, CC1 and 708, clean control, missing MPTS pages, TS download and B-only load.');
},'empty');
