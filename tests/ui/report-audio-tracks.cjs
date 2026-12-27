// SPDX-License-Identifier: LGPL-2.1-or-later
// Inspect a single generated clip on A. Change its track selection without loading B.
const assert=require('node:assert/strict');
const {execFileSync}=require('node:child_process');
const {readFileSync}=require('node:fs');
require('./local-player.cjs')(async(page,file)=>{
    const ff=(...args)=>execFileSync('ffmpeg',['-nostdin','-v','error','-n',...args],{timeout:30000});
    const multi=file('tracks.mp4'),mono=file('mono.mp4'),silent=file('silent.mp4');
    ff('-f','lavfi','-i','testsrc2=size=320x180:rate=24:duration=1',
        '-f','lavfi','-i','sine=sample_rate=48000:duration=1',
        '-map','0:v','-map','1:a','-map','1:a','-map','1:a','-map','1:a',
        '-c:v','libx264','-threads','1','-c:a','aac','-ac:a:2','2','-ar:a:3','44100',multi);
    ff('-i',multi,'-map','0:v','-map','0:a:0','-c','copy',mono);
    ff('-i',multi,'-map','0:v','-c','copy',silent);
    const q=id=>page.locator('#'+id);
    await q('tab-report').click();
    await q('options-open').click();
    await q('auto-preview').uncheck();
    await q('auto-audio').uncheck();
    await q('options-close').click();
    const source=q('report-input-a');
    async function load(clip){
        await q('a').setInputFiles(clip);
        await q('format-a').filter({hasText:/320×180.*H\.264/}).waitFor();
        return source.textContent();
    }
    await load(multi);
    await q('inspect').click();
    await source.waitFor({timeout:30000});
    assert(await q('report-input-b').isHidden());
    assert(await q('file-quality').isHidden());
    const many=await source.innerText();
    assert.match(many,/4 audio tracks · AAC-LC 48 kHz 1 ch \/ AAC-LC 48 kHz 2 ch \/ …$/);
    assert.doesNotMatch(many,/\.mp4|kb\/s|44\.1 kHz/);
    assert(await q('report-inputs').evaluate(el=>el.scrollWidth<=el.clientWidth+1));
    await q('format-a').click();
    assert.match(await q('format-fields').innerText(),/Audio #5\s*AAC-LC · 44\.1 kHz · 1 ch/);
    await q('format-close').click();
    assert.match(await load(mono),/1 audio track · AAC-LC 48 kHz 1 ch$/);
    // Same name and size, but no AudioSpecificConfig. The sample entry alone
    // cannot establish an AAC profile or confirm the placeholder channel count.
    const buffer=readFileSync(mono),esds=buffer.lastIndexOf('esds');
    assert(esds>buffer.lastIndexOf('mp4a'));
    buffer.write('free',esds);
    assert.match(await load({name:'mono.mp4',mimeType:'video/mp4',buffer}),/1 audio track · MP4A 48 kHz$/);
    assert.doesNotMatch(await load(silent),/audio|AAC|kHz|\d ch/i);
    await q('eject-a').click();
    assert.equal(await source.textContent(),'');
    console.log('PASS single-deck report audio formats, track count, video-only replacement and eject');
},'empty');
