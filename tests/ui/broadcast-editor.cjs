// Local settings, compatibility checks and the Mac delivery bridge.
// Run the corresponding FFmpeg smoke tests to inspect actual media.
const assert=require('node:assert/strict');
require('./local-player.cjs')(async(p,fixture)=>{
    const q=id=>p.locator('#'+id);
    const open=async()=>{
        await q('encoder-open').click();
        await q('delivery-mode').click();
        await q('delivery-preset').waitFor();
        assert(await q('encoder-run').isHidden());
    };
    await open();
    assert(await q('delivery-render').isHidden());
    const formats=['mp4','m3u8','m3u8','mp4','mp4','webm','mov','mov','mxf','ts','ts','ts','ts'];
    const preset=q('delivery-preset');
    const settings=q('delivery-command');
    assert.equal(await preset.locator('option').count(),formats.length);
    for (const [width,height] of [[1440,900],[390,844],[320,700]]) {
        await p.setViewportSize({width,height});
        for (const [i,ext] of formats.entries()) {
            await preset.selectOption(String(i));
            const cmd=await settings.inputValue();
            assert.match(cmd,/^ffmpeg -hide_banner -n -protocol_whitelist file -i input\.mov /,i+' · '+await q('delivery-check').innerText());
            assert(cmd.endsWith('output.'+ext),cmd);
            const clipped=await q('encoder-view').evaluate(d=>{
                if(d.scrollWidth<=d.clientWidth+1)return [];
                return Array.from(d.querySelectorAll('*')).filter(e=>e.getBoundingClientRect().right>d.getBoundingClientRect().right-3).map(e=>e.tagName+'.'+e.className+'#'+e.id);
            });
            assert.deepEqual(clipped,[],width+' · '+i+' · '+clipped);
        }
        if (process.env.DELIVERY_SHOTS) await p.screenshot({path:process.env.DELIVERY_SHOTS+'-'+width+'.png'});
    }
    await q('out-audioPid').fill('256');
    assert(await q('delivery-save-command').isDisabled());
    assert.match(await q('delivery-check').innerText(),/different.*PIDs/);
    await q('out-audioPid').fill('272');
    assert.match(await settings.inputValue(),/1:272/);
    await preset.selectOption('7');
    assert.match(await settings.inputValue(),/prores_ks .*4444/);
    await preset.selectOption('1');
    assert.match(await settings.inputValue(),/independent_segments/);
    await q('out-segment').fill('4');
    assert.match(await settings.inputValue(),/-hls_time 4/);
    await q('quick-mode').click();
    assert(await q('encoder-run').isVisible());
    await q('encoder-close').click();
    await p.addInitScript(()=>{
        window.deliveries=[];
        window.webkit={messageHandlers:{videoBenchCapture:{async postMessage(msg) {
            if (msg.op==='modelAvailability') return 'unsupported';
            if (msg.op==='encodeDelivery') {
                window.deliveries.push(msg);
                return {folder:'VideoBench Delivery',file:'output.mov',files:1};
            }
            return true;
        }}}};
    });
    await p.reload();
    await q('a').setInputFiles(fixture('a.mp4'));
    await open();
    await preset.selectOption('6');
    await p.locator('#delivery-panel .delivery-expert summary').click();
    await settings.fill('ffmpeg edited');
    assert(await q('delivery-render').isDisabled());
    await p.getByRole('button',{name:'Restore command'}).click();
    assert(await q('delivery-render').isEnabled());
    await q('delivery-render').click();
    await q('delivery-feedback').filter({hasText:'Saved output.mov'}).waitFor();
    const jobs=await p.evaluate(()=>window.deliveries);
    assert.equal(jobs.length,1);
    assert.equal(jobs[0].settings.profile,'hq');
    assert.equal(jobs[0].settings.codec,'prores');
    assert.equal(jobs[0].settings.container,'mov');
    assert(Object.values(jobs[0].settings).every(v=>typeof v==='string'));
    assert(!/ffmpeg|input\.mov|a\.mp4|edited/.test(JSON.stringify(jobs)));
    console.log('PASS 13 presets on 3 layouts, TS conflict, HLS segments, ProRes and typed Mac settings');
});
