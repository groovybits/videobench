// SPDX-License-Identifier: LGPL-2.1-or-later
// With the pinned transport module, run node tests/ui/transport-size.cjs /path/to/transport.wasm.
// Preflight only. Generated MOV and MP4 contain the same low-complexity signal.
'use strict';
const assert=require('node:assert/strict');
const {advanced}=require('./encoder-panels.cjs');
const {execFileSync}=require('node:child_process');
const {resolve}=require('node:path');
assert(process.argv[2],'Supply the pinned transport.wasm');
require('./local-player.cjs')(async(page,fixture)=>{
    const q=id=>page.locator('#'+id), notice=q('delivery-b-help');
    await q('options-open').click();
    for (const id of ['auto-preview','auto-vmaf','auto-audio','auto-mux','auto-ai']) await q(id).uncheck();
    await q('options-close').click();
    await page.setViewportSize({width:375,height:780});
    const preset='MPEG-TS · H.264 · 1080p · AAC';
    for (const [name,seconds,rate,used] of [
        ['normal.mov',72,30,72],['prefix.mp4',124,30,120],['frames.mp4',65,60,60]
    ]) {
        const file=fixture(name);
        execFileSync('ffmpeg',['-v','error','-nostdin','-n',
            '-f','lavfi','-i','color=size=320x192:rate='+rate+':duration='+seconds,
            '-f','lavfi','-i','anullsrc=r=48000:cl=stereo:d='+seconds,
            '-c:v','libx264','-threads:v','2','-pix_fmt','yuv420p','-bf','0','-preset','veryfast',
            '-color_range','tv','-colorspace','bt709','-color_primaries','bt709','-color_trc','bt709',
            '-c:a','aac','-ac','2',file]);
        await q('a').setInputFiles(file);
        await q('encoder-open').click();
        await advanced(page);
        await q('delivery-preset').selectOption({label:preset});
        const ready=()=>q('encoder-preflight[data-state=ready]').waitFor({timeout:12000});
        await ready();
        const warning=await notice.innerText(), estimated=(8256*125*used/1048576).toFixed(1);
        assert(warning.includes('Estimated MP4 size for '+used+' s is '+estimated+' MiB'),warning);
        assert.match(warning,/AAC allowance.*may exceed 64 MiB/);
        assert.match(warning,/MP4 stage up to 64 MiB, TS up to 96 MiB/);
        assert.equal(await notice.getAttribute('data-state'),'warning');
        assert.equal(await q('out-bitrate').inputValue(),'8000');
        assert(await q('delivery-to-b').isEnabled());
        assert(await q('encoder-view').evaluate(d=>d.scrollWidth<=d.clientWidth+1));
        const suggested=Number(warning.match(/Try Video kb\/s at (\d+)/)[1]);
        assert(suggested>=100 && suggested<8000);
        await q('out-bitrate').fill(String(suggested));
        await ready();
        assert.doesNotMatch(await notice.innerText(),/Estimated MP4 size/);
        assert(await q('delivery-to-b').isEnabled());
        assert.equal(await q('out-bitrate').inputValue(),String(suggested));
        console.log('PASS',name,'·',used,'s · estimated',estimated,'MiB · operator changed 8000 to',suggested,'kb/s');
        if (name==='normal.mov') {
            // A warning near the cap remains advisory. AAC is copied at its
            // original rate, independent of any terminal encoder selection.
            await q('out-bitrate').fill('6600');
            await ready();
            assert.match(await notice.innerText(),/AAC allowance/);
            assert(await q('delivery-to-b').isEnabled());
            await q('delivery-sound').locator('summary').first().evaluate(s=>{
                if (!s.parentElement.open) s.click();
            });
            await q('out-audio').selectOption('none');
            await ready();
            assert.doesNotMatch(await notice.innerText(),/Estimated MP4 size|AAC allowance/);
            assert.equal(await q('out-bitrate').inputValue(),'6600');
            assert(await q('delivery-to-b').isEnabled());
        }
        await q('encoder-close').click();
    }
},'empty',null,resolve(process.argv[2]));
