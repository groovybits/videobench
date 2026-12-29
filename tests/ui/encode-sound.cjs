// SPDX-License-Identifier: LGPL-2.1-or-later
// Keep monitor selection and file audio independent when replacing a local encode.
const assert=require('node:assert/strict');
const {execFileSync}=require('node:child_process');
const ff=(...args)=>execFileSync('ffmpeg',['-nostdin','-v','error','-n',...args]);
const pcm=path=>ff('-i',path,'-map','0:a:0','-f','s16le','pipe:1');

require('./local-player.cjs')(async(page,fixture)=>{
    const q=id=>page.locator('#'+id);
    const source=fixture('tone.mp4');
    ff('-f','lavfi','-i','testsrc2=size=640x360:rate=30:duration=3',
        '-f','lavfi','-i','sine=sample_rate=48000:frequency=700:duration=3',
        '-vf','setparams=range=tv:color_primaries=bt709:color_trc=bt709:colorspace=bt709',
        '-c:v','libx264','-threads:v','2','-c:a','aac','-metadata:s:a:0','language=spa',source);
    const original=pcm(source);
    assert(original.length>=48000*3*2 && original.some(byte=>byte!==0));
    await q('options-open').click();
    for (const id of ['auto-preview','auto-audio','auto-vmaf']) await q(id).uncheck();
    await q('options-close').click();
    await q('a').setInputFiles(source);

    async function speaker(side) {
        for(const deck of ['a','b'])assert.equal(await q('sound-'+deck).getAttribute('aria-pressed'),
            String(deck===side),await q('speaker-note').textContent());
    }
    async function play(side,muted) {
        await q('play-'+side).click();
        await page.waitForFunction(()=>document.querySelector('#originals video')?.currentTime>0.05);
        const video=page.locator('#originals video');
        assert.equal(await video.count(),1);
        assert.equal(await video.evaluate(v=>v.muted),muted);
        assert(await video.evaluate(v=>!v.paused && v.volume>0));
        await speaker(muted?'off':side);
    }
    async function encode(mode,expected) {
        await q('encoder-open').click();
        if (mode==='two') {
            await q('encoder-help').locator('summary').click();
            await q('second-bitrate').fill('1500');
        } else if (mode==='advanced') {
            await q('delivery-mode').click();
        } else if (mode==='reverse') {
            await q('encoder-defaults').click(); // Clear the second bitrate to unlock routing.
            await q('encoder-from').selectOption('b');
            await q('encoder-to').selectOption('a');
        }
        await q('encoder-preflight[data-state=ready]').waitFor();
        await q(mode==='advanced'?'delivery-to-b':'encoder-run').click();
        for (const name of mode==='two'?[/^Save B1 /,/^Save B2 /]:['Save MP4']) {
            const save=q('encoder-view').getByRole('button',{name,exact:true});
            await save.waitFor({timeout:30000});
            const [copy]=await Promise.all([page.waitForEvent('download'),save.click()]);
            assert(pcm(await copy.path()).equals(original),mode+' changed the decoded AAC samples');
            const tags=JSON.parse(execFileSync('ffprobe',['-v','error','-select_streams','a',
                '-show_entries','stream_tags=language','-of','json',await copy.path()]));
            assert.deepEqual(tags.streams.map(s=>s.tags?.language),['spa'],mode+' changed the AAC language');
        }
        await q('encoder-close').click();
        await speaker(expected);
        assert.equal(await q('play').getAttribute('aria-pressed'),'false','A new copy must not autoplay');
    }

    await encode('simple','off');
    await play('b',true);
    await q('sound-b').click();
    await q('play-b').click();
    await encode('advanced','b');
    await play('b',false);
    await q('play-b').click();
    await encode('two','b');
    await q('variant').selectOption('1');
    await play('b',false);
    await q('sound-b').click();
    await q('play-b').click();
    await encode('reverse','off');
    await play('a',true);
    await q('sound-a').click();
    await q('play-a').click();
    await q('b').setInputFiles(source);
    await speaker('off');
    console.log('PASS AAC samples and language, selected speaker, dual-rate switch, reverse encode, explicit mute and fresh import');
},'empty');
