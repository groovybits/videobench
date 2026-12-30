// A simulated Mac bridge observes the settings passed by the real editor.
// The real writer is exercised by desktop/macos/tests/delivery.
'use strict';
const assert=require('node:assert/strict');
const {execFileSync}=require('node:child_process');
const {advanced,external}=require('./encoder-panels.cjs');
require('./local-player.cjs')(async(page,file)=>{
    const q=id=>page.locator('#'+id), note=q('delivery-mac-tracks'), index=q('out-audioIndex');
    const render=q('delivery-render'), toB=q('delivery-to-b');
    const make=(...args)=>execFileSync('ffmpeg',['-nostdin','-v','error','-n',...args],{timeout:20000});
    const stereo=(l,r)=>['-f','lavfi','-i',
        'aevalsrc=0.25*sin(2*PI*'+l+'*t)|0.25*sin(2*PI*'+r+'*t):s=48000:d=6'];
    make('-f','lavfi','-i','testsrc2=s=320x180:r=24:d=6',
        ...stereo(440,660),...stereo(880,1100),
        '-map','0:v','-map','1:a','-map','2:a','-metadata:s:a:0','language=eng',
        '-metadata:s:a:1','language=spa','-c:a','pcm_s16le','-c:v','libx264','-threads','2',
        '-preset','ultrafast','-pix_fmt','yuv420p',file('first.mov'));
    make('-i',file('first.mov'),'-map','0:v','-map','0:a:1','-map','0:a:0','-c','copy',file('second.mov'));
    await page.addInitScript(()=>{
        window.jobs=[];
        window.webkit={messageHandlers:{videoBenchCapture:{async postMessage(m) {
            if (m.op==='modelAvailability') return 'unsupported';
            if (m.op==='deliveryCapabilities') return {deliveryFromB:true,
                encoders:['libx264','libx265','aac'],pixelFormats:{libx264:['yuv420p'],libx265:['yuv420p','yuv420p10le']}};
            if (m.op.startsWith('encode')) {
                window.jobs.push(m);
                throw Error('Delivery cancelled.');
            }
            return true;
        }}}};
    });
    await page.reload();
    await q('options-open').click();
    for(const id of ['auto-preview','auto-vmaf','auto-audio'])await q(id).uncheck();
    await q('options-close').click();
    for (const [i,deck] of ['a','b'].entries())
        await q(deck).setInputFiles({name:'take.mov',mimeType:'video/quicktime',
            buffer:require('node:fs').readFileSync(file(i?'second.mov':'first.mov'))});
    await q('encoder-open').click();
    await advanced(page);
    async function expect(text,blocked=false) {
        await note.filter({hasText:text}).waitFor();
        assert.equal(await render.isDisabled(),blocked);
        assert((await render.getAttribute('aria-describedby')).split(' ').includes('delivery-mac-tracks'));
        assert(await note.evaluate(e=>e.scrollWidth<=e.clientWidth+1));
        console.log(await note.innerText());
    }
    async function preset() {
        await q('delivery-preset').selectOption('2');
        await q('out-pixel').selectOption('yuv420p');
        await q('out-size').selectOption('640x360');
        await q('out-fps').selectOption('24');
        await q('out-bitrate').fill('800');
        await external(page,'mux');
        await q('out-segment').fill('1');
        await external(page,'coding');
        await q('out-gop').fill('24');
        await external(page,'sound');
    }
    await preset();
    await expect('A → Audio 0 · eng. Omits 1 · spa.');
    await index.fill('1');
    await expect('A → Audio 1 · spa. Omits 0 · eng.');
    assert((await toB.getAttribute('aria-describedby')).split(' ').includes('delivery-mac-tracks'));
    assert(await toB.isEnabled());
    await toB.click();
    await page.waitForFunction(()=>window.jobs.length===1);
    await index.fill('2');
    await expect('A has no audio track 2',true);
    assert(await toB.isDisabled());
    await render.evaluate(b=>b.onclick());
    assert.equal(await page.evaluate(()=>window.jobs.length),1);
    await q('out-audio').selectOption('none');
    await expect('A → No audio. Omits 0 · eng, 1 · spa.');
    await q('encoder-from').selectOption('b');
    await advanced(page);
    await preset();
    await index.fill('0');
    await expect('B → Audio 0 · spa. Omits 1 · eng.');
    assert(await toB.isHidden());
    assert.equal(await q('delivery-command').inputValue(),'');
    await render.click();
    await page.waitForFunction(()=>window.jobs.length===2);
    const jobs=await page.evaluate(()=>window.jobs);
    assert.deepEqual(jobs.map(j=>j.op),['encodeDeliveryToB','encodeDeliveryFromB']);
    assert.deepEqual(jobs.map(j=>Number(j.settings.audioIndex)),[1,0]);
    assert(jobs.every(j=>j.settings.codec==='hevc' && j.settings.container==='hls'));
    console.log('PASS Mac selected tracks, wrong index guard, disabled audio and same-name source change.');
});
