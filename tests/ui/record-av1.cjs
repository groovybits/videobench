// SPDX-License-Identifier: LGPL-2.1-or-later
// Simulate only the Mac bridge. Use real AV1 and AVC movies made from A.
// The Swift delivery test covers the native encoder, clocks and grant lifetime.
const assert=require('node:assert/strict');
const {advanced,quick}=require('./encoder-panels.cjs');
const {readFileSync}=require('node:fs');
const {execFileSync}=require('node:child_process');

require('./local-player.cjs')(async(p,fixture)=>{
    const q=id=>p.locator('#'+id);
    const replace=q('delivery-to-b'), help=q('delivery-b-help'), feedback=q('delivery-feedback');
    const file=name=>readFileSync(fixture(name)).toString('base64');
    // Export from the real Record form, run the resulting recipe and open its
    // checked queue in TapeDeck. The worker must never run on the import click.
    await q('encoder-open').click();
    await quick(p);
    await q('encoder-plan').check();
    const options=q('encoder-help');
    await options.getByRole('button',{name:'Add'}).click();
    await options.getByLabel('Codec').last().selectOption('libsvtav1');
    const [download]=await Promise.all([p.waitForEvent('download'),options.getByText('Export settings',{exact:true}).click()]);
    await download.saveAs(fixture('settings.json'));
    await q('encoder-close').click();
    const run=(script,...args)=>execFileSync('python3',['-IB','tools/'+script+'.py',...args],{encoding:'utf8',timeout:30000});
    const queue=fixture('queue'), folder=fixture('export');
    // The in-browser file decoder lacks AV1. Give both playback decoders
    // an explicit matrix so their defaults cannot disagree for an SD master.
    execFileSync('ffmpeg',['-nostdin','-v','error','-n','-i',fixture('a.mp4'),'-c:v','copy',
        '-bsf:v','h264_metadata=colour_primaries=1:transfer_characteristics=1:matrix_coefficients=1:video_full_range_flag=0',
        fixture('tagged.mp4')]);
    run('variant-queue','init',queue,fixture('tagged.mp4'),fixture('settings.json'));
    run('variant-queue','worker',queue,'--name','local');
    const receipt=JSON.parse(run('queue-tape','export',queue,folder));
    const archive=JSON.parse(readFileSync(fixture('export/Queue.json')));
    assert.deepEqual(archive.variants.map(t=>[t.codec,t.frames]),[['h264',48],['av1',48]]);
    // Keep the imported pair idle until the operator has reviewed both settings.
    await q('options-open').click();
    await q('auto-preview').uncheck();
    await q('options-close').click();
    await q('show-tapes').click();
    await p.locator('#library-open summary').click();
    await q('library-pin').fill(receipt.sha256);
    await q('library-folder').setInputFiles(folder);
    await q('tape-window').waitFor({state:'hidden'});
    await q('variant').selectOption('1');
    const review=q('tape-review');
    assert.match(await review.textContent(),/VB02 · open.*av1/);
    if (!await review.locator('details').evaluate(d=>d.open)) await review.locator('summary').click();
    await review.getByRole('button',{name:'Review VB02 settings'}).click();
    assert(await q('encoder-run').isHidden());
    assert(await q('trial-export').isVisible());
    await q('encoder-close').click();
    await q('compare').click();
    await q('results').waitFor({timeout:30000});
    const paired=Number(await q('count').textContent());
    const note=await q('sampling-note').textContent();
    assert(paired>0 && paired<=48,note);
    assert.match(note,/Missing color tags.*Both decks used browser playback/);
    console.log('PASS H.264 and AV1 batch, verified TapeDeck import, export-only replay and',paired,'of 48 matched pictures');
    execFileSync('ffmpeg',['-nostdin','-v','error','-n','-i',fixture('a.mp4'),
        '-vf','scale=320:180','-c:v','libsvtav1','-preset','8','-b:v','500k',fixture('AV1.mp4')],{stdio:'pipe'});
    execFileSync('ffmpeg',['-nostdin','-v','error','-n','-i',fixture('AV1.mp4'),
        '-c:v','libx264','-threads','2','-bf','0',fixture('view.mp4')]);
    const original=file('AV1.mp4');
    await p.addInitScript(({av1,view})=>{
        const payload=(name,base64)=>({name,mime:'video/mp4',modified:Date.now(),size:atob(base64).length,base64});
        window.sent=[];
        window.webkit={messageHandlers:{videoBenchCapture:{async postMessage(msg) {
            if (msg.op==='modelAvailability') return 'unsupported';
            if (msg.op==='deliveryCapabilities') return window.noAV1?
                {encoders:['libx264','aac'],pixelFormats:{libx264:['yuv420p']}}:{encoders:['libx264','libsvtav1','aac'],
                pixelFormats:{libx264:['yuv420p'],libsvtav1:['yuv420p','yuv420p10le']}};
            if (msg.op==='encodeDeliveryToB') {
                window.sent.push(msg);
                const preview=payload('AV1 (AV1 playback).mp4',window.badPicture?btoa('bad'):view);
                if (!window.omitOriginal) preview.original=payload('AV1.mp4',av1);
                return preview;
            }
            if (msg.source==='delivery' || msg.op==='cancelEncode') window.sent.push(msg);
            return true;
        }}}};
    },{av1:original,view:file('view.mp4')});
    await p.reload();
    await q('options-open').click();
    await q('auto-preview').uncheck();
    await q('options-close').click();
    for (const side of ['a','b']) await q(side).setInputFiles(fixture(side+'.mp4'));
    await q('encoder-open').click();
    await advanced(p);
    await q('delivery-preset').selectOption({label:'MP4 · AV1'});
    await p.evaluate(()=>window.noAV1=true);
    await q('delivery-recheck').click();
    await help.filter({hasText:/FFmpeg needs libsvtav1/}).waitFor();
    assert(await replace.isDisabled());
    await p.evaluate(()=>window.noAV1=false);
    await q('delivery-recheck').click();
    await help.filter({hasText:/AV1 original/}).waitFor();
    await q('out-pixel').selectOption('yuv420p10le');
    assert(await replace.isDisabled());
    assert.match(await help.textContent(),/8-bit.*folder/);
    assert(await q('delivery-render').isEnabled());
    await q('out-pixel').selectOption('yuv420p');
    await q('out-size').selectOption('640x480');
    await help.filter({hasText:/padding.*Direct comparison.*Frame size → Source/}).waitFor();
    assert(await replace.isEnabled());
    await q('out-size').selectOption('source');
    assert.doesNotMatch(await help.textContent(),/padding/);
    assert.doesNotMatch(await q('delivery-command').inputValue(),/pad=/);
    assert(await replace.isEnabled());
    await q('out-size').selectOption('custom');
    await q('out-width').fill('320');
    await q('out-height').fill('180');
    assert.match(await q('delivery-command').inputValue(),/scale=320:180.*-b:v 4000k/);
    await q('out-bitrate').fill('500');
    assert.match(await q('delivery-command').inputValue(),/scale=320:180.*-b:v 500k/);
    await q('out-fps').selectOption('source');
    if (!await q('delivery-sound').evaluate(panel=>panel.open)) await q('delivery-sound').locator('summary').click();
    await q('out-audio').selectOption('none');
    assert(await replace.isEnabled(),await help.textContent());
    assert.match(await help.textContent(),/AV1 original/);
    for (const [omitOriginal,expected] of [[true,/Missing or mismatched/],[false,/could not decode/]]) {
        await p.evaluate(omit=>{window.omitOriginal=omit;window.badPicture=!omit;},omitOriginal);
        await replace.click();
        await feedback.filter({hasText:expected}).waitFor({timeout:16000});
        assert.equal(await q('name-b').textContent(),'b.mp4');
    }
    await p.evaluate(()=>{
        window.badPicture=false;
        // Inspect the save target in memory without triggering a file download.
        const makeURL=URL.createObjectURL, files=new Map();
        URL.createObjectURL=file=>{
            const url=makeURL.call(URL,file);
            files.set(url,file);
            return url;
        };
        document.addEventListener('click',event=>{
            if (!event.target.download) return;
            event.preventDefault();
            window.saveName=event.target.download;
            window.saved=new Promise(resolve=>{
                const reader=new FileReader();
                reader.onload=()=>resolve(reader.result.split(',')[1]);
                reader.readAsDataURL(files.get(event.target.href));
            });
        },true);
    });
    await replace.click();
    await feedback.filter({hasText:/Ready in B.*H.264.*AV1 original/}).waitFor();
    assert.equal(await q('name-a').textContent(),'a.mp4');
    assert.equal(await q('name-b').textContent(),'AV1 (AV1 playback).mp4');
    const calls=await p.evaluate(()=>window.sent);
    assert.deepEqual(calls.map(c=>c.op),['encodeDeliveryToB','cancelEncode','encodeDeliveryToB','cancelEncode','encodeDeliveryToB','select']);
    assert.equal(calls[4].settings.codec,'av1');
    assert.equal(calls[4].settings.size,'320x180');
    assert.equal(calls[4].settings.bitrate,'500');
    assert.equal(calls[5].name,'AV1 (AV1 playback).mp4');
    await q('encoder-view').getByRole('button',{name:'Save AV1 MP4'}).click();
    assert.equal(await p.evaluate(()=>window.saveName),'AV1.mp4');
    assert(await p.evaluate(async bytes=>await window.saved===bytes,original));
    await q('encoder-close').click();
    const face=q('format-b');
    await face.filter({hasText:/320×180.*AV1 original · H.264 preview/}).waitFor();
    assert.doesNotMatch(await face.textContent(),/b\/s/);
    await face.click();
    const details=await q('format-fields').textContent();
    assert.match(details,/OriginalAV1 MP4.*AV1 video bitrate[0-9.]+ [kM]b\/s.*Playback copyH.264.*File average.*VideoH.264/);
    await q('format-close').click();
    await q('b').setInputFiles({name:'AV1 (AV1 playback).mp4',mimeType:'video/mp4',buffer:readFileSync(fixture('b.mp4'))});
    await face.filter({hasText:/H.264.*[kM]b\/s/}).waitFor();
    assert.doesNotMatch(await face.textContent(),/AV1 original/);
    execFileSync('ffmpeg',['-nostdin','-v','error','-n','-f','lavfi','-i',
        'testsrc2=size=640x480:rate=30000/1001:duration=1','-an','-c:v','libx264','-threads','2',fixture('camera.mp4')]);
    await q('a').setInputFiles(fixture('camera.mp4'));
    await q('encoder-open').click();
    await advanced(p);
    await q('delivery-preset').selectOption({label:'MP4 · AV1'});
    await help.filter({hasText:/640×480 → 1920×1080.*padding.*Direct comparison/}).waitFor();
    assert(await replace.isEnabled());
    await q('out-size').selectOption('source');
    assert.doesNotMatch(await help.textContent(),/padding/);
    console.log('PASS 4:3 → 16:9 warning, source sizing, original and playback readouts, replacement identity.');
    console.log('PASS missing AV1 and bad preview preserve B, verified playback selects once, Save keeps the exact AV1 delivery.');
},'video');
