// Local settings, compatibility checks and the Mac delivery bridge.
// Run the corresponding FFmpeg smoke tests to inspect actual media.
const {quick,external}=require('./encoder-panels.cjs');
const assert=require('node:assert/strict');
const {readFileSync}=require('node:fs');
require('./local-player.cjs')(async(p,fixture)=>{
    const q=id=>p.locator('#'+id);
    const open=async()=>{
        await q('encoder-open').click();
        const mode=await p.evaluate(()=>!!window.webkit?.messageHandlers?.videoBenchCapture);
        assert.equal(await q('delivery-options').evaluate(el=>el.open),!mode);
        await quick(p);
        assert.match(await q('quick-panel').innerText(),mode?/This Mac · H\.264.*CRF 22/:/This browser · H\.264.*4000 kb\/s/);
        assert(await p.locator('.direct-profiles').isVisible());
        await external(p);
        assert(await p.locator('.direct-profiles').isHidden());
    };
    await open();
    assert(await q('delivery-render').isHidden());
    const formats=['mp4','m3u8','m3u8','mp4','mp4','webm','mov','mov','mxf','ts','ts','ts','ts','mov','mp4','ts','mp4','mp4'];
    const preset=q('delivery-preset');
    const settings=q('delivery-command');
    const search=q('delivery-search'),hits=q('delivery-hits');
    const initial=await settings.inputValue();
    await search.fill('-pix_fmt');
    await search.press('Enter');
    assert(await q('out-pixel').evaluate(el=>el===document.activeElement));
    await search.fill('keyframe');
    await hits.getByRole('button',{name:/GOP/}).click();
    assert(await q('out-gop').evaluate(el=>el===document.activeElement));
    await search.fill('video pid');
    await hits.getByRole('button',{name:/Choose MPEG-TS/}).click();
    assert(await q('out-container').evaluate(el=>el===document.activeElement));
    assert.equal(await settings.inputValue(),initial);
    await search.fill('no-such-control');
    assert.match(await p.locator('.delivery-finder').innerText(),/No setting found/);
    await search.press('Escape');
    assert.equal(await search.inputValue(),'');
    assert.equal(await preset.locator('option:not(:disabled)').count(),formats.length);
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
    await preset.selectOption('12');
    await q('out-audioPid').fill('256');
    assert(await q('delivery-save-command').isDisabled());
    assert.match(await q('delivery-check').innerText(),/different.*PIDs/);
    await q('out-audioPid').fill('272');
    assert.match(await settings.inputValue(),/1:272/);
    await q('out-pmtPid').fill('272');
    assert(await q('delivery-save-command').isDisabled());
    assert.match(await q('delivery-check').innerText(),/different PMT/);
    await q('out-pmtPid').fill('600');
    await q('out-patPeriod').fill('80');
    assert.match(await settings.inputValue(),/-mpegts_pmt_start_pid 600.*-pat_period 80ms/);
    await preset.selectOption('7');
    assert.match(await settings.inputValue(),/prores_ks .*4444/);
    await preset.selectOption('1');
    assert.match(await settings.inputValue(),/independent_segments/);
    await q('out-segment').fill('4');
    assert.match(await settings.inputValue(),/-hls_time 4/);
    await preset.selectOption('0');
    await external(p,'sound');
    await q('out-captions').selectOption('text');
    assert.match(await settings.inputValue(),/-map 0:s:0 -c:s mov_text/);
    assert.match(await q('delivery-b-help').textContent(),/text track needs FFmpeg/);
    assert(await q('delivery-to-b').isDisabled());
    await q('out-captions').selectOption('omit');
    await q('encoder-close').click();
    await q('encoder-open').click();
    assert(await q('delivery-options').evaluate(el=>el.open));
    await quick(p);
    await q('quick-panel').getByText('Smaller file').click();
    await q('encoder-defaults').click();
    assert.match(await q('quick-panel').innerText(),/H\.264.*4000 kb\/s/);
    assert(await q('encoder-run').isVisible());
    await q('encoder-close').click();
    await p.addInitScript(()=>{
        window.deliveries=[];
        window.webkit={messageHandlers:{videoBenchCapture:{async postMessage(msg) {
            if (msg.op==='modelAvailability') return 'unsupported';
            if (msg.op==='deliveryCapabilities') {
                window.checks=(window.checks || 0)+1;
                if (window.checks===1)throw Error('offline');
                return {encoders:['libx264','prores_ks','pcm_s16le','aac'],muxers:['mp4','mov','hls'],
                    pixelFormats:{libx264:['yuv420p'],prores_ks:['yuv422p10le']}};
            }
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
    await q('delivery-support').filter({hasText:'Cannot check'}).waitFor();
    await preset.selectOption('0');
    assert(await q('delivery-render').isDisabled());
    await q('delivery-recheck').click();
    await q('delivery-support').filter({hasText:'Available here'}).waitFor();
    assert(await q('delivery-render').isEnabled());
    await preset.selectOption('1');
    assert.match(await q('delivery-support').textContent(),/mpegts muxer/);
    assert(await q('delivery-render').isDisabled());
    assert(await q('delivery-to-b').isDisabled());
    await preset.selectOption('2');
    assert.match(await q('delivery-support').textContent(),/libx265/);
    assert(await q('delivery-render').isDisabled());
    assert(await q('delivery-copy-command').isEnabled());
    await preset.selectOption('7');
    assert.match(await q('delivery-support').textContent(),/yuv444p10le/);
    assert(await q('delivery-render').isDisabled());
    await preset.selectOption('6');
    await p.locator('#delivery-panel .delivery-expert summary').click();
    await settings.fill('ffmpeg edited');
    assert(await q('delivery-render').isDisabled());
    const snapshot=()=>p.evaluate(async()=>JSON.parse(await window.groovyTape.snapshot()));
    const tape=await snapshot();
    assert.equal(tape.delivery.preset,6);
    assert.doesNotMatch(JSON.stringify(tape),/ffmpeg edited/);
    await q('delivery-remember').uncheck();
    assert.equal((await snapshot()).delivery,undefined);
    await q('delivery-remember').check();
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
    // Simulate a new Mac tape window. Reopening a plan must never start a job.
    const buffer=readFileSync(fixture('a.mp4'));
    async function reopen(settings) {
        await p.reload();
        await q('native-tape-input').waitFor({state:'attached'});
        const json=JSON.stringify({format:'groovy-tape/1',settings,
            decks:[{side:'a',bytes:buffer.length,ext:'mp4',label:'Saved.mp4'}]});
        assert(await p.evaluate(data=>window.groovyTape.prepare(data),json));
        await q('native-tape-input').setInputFiles({name:'A.mp4',mimeType:'video/mp4',buffer});
        await q('name-a').filter({hasText:'Saved.mp4'}).waitFor();
        await open();
        assert.deepEqual(await p.evaluate(()=>window.deliveries),[]);
    }
    await reopen(tape);
    assert.equal(await preset.inputValue(),'6');
    assert.match(await settings.inputValue(),/prores_ks/);
    const bad=structuredClone(tape);
    bad.delivery.values.unlisted='shell';
    await reopen(bad);
    assert.equal(await preset.inputValue(),'');
    assert.doesNotMatch(await settings.inputValue(),/shell|prores_ks/);
    console.log('PASS Mac draft, opt out, stale form rejection and no automatic render');
    console.log('PASS',formats.length,'presets on 3 layouts, TS conflict, HLS segments, ProRes and typed Mac settings');
});
