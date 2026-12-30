// SPDX-License-Identifier: LGPL-2.1-or-later
// Exercise both the real browser encoder and the native selection handshake.
const {advanced,quick,external}=require('./encoder-panels.cjs');
const assert=require('node:assert/strict');
const {readFileSync}=require('node:fs');
require('./local-player.cjs')(async(p,fixture)=>{
    const q=id=>p.locator('#'+id);
    const preset=q('delivery-preset'), replace=q('delivery-to-b'), feedback=q('delivery-feedback');
    async function open() {
        await q('options-open').click();
        await q('auto-preview').uncheck();
        await q('options-close').click();
        for(const side of ['a','b']) await q(side).setInputFiles(fixture(side+'.mp4'));
        await q('encoder-open').click();
        const native=await p.evaluate(()=>!!window.webkit?.messageHandlers?.videoBenchCapture);
        assert.equal(await q('delivery-options').evaluate(el=>el.open),!native);
        assert.match(await q(native?'encoder-run':'delivery-to-b').textContent(),/Replace B/);
        assert.equal(await p.locator('#encoder-view .encoder-routes').count(),0);
        await advanced(p);
        await preset.waitFor();
        await p.waitForFunction(()=>document.querySelector('#out-fps').value==='source');
        assert.equal(await q(native?'out-crf':'out-bitrate').inputValue(),native?'22':'4000');
        // Advanced exposes its own destination immediately. Collapsing an
        // untouched panel preserves the simple action.
        assert(await q('encoder-run').isHidden());
        assert(await replace.isVisible());
        assert.equal(await q('delivery-render').isVisible(),native);
        if(native) await q('delivery-mode').click();
        else await quick(p);
        assert(await q('encoder-run').isVisible());
        await advanced(p);
        await preset.selectOption('0');
        await q('out-size').selectOption('640x360');
        await q('out-bitrate').fill('1530');
        await q('delivery-mode').click();
        assert(await q('encoder-run').isHidden());
        assert.match(await replace.textContent(),/Replace B/);
        assert.equal(await q('delivery-options').evaluate(el=>el.open),!native);
        assert.equal(await q('out-bitrate').inputValue(),'1530');
        assert.equal(await q('out-size').inputValue(),'640x360');
        assert(await p.locator('.direct-profiles').isHidden());
    }
    await open();
    assert.match(await q('delivery-b-help').textContent(),/GOP up to 60 frames/);
    const original=await q('name-b').textContent();
    await q('delivery-output-file').setInputFiles({name:'bad.mp4',mimeType:'video/mp4',buffer:Buffer.from('bad')});
    await feedback.filter({hasText:/unchanged|cannot play|could not|playable/i}).waitFor({timeout:16000});
    assert.equal(await q('name-b').textContent(),original);
    await q('delivery-output-file').setInputFiles({name:'output.mp4',mimeType:'video/mp4',buffer:readFileSync(fixture('b.mp4'))});
    await feedback.filter({hasText:/Ready in B/}).waitFor();
    assert.equal(await q('name-b').textContent(),'output.mp4');
    if(await p.evaluate(()=>typeof VideoEncoder==='function')) {
        await replace.click();
        await feedback.filter({hasText:/Ready in B/}).waitFor({timeout:30000}).catch(async err=>{
            throw Error((await feedback.textContent())+' '+err.message);
        });
        assert.match(await p.locator('#encoder-view .encoder-check').textContent(),/640 × 360/);
        assert.notEqual(await q('name-b').textContent(),'output.mp4');
        console.log('PASS real H.264 browser encode at 640 × 360 to B');
    } else console.log('No browser encoder, checked playable file import');
    await external(p);
    if(await p.evaluate(()=>typeof VideoEncoder==='function')) {
        assert(await p.getByRole('button',{name:'Save MP4',exact:true}).isVisible());
        const chosen=await q('name-b').textContent();
        await q('delivery-external').locator(':scope > summary').click();
        await p.locator('#delivery-panel[data-local]').waitFor();
        await external(p);
        assert.equal(await q('name-b').textContent(),chosen);
        assert(await p.getByRole('button',{name:'Save MP4',exact:true}).isVisible());
    }
    await preset.selectOption('6'); // ProRes with GOP 1
    await q('delivery-fit-b').click();
    assert.equal(await q('out-gop').inputValue(),'1');
    assert.equal(await q('out-bframes').inputValue(),'0');
    await q('encoder-preflight[data-state=ready]').waitFor();
    assert(await replace.isEnabled(),await q('delivery-b-help').textContent());
    await preset.selectOption('1');
    assert(await replace.isDisabled());
    await q('encoder-simple').click();
    assert(await q('encoder-run').isVisible());
    await q('encoder-close').click();

    await p.addInitScript(base64=>{
        window.sent=[];
        window.webkit={messageHandlers:{videoBenchCapture:{async postMessage(msg) {
            if(msg.op==='modelAvailability') return 'unsupported';
            if(msg.op==='deliveryCapabilities') return {encoders:['libx264','aac'],pixelFormats:{libx264:['yuv420p']}};
            if(msg.op==='encodeDeliveryToB') {
                window.sent.push(msg);
                return {name:'Program.mp4',mime:'video/mp4',size:atob(base64).length,modified:Date.now(),base64};
            }
            if(msg.op==='select' && msg.side==='b' && msg.name==='Program.mp4') {
                window.sent.push(msg);
                return !!window.granted;
            }
            return true;
        }}}};
    },readFileSync(fixture('b.mp4')).toString('base64'));
    await p.reload();
    await open();
    await replace.click();
    await feedback.filter({hasText:'B is unchanged'}).waitFor();
    assert.equal(await q('name-b').textContent(),original);
    await p.evaluate(()=>window.granted=true);
    await replace.click();
    await feedback.filter({hasText:/Ready in B/}).waitFor();
    assert.equal(await q('name-b').textContent(),'Program.mp4');
    const calls=await p.evaluate(()=>window.sent);
    assert.deepEqual(calls.map(c=>c.op),['encodeDeliveryToB','select','encodeDeliveryToB','select']);
    assert.equal(calls[2].settings.size,'640x360');
    assert.equal(calls[2].settings.bitrate,'1530');
    assert.equal(calls[3].source,'delivery');
    console.log('PASS one form, collapsed settings, invalid output and native refusal preserve B, approved Mac delivery replaces B once');
},'video');
