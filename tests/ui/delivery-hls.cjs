// SPDX-License-Identifier: LGPL-2.1-or-later
// Simulate Mac receipts and grants. Both codec routes use the same synthetic
// playable movie here. Native tests cover the actual TS/fMP4 stream copies.
const assert=require('node:assert/strict');
const {readFileSync}=require('node:fs');
require('./local-player.cjs')(async(p,fixture)=>{
    const folder='VideoBench Delivery DCD26F91-A309-4F19-84B7-C0D213D3599C';
    const name='VideoBench-HLS-Review-4E085A95-7D9E-4ADF-BEAC-4D537F5DF2B3.mp4';
    await p.addInitScript(({folder,name,base64})=>{
        window.sent=[];
        const hls={folder,file:'output.m3u8',files:4};
        const movie={name,mime:'video/mp4',size:atob(base64).length,modified:Date.now(),base64};
        window.webkit={messageHandlers:{videoBenchCapture:{async postMessage(msg) {
            if (msg.op==='modelAvailability') return 'unsupported';
            if (msg.op==='deliveryCapabilities') return {
                encoders:['libx264','aac',...window.hevc?['libx265']:[]],
                pixelFormats:{libx264:['yuv420p','yuv420p10le'],libx265:['yuv420p','yuv420p10le']}
            };
            if (msg.op==='select' && msg.source==='delivery') {
                window.sent.push(msg);
                return window.mode!=='refused';
            }
            if (msg.op==='cancelEncode') window.sent.push(msg);
            if (msg.op==='encodeDelivery') {
                window.sent.push(msg);
                return hls;
            }
            if (msg.op==='encodeDeliveryToB') {
                window.sent.push(msg);
                switch (window.mode) {
                    case 'cancel': throw Error('Delivery cancelled.');
                    case 'unavailable': return {hls,reviewUnavailable:true};
                    case 'badFolder': return {...movie,hls:{...hls,folder:'../'+folder}};
                    case 'badFile': return {...movie,hls:{...hls,file:'other.m3u8'}};
                    case 'badCount': return {...movie,hls:{...hls,files:1}};
                    case 'wrongName': return {...movie,hls,name:'other.mp4'};
                    case 'wrongMime': return {...movie,hls,mime:'video/quicktime'};
                    case 'broken': return {...movie,hls,size:3,base64:'YmFk'};
                    case 'pause': await new Promise(resolve=>window.resume=resolve); break;
                    case 'ordinary': return {...movie,name:'ordinary.mp4'};
                }
                return {...movie,hls};
            }
            return true;
        }}}};
    },{folder,name,base64:readFileSync(fixture('b.mp4')).toString('base64')});
    await p.reload();
    const q=id=>p.locator('#'+id), toB=q('delivery-to-b'), preset=q('delivery-preset');
    const feedback=q('delivery-feedback'), help=q('delivery-b-help'), render=q('delivery-render');
    const mode=key=>p.evaluate(key=>{window.mode=key;window.sent=[];},key);
    const calls=()=>p.evaluate(()=>window.sent.map(msg=>msg.op));
    await q('options-open').click();
    await q('auto-preview').uncheck();
    await q('options-close').click();
    for (const side of ['a','b']) await q(side).setInputFiles(fixture(side+'.mp4'));
    await q('encoder-open').click();
    await q('delivery-mode').click();
    await preset.selectOption('2');
    await help.filter({hasText:'libx265'}).waitFor();
    assert(await toB.isDisabled() && await render.isDisabled());
    await p.evaluate(()=>window.hevc=true);
    await q('delivery-recheck').click();
    await help.filter({hasText:/fMP4 segments.*48 MiB/}).waitFor();
    assert(await toB.isEnabled());
    await q('out-pixel').selectOption('yuv420p');
    assert(await toB.isEnabled());
    await preset.selectOption('1');
    assert.equal(await toB.innerText(),'Save HLS + review on B');
    assert.match(await help.innerText(),/TS segments.*48 MiB/);
    const scope=q('delivery-service-scope');
    assert(await scope.isVisible());
    assert.match(await scope.innerText(),/omits SCTE-35.*subtitle and teletext tracks.*embedded captions/);
    for(const button of [toB,render])
        assert((await button.getAttribute('aria-describedby')).split(' ').includes('delivery-service-scope'));
    await q('out-pixel').selectOption('yuv420p10le');
    assert(await toB.isDisabled() && await render.isEnabled());
    await q('out-pixel').selectOption('yuv420p');
    await q('out-scan').selectOption('tff');
    assert(await toB.isDisabled() && await render.isEnabled());
    await q('out-scan').selectOption('deinterlace');
    await render.click();
    await feedback.filter({hasText:'Saved output.m3u8'}).waitFor();
    assert.deepEqual(await calls(),['encodeDelivery']);
    assert.equal(await q('name-b').textContent(),'b.mp4');

    async function failed(key,pattern,ops) {
        await mode(key);
        await toB.click();
        await feedback.filter({hasText:pattern}).waitFor();
        const text=await feedback.textContent();
        assert.equal(await q('name-b').textContent(),'b.mp4',key);
        assert.deepEqual(await calls(),['encodeDeliveryToB',...ops],key);
        assert.equal(text.includes(folder),['unavailable','wrongName','wrongMime','broken','refused'].includes(key),text);
    }
    await failed('cancel',/cancelled/,[]);
    await failed('unavailable',/MP4 review unavailable.*48 MiB.*unchanged/,[]);
    for (const key of ['badFolder','badFile','badCount','wrongName','wrongMime','broken'])
        await failed(key,/B is unchanged/,['cancelEncode']);
    await failed('refused',/B is unchanged/,['select','cancelEncode']);

    // A completed save can race with Stop. Keep its receipt, discard the grant.
    await mode('pause');
    await toB.click();
    await p.waitForFunction(()=>typeof window.resume==='function');
    await q('encoder-stop').click();
    await p.evaluate(()=>window.resume());
    await feedback.filter({hasText:/Saved HLS package.*Review cancelled/}).waitFor();
    assert(!(await calls()).includes('select'));
    assert.equal(await q('name-b').textContent(),'b.mp4');

    await mode('ok');
    await toB.click();
    await feedback.filter({hasText:/Saved HLS package.*output\.m3u8.*4 files.*Ready in B.*MP4 review/}).waitFor();
    assert.equal(await q('name-b').textContent(),name);
    assert(await p.getByRole('button',{name:'Save review MP4'}).isVisible());
    assert.deepEqual(await calls(),['encodeDeliveryToB','select']);
    const [request,selection]=await p.evaluate(()=>window.sent);
    assert.equal(request.settings.container,'hls');
    assert.equal(request.settings.scan,'deinterlace');
    assert.equal(request.settings.audio,'aac');
    assert.equal(selection.name,name);
    assert.equal(selection.side,'b');
    assert(!('hls' in selection));

    // A stale HLS response must not replace a new, ordinary MP4 delivery.
    await preset.selectOption('0');
    assert.equal(await toB.innerText(),'Replace B');
    await mode('stale');
    await toB.click();
    await feedback.filter({hasText:'Unexpected HLS review'}).waitFor();
    assert.deepEqual(await calls(),['encodeDeliveryToB','cancelEncode']);
    assert(!(await feedback.textContent()).includes(folder));
    await mode('ordinary');
    // The bridge returns the same 640 × 360 movie even for an explicit
    // HD request. Reject that delivery before claiming the selection grant.
    await q('out-size').selectOption('1280x720');
    await toB.click();
    await feedback.filter({hasText:'Expected 1280 × 720, received 640 × 360. B is unchanged.'}).waitFor();
    assert.equal(await q('name-b').textContent(),name);
    assert.deepEqual(await calls(),['encodeDeliveryToB','cancelEncode']);
    await q('out-size').selectOption('640x360');
    await toB.click();
    await feedback.filter({hasText:'Ready in B · ordinary.mp4'}).waitFor();
    assert.equal(await q('name-b').textContent(),'ordinary.mp4');
    assert(!(await feedback.textContent()).includes(folder));

    // Automatic analysis hides the usual feedback. Its result row needs the receipt too.
    await preset.selectOption('2');
    await q('delivery-sound').locator('summary').click();
    await q('out-audio').selectOption('none');
    await q('auto-preview').evaluate(el=>el.checked=true);
    await mode('ok');
    await toB.click();
    await p.locator('#encoder-view.record-review .encode-done').filter({hasText:folder}).waitFor();
    assert.deepEqual(await calls(),['encodeDeliveryToB','select']);
    const plan=await p.evaluate(()=>window.sent[0].settings);
    assert.deepEqual([plan.codec,plan.pixel,plan.audio],['hevc','yuv420p10le','none']);
    console.log('PASS HLS folder and review routes, saved-only receipt, validation, cancellation, playback and selection guards, ordinary MP4 and automatic review');
},'video');
