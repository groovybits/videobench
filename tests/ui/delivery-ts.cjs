// SPDX-License-Identifier: LGPL-2.1-or-later
// Exercise the actual terminal recipe on a synthetic clip. The simulated
// Mac bridge below returns that MP4. Native tests cover the real TS remux.
const {external}=require('./encoder-panels.cjs');
const assert=require('node:assert/strict');
const {execFileSync}=require('node:child_process');
const {copyFileSync,mkdirSync,readFileSync}=require('node:fs');
const {join}=require('node:path');
require('./local-player.cjs')(async(p,fixture)=>{
    const q=id=>p.locator('#'+id), preset=q('delivery-preset'), review=q('delivery-ts-review');
    const command=q('delivery-command'), feedback=q('delivery-feedback'), toB=q('delivery-to-b');
    async function open() {
        await q('options-open').click();
        await q('auto-preview').uncheck();
        await q('options-close').click();
        await q('a').setInputFiles(fixture('sound-a.mp4'));
        await q('b').setInputFiles(fixture('b.mp4'));
        await q('encoder-open').click();
        await external(p,'format');
        await preset.selectOption('15');
        await q('out-size').selectOption('640x360');
    }
    await open();
    assert(await toB.isDisabled() && await review.isVisible());
    assert.match(await command.inputValue(),/output\.ts$/);
    await review.check();
    assert.match(await q('delivery-b-help').innerText(),/Load finished file into B.*review\.mp4/);
    assert(await q('out-audio').isVisible());
    for (const [codec,pixel,audio,scan] of [
        ['h264','yuv420p','aac','progressive'],
        ['h264','yuv420p','none','progressive'],
        ['hevc','yuv420p10le','aac','progressive'],
        ['hevc','yuv420p','none','deinterlace']
    ]) {
        await preset.selectOption(codec==='hevc'?'10':'15');
        await q('out-size').selectOption('640x360');
        await q('out-pixel').selectOption(pixel);
        await q('out-scan').selectOption(scan);
        await q('out-audio').selectOption(audio);
        assert(await toB.isDisabled() && await review.isVisible());
        await review.check();
        const cwd=fixture(codec+'-'+audio);
        mkdirSync(cwd);
        copyFileSync(fixture('sound-a.mp4'),join(cwd,'input.mov'));
        // Split the displayed POSIX command without evaluating a shell.
        const parts=(await command.inputValue()).split(' && ');
        assert.equal(parts.length,2);
        for (const [index,text] of parts.entries()) {
            const args=JSON.parse(execFileSync('python3',['-IB','-c',
                'import json,shlex,sys; print(json.dumps(shlex.split(sys.argv[1])))',text]));
            assert.equal(args.shift(),'ffmpeg');
            assert(args.includes('-n') && !args.includes('-y'));
            assert.equal(args[args.indexOf('-protocol_whitelist')+1],'file');
            assert.equal(args.at(-1),index?'review.mp4':'output.ts');
            assert.equal(args[args.indexOf('-i')+1],index?'output.ts':'input.mov');
            if (index) {
                assert.equal(args[args.indexOf('-c')+1],'copy');
                assert.equal(args.includes('aac_adtstoasc'),audio==='aac');
                assert.equal(args.includes('hvc1'),codec==='hevc');
            }
            execFileSync('ffmpeg',args,{cwd,stdio:'pipe',timeout:30000});
        }
        const hash=file=>execFileSync('ffmpeg',['-v','error','-xerror','-i',file,'-map','0:v:0',
            '-fps_mode','passthrough','-f','hash','-'],{cwd,encoding:'utf8'});
        assert.equal(hash('output.ts'),hash('review.mp4'));
        const {streams}=JSON.parse(execFileSync('ffprobe',['-v','error','-show_entries',
            'stream=codec_name,codec_tag_string,pix_fmt','-of','json','review.mp4'],{cwd}));
        assert.deepEqual(streams.map(s=>s.codec_name),audio==='aac'?[codec,'aac']:[codec]);
        assert.equal(streams[0].codec_tag_string,codec==='hevc'?'hvc1':'avc1');
        assert.equal(streams[0].pix_fmt,pixel);
    }
    // Force an unsupported video sample entry even on browsers with HEVC.
    // The AAC track alone must never count as a playable picture.
    const unsupported=readFileSync(fixture('hevc-aac/review.mp4'));
    const tag=unsupported.indexOf('hvc1',unsupported.indexOf('stsd'));
    assert(tag>0);
    unsupported.write('zzzz',tag);
    await q('delivery-output-file').setInputFiles({name:'review.mp4',mimeType:'video/mp4',buffer:unsupported});
    await feedback.filter({hasText:/could not decode.*B is unchanged/}).waitFor();
    assert.equal(await q('name-b').innerText(),'b.mp4');
    await q('out-pixel').selectOption('yuv422p10le');
    assert(await review.isHidden() && !/review\.mp4/.test(await command.inputValue()));
    await q('out-pixel').selectOption('yuv420p10le');
    await q('out-audio').selectOption('ac3');
    assert(await review.isHidden() && !/review\.mp4/.test(await command.inputValue()));
    // Real HEVC playback depends on the browser and its platform decoder.
    await preset.selectOption('10');
    await q('delivery-output-file').setInputFiles(fixture('hevc-aac/review.mp4'));
    await feedback.filter({hasText:/Ready in B.*review\.mp4|could not decode.*B is unchanged/}).waitFor();
    const played=(await feedback.innerText()).includes('Ready in B');
    assert.equal(await q('name-b').innerText(),played?'review.mp4':'b.mp4');
    console.log('HEVC Main 10 playback · '+(played?'loaded on B':'browser rejected, B preserved'));
    await preset.selectOption('15');
    await q('delivery-output-file').setInputFiles(fixture('h264-aac/review.mp4'));
    await feedback.filter({hasText:/Ready in B.*review.mp4/}).waitFor();
    assert.equal(await q('name-b').innerText(),'review.mp4');
    for (const index of ['9','11','12']) {
        await preset.selectOption(index);
        assert(await review.isHidden());
        assert(!/review\.mp4/.test(await command.inputValue()));
    }
    console.log('PASS AVC and HEVC TS stream copies, AAC or silent, decoded frames, B import and unsupported playback');

    const name='VideoBench-TS-Review-4E085A95-7D9E-4ADF-BEAC-4D537F5DF2B3.mp4';
    await p.addInitScript(({name,base64})=>{
        window.calls=[];
        const ts={folder:'VideoBench Delivery DCD26F91-A309-4F19-84B7-C0D213D3599C',file:'output.ts',files:1};
        const movie={name,mime:'video/mp4',modified:Date.now(),size:atob(base64).length,base64};
        window.webkit={messageHandlers:{videoBenchCapture:{async postMessage(msg) {
            if (msg.op==='modelAvailability') return 'unsupported';
            if (msg.op==='deliveryCapabilities') return {encoders:['libx264','libx265','aac'],
                pixelFormats:{libx264:['yuv420p'],libx265:['yuv420p','yuv420p10le']}};
            if (msg.op==='encodeDeliveryToB') {
                window.calls.push(msg.op);
                if (window.mode==='unavailable') return {ts,reviewUnavailable:true};
                if (window.mode==='bad') return {ts:{...ts,files:2},...movie};
                if (window.mode==='hls') return {ts,...movie,name:name.replace('-TS-','-HLS-')};
                if (window.mode==='pause') await new Promise(resolve=>window.resume=resolve);
                return {ts,...movie};
            }
            if (msg.op==='select' && msg.source==='delivery') {
                window.calls.push(msg.name);
                return window.mode!=='refused';
            }
            if (msg.op==='cancelEncode') window.calls.push(msg.op);
            return true;
        }}}};
    },{name,base64:readFileSync(fixture('h264-aac/review.mp4')).toString('base64')});
    await p.reload();
    await open();
    assert.equal(await toB.innerText(),'Save MPEG-TS + review on B');
    assert(await review.isHidden());
    await preset.selectOption('10');
    assert(await toB.isEnabled() && await review.isHidden());
    await q('out-pixel').selectOption('yuv420p');
    assert(await toB.isEnabled());
    await preset.selectOption('15');
    await q('delivery-sound').locator('summary').click();
    await q('out-audio').selectOption('ac3');
    assert(await toB.isDisabled());
    await q('out-audio').selectOption('none');
    assert(await toB.isEnabled());
    await q('out-audio').selectOption('aac');
    await q('out-scan').selectOption('tff');
    assert(await toB.isDisabled());
    await q('out-scan').selectOption('progressive');
    const mode=value=>p.evaluate(value=>{window.mode=value;window.calls=[];},value);
    for (const [key,error,expected] of [
        ['unavailable',/Saved MPEG-TS.*output\.ts.*unavailable/,[]],
        ['bad',/Could not confirm the MPEG-TS/,['cancelEncode']],
        ['hls',/Invalid TS review/,['cancelEncode']],
        ['refused',/Could not select/, [name,'cancelEncode']],
        ['pause',/Saved MPEG-TS.*Review cancelled/,null]
    ]) {
        await mode(key);
        await toB.click();
        if(key==='pause') {
            await p.waitForFunction(()=>typeof window.resume==='function');
            await q('encoder-stop').click();
            await p.evaluate(()=>window.resume());
        }
        await feedback.filter({hasText:error}).waitFor();
        assert.equal(await q('name-b').textContent(),'b.mp4');
        const calls=await p.evaluate(()=>window.calls);
        if(expected) assert.deepEqual(calls,['encodeDeliveryToB',...expected]);
        else assert(!calls.includes(name));
    }
    await mode('ok');
    await toB.click();
    await feedback.filter({hasText:/Saved MPEG-TS.*output\.ts.*Ready in B/}).waitFor();
    assert.equal(await q('name-b').textContent(),name);
    assert.deepEqual(await p.evaluate(()=>window.calls),['encodeDeliveryToB',name]);
    await preset.selectOption('0');
    await toB.click();
    await feedback.filter({hasText:/Unexpected TS review/}).waitFor();
    assert.equal(await q('name-b').textContent(),name);
    console.log('PASS Mac TS receipt, saved-only, stale and invalid responses, cancellation, selection and unchanged B');
});
