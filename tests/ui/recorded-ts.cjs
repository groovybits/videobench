// Local TS decks can score finished files even when playback is unavailable.
const assert=require('node:assert/strict');
const {execFileSync}=require('node:child_process');
require('./local-player.cjs')(async(page,fixture)=>{
    const q=id=>page.locator('#'+id);
    const load=side=>q(side).setInputFiles(fixture(side+'.ts'));
    const settings=async(mux,audio,ai,vmaf=false)=>{
        const checked=id=>q(id).isChecked();
        assert.deepEqual(await Promise.all(['auto-mux','auto-audio','auto-ai','auto-vmaf','ts-queue'].map(checked)),
            [mux,audio,ai,vmaf,vmaf]);
    };
    for(const side of ['a','b'])execFileSync('ffmpeg',['-nostdin','-v','error','-n','-i',fixture('sound-'+side+'.mp4'),
        '-c','copy','-bsf:v','h264_metadata=colour_primaries=1:transfer_characteristics=1:matrix_coefficients=1:video_full_range_flag=0',
        fixture(side+'.ts')]);
    await settings(true,true,true);
    await load('b');
    await q('ts-readings').waitFor();
    await settings(true,true,true);
    await q('eject-b').click();
    await settings(true,true,true);

    await load('a');
    await q('ts-readings').waitFor();
    await settings(true,true,true);
    for(const width of [320,390,1440]) {
        await page.setViewportSize({width,height:906});
        assert(await q('ts-quality').isVisible());
        assert(await q('ts-queue').isVisible());
        assert(await q('ts-offline').evaluate(el=>el.scrollWidth<=el.clientWidth+1));
    }
    await q('ts-queue').check();
    await settings(true,true,true,true);
    await load('b');
    await q('vmaf-strip').waitFor({timeout:55000});
    assert(await q('vmaf-view').isHidden());
    await page.waitForFunction(()=>['success','error'].includes(document.querySelector('#vmaf-feedback').dataset.state),
        null,{timeout:30000});
    assert.equal(await q('vmaf-feedback').getAttribute('data-state'),'success',await q('vmaf-state').innerText());
    assert(await q('vmaf-view').isHidden());
    assert.equal(await q('vmaf-strip').getAttribute('data-state'),'success');
    assert.match(await q('vmaf-value').innerText(),/^\d+\.\d{2}$/);
    await q('vmaf-details').click();
    await q('vmaf-overview').waitFor();
    await q('vmaf-inspect').click();
    await q('vmaf-view').waitFor();
    const coverage=page.locator('#vmaf-readings .vm-coverage');
    assert.match(await coverage.innerText(),/A · 47\/48 scored · 1 unpaired[\s\S]*B · 47\/47 scored · 0 unpaired/);
    await q('vmaf-close').click();
    await q('options-open').click();
    await q('auto-vmaf').uncheck();
    await q('options-close').click();
    await settings(true,true,true);
    await q('tab-ts').click();
    await q('ts-quality').click();
    await q('vmaf-view').waitFor();
    await coverage.waitFor();
    await q('vmaf-close').click();
    await q('deck-more').locator('summary').click(); await q('clear').click();
    await settings(true,true,true);

    // Respect a pre-load opt-out, then preserve explicit choices across deck changes.
    await q('options-open').click();
    await q('auto-mux').uncheck();
    await q('options-close').click();
    await load('a');
    await settings(false,true,true);
    await q('options-open').click();
    await q('auto-audio').uncheck();
    await q('auto-ai').uncheck();
    await q('options-close').click();
    await load('b');
    await settings(false,false,false);
    await q('tab-ts').click();
    assert(await q('ts-readings').isHidden());
    await q('ts-scan-a').setInputFiles(fixture('a.ts'));
    await q('ts-readings').waitFor();
    await settings(false,false,false);
    // Check the native picker's two output names without invoking a real picker.
    await page.addInitScript(()=>{
        window.webkit={messageHandlers:{videoBenchCapture:{postMessage:async()=>false}}};
    });
    await page.reload();
    await q('a').setInputFiles({name:'One (TS copy 1 · P1).mp4',mimeType:'video/mp4',
        buffer:require('node:fs').readFileSync(fixture('sound-a.mp4'))});
    await settings(true,true,true);
    assert(await q('ts-queue').isEnabled());
    assert.match(await q('ts-queue-name').textContent(),/VMAF after analysis/);
    await q('b').setInputFiles({name:'Two · 2 · P3 (TS preview).mp4',mimeType:'video/mp4',
        buffer:require('node:fs').readFileSync(fixture('sound-b.mp4'))});
    await settings(true,true,true);
    assert(await q('ts-queue').isDisabled());
    console.log('PASS local TS defaults, VMAF queue and controls, real gap, eject, clear, overrides and manual scan.');
});
