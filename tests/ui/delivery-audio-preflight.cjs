// SPDX-License-Identifier: LGPL-2.1-or-later
// Local command preparation only. No recording, comparison or terminal export.
'use strict';
const {external}=require('./encoder-panels.cjs');
const assert=require('node:assert/strict');
const {execFileSync}=require('node:child_process');
const ff=(...args)=>execFileSync('ffmpeg',['-nostdin','-v','error','-n',...args],{timeout:20000});
require('./local-player.cjs')(async(page,file)=>{
    console.log('Browser',page.context().browser().version());
    const q=id=>page.locator('#'+id);
    const source=file('one.mp4'), silent=file('silent.mp4'), fragmented=file('fragmented.mp4');
    const untagged=file('untagged.mp4');
    ff('-f','lavfi','-i','testsrc2=s=320x180:r=24:d=2','-f','lavfi','-i','sine=f=440:r=48000:d=2',
        '-c:v','libx264','-threads:v','1','-g','24','-c:a','aac','-metadata:s:a:0','language=eng',source);
    ff('-i',source,'-an','-c','copy',silent);
    ff('-i',source,'-c','copy','-movflags','frag_keyframe+empty_moov',fragmented);
    ff('-i',source,'-c','copy','-metadata:s:a:0','language=und',untagged);
    await q('options-open').click();
    for(const id of ['auto-vmaf','auto-preview','auto-audio','auto-ai','auto-mux']) {
        await q(id).uncheck();
        await q(id).dispatchEvent('change');
        assert(!await q(id).isChecked());
    }
    await q('options-close').click();
    const status=q('delivery-audio-status'), label=q('delivery-use-language');
    const command=q('delivery-command'), track=q('out-audioIndex');
    async function open(path) {
        await q('a').setInputFiles(path);
        await page.locator('#encoder-open:visible').first().click();
        await external(page,'sound');
    }
    async function notice(text) {
        await status.filter({hasText:text}).waitFor();
        assert(await label.isHidden());
        for (const id of ['delivery-copy-command','delivery-save-command']) {
            assert(await q(id).isVisible() && await q(id).isEnabled());
            const ids=(await q(id).getAttribute('aria-describedby')).split(' ');
            assert(ids.includes('delivery-audio-status') && ids.includes('delivery-service-scope'));
        }
        assert(!(await command.inputValue()).includes('language='));
    }
    await open(source);
    // Hold the real movie index read so a fast local disk cannot hide the
    // pending state. Release it after the operator changes the audio ordinal.
    await page.evaluate(()=>{
        const original=Blob.prototype.arrayBuffer;
        const gate=new Promise(resolve=>window.releaseRead=resolve);
        Blob.prototype.arrayBuffer=async function() {
            if (this.size===16 && !document.querySelector('#delivery-audio-status').hidden) {
                Blob.prototype.arrayBuffer=original;
                await gate;
            }
            return original.call(this);
        };
    });
    await q('delivery-preset').selectOption('15');
    await notice('Checking audio tracks on A');
    await track.fill('1');
    await page.evaluate(()=>window.releaseRead());
    await notice('A has no audio track 1');
    assert((await command.inputValue()).includes('0:a:1'));
    await q('delivery-external').locator(':scope > summary').click();
    await status.filter({hasText:'This command will fail with A'}).waitFor();
    assert(await q('delivery-copy-command').isHidden() && await q('delivery-save-command').isHidden());
    await external(page,'sound');
    await notice('This command will fail with A');
    await track.fill('0');
    await label.waitFor();
    assert(await status.isHidden());
    await label.check();
    assert((await command.inputValue()).includes('language=eng'));
    await q('encoder-close').click();
    console.log('PASS pending, changed index, missing track on a single-track movie, collapsed settings and correction');

    await open(silent);
    await q('delivery-preset').selectOption('1');
    await notice('A has no audio tracks');
    assert.match(await status.innerText(),/video only/);
    await track.fill('2');
    await notice('A has no audio track 2');
    await q('out-audio').selectOption('none');
    assert(await status.isHidden());
    await q('encoder-close').click();

    await open(untagged);
    await q('delivery-preset').selectOption('15');
    await notice('Its language is unknown');
    await q('encoder-close').click();

    await open(fragmented);
    await q('delivery-preset').selectOption('1');
    await notice('Could not check audio on A');
    await track.fill('1');
    await notice('Verify track 1');
    assert.doesNotMatch(await status.innerText(),/no audio|video only/i);
    await page.locator('.delivery-expert summary').click();
    const edited=(await command.inputValue()).replace('input.mov','other.mov');
    await command.fill(edited);
    assert(await status.isHidden());
    assert.equal(await command.inputValue(),edited);
    assert(await q('delivery-copy-command').isEnabled() && await q('delivery-save-command').isEnabled());
    await q('encoder-close').click();
    console.log('PASS zero audio, explicit silence, unknown language, unavailable inspection and separate terminal input');
},'empty');
