// SPDX-License-Identifier: LGPL-2.1-or-later
// A simulated Mac bridge checks dispatch, never encodes or opens a real picker.
const assert=require('node:assert/strict');
const {execFileSync}=require('node:child_process');
const {advanced}=require('./encoder-panels.cjs');
require('./local-player.cjs')(async(p,fixture)=>{
    const q=id=>p.locator('#'+id),render=q('delivery-render'), feedback=q('delivery-feedback');
    const calls=()=>p.evaluate(()=>window.sent);
    for (const [deck,color] of [['a','red'],['b','blue']]) {
        execFileSync('ffmpeg',['-loglevel','error','-nostdin','-n','-f','lavfi','-i','color='+color+':s=320x192:d=1',
            '-c:v','libx264','-pix_fmt','yuv420p',fixture(deck+'.mp4')]);
    }
    await p.addInitScript(()=>{
        window.sent=[];
        window.webkit={messageHandlers:{videoBenchCapture:{async postMessage(m) {
            if (m.op==='modelAvailability') return 'unsupported';
            if (m.op==='deliveryCapabilities') return {
                deliveryFromB:window.supportsB,encoders:['libx264','libx265','aac'],
                pixelFormats:{libx264:['yuv420p'],libx265:['yuv420p','yuv420p10le']}};
            if (m.op==='select' && m.side==='b' && m.name) {
                window.sourceB={name:m.name,size:m.size,modified:m.modified};
                return !window.refuse;
            }
            if (/^encode/.test(m.op)) {
                window.sent.push(m);
                return {file:'output.'+m.settings.container,folder:'Generated',files:1};
            }
            return true;
        }}}};
    });
    const setup=async(mode)=>{
        await p.reload();
        await p.evaluate(mode=>{window.supportsB=mode!=='old';window.refuse=mode==='refuse';},mode);
        await q('options-open').click();
        for(const id of ['auto-preview','auto-vmaf','auto-audio'])await q(id).uncheck();
        await q('options-close').click();
        if(mode==='both') await q('a').setInputFiles(fixture('a.mp4'));
        if (mode==='proxy') {
            await q('b').setInputFiles({name:'clip (AV1 playback).mp4',mimeType:'video/mp4',
                buffer:require('node:fs').readFileSync(fixture('b.mp4'))});
        } else await q('b').setInputFiles(fixture('b.mp4'));
        await q('encoder-open-b').click();
        await q('encoder-view').waitFor();
        if(mode==='both') await q('encoder-from').selectOption('b');
        assert.equal(await q('encoder-from').inputValue(),'b');
        assert.equal(await q('encoder-to').inputValue(),'b');
    };
    const hidden=async()=>{
        for(const id of ['delivery-file-b','delivery-to-b','delivery-import','delivery-copy-command','delivery-save-command'])
            assert(await q(id).isHidden(),id);
        assert.equal(await q('delivery-command').inputValue(),'');
    };
    const open=async()=>{
        await q('delivery-mode').waitFor();
        await advanced(p);
        await hidden();
        assert.equal(await render.innerText(),'Encode B to folder…');
        assert.match(await q('delivery-reopen').innerText(),/Both decks stay loaded/);
    };
    for(const mode of ['b','both']) {
        await setup(mode);
        await open();
        await q('delivery-preset').selectOption('15');
        await q('out-size').selectOption('640x360');
        await q('out-fps').selectOption('25');
        await hidden();
        assert(await q('delivery-service-scope').isVisible());
        await render.click();
        await feedback.filter({hasText:'Saved output.ts'}).waitFor();
        const messages=await calls();
        assert.deepEqual(messages.map(m=>m.op),['encodeDeliveryFromB']);
        const [job]=messages;
        assert.deepEqual(job.source,await p.evaluate(()=>window.sourceB));
        assert.equal(job.source.name,'b.mp4');
        assert.equal(job.settings.fps,'25');
        assert.equal(job.settings.container,'ts');
        assert.equal(await q('name-b').textContent(),'b.mp4');
        if (mode==='both') {
            assert.equal(await q('name-a').textContent(),'a.mp4');
            await q('encoder-to').selectOption('a');
            assert(await q('delivery-mode').isHidden());
            await render.evaluate(b=>b.onclick());
            assert.equal((await calls()).length,1);
            await q('encoder-from').selectOption('a');
            await q('encoder-to').selectOption('b');
            await advanced(p);
            assert.equal(await render.innerText(),'Encode to folder…');
            await render.click();
            await p.waitForFunction(()=>window.sent.length===2);
            assert.equal((await calls())[1].op,'encodeDelivery');
        }
    }
    await setup('refuse');
    await open();
    await q('encoder-preflight[data-state=blocked]').waitFor();
    assert(await render.isDisabled());
    await render.evaluate(b=>b.onclick());
    assert.deepEqual(await calls(),[]);
    for (const mode of ['old','proxy']) {
        await setup(mode);
        await q('encoder-preflight[data-state=ready]').waitFor();
        assert(await q('delivery-mode').isHidden());
        assert(await render.isHidden());
        await render.evaluate(b=>b.onclick());
        assert.deepEqual(await calls(),[]);
    }
    console.log('PASS folder from B, with or without A, exact source, TS settings, refused selection, older bridge and A-only actions');
},'empty');
