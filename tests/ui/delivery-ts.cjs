// SPDX-License-Identifier: LGPL-2.1-or-later
// Exercise the actual terminal recipe on a synthetic clip. The simulated
// Mac bridge below returns that MP4. Native tests cover the real TS remux.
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
        await q('delivery-mode').click();
        await preset.selectOption('15');
        await q('out-size').selectOption('640x360');
    }
    await open();
    assert(await toB.isDisabled() && await review.isVisible());
    assert.match(await command.inputValue(),/output\.ts$/);
    await review.check();
    assert.match(await q('delivery-b-help').innerText(),/Load finished file into B.*review\.mp4/);
    await q('delivery-sound').locator('summary').click();
    for (const audio of ['aac','none']) {
        await q('out-audio').selectOption(audio);
        const cwd=fixture(audio);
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
            assert.equal(args.at(-1),index?'review.mp4':'output.ts');
            assert.equal(args[args.indexOf('-i')+1],index?'output.ts':'input.mov');
            if (index) assert.equal(args[args.indexOf('-c')+1],'copy');
            execFileSync('ffmpeg',args,{cwd,stdio:'pipe',timeout:30000});
        }
        const hash=file=>execFileSync('ffmpeg',['-v','error','-xerror','-i',file,'-map','0:v:0',
            '-fps_mode','passthrough','-f','hash','-'],{cwd,encoding:'utf8'});
        assert.equal(hash('output.ts'),hash('review.mp4'));
        const streams=execFileSync('ffprobe',['-v','error','-show_entries','stream=codec_name',
            '-of','csv=p=0','review.mp4'],{cwd,encoding:'utf8'}).trim();
        assert.equal(streams,audio==='aac'?'h264\naac':'h264');
    }
    await q('delivery-output-file').setInputFiles(fixture('aac/review.mp4'));
    await feedback.filter({hasText:/Ready in B.*review.mp4/}).waitFor();
    assert.equal(await q('name-b').innerText(),'review.mp4');
    for (const index of ['9','10','11','12']) {
        await preset.selectOption(index);
        assert(await review.isHidden());
        assert(!/review\.mp4/.test(await command.inputValue()));
    }
    console.log('PASS terminal TS and stream-copy commands, AAC or silent, decoded frames, playable B import and unsupported profiles');

    const name='VideoBench-TS-Review-4E085A95-7D9E-4ADF-BEAC-4D537F5DF2B3.mp4';
    await p.addInitScript(({name,base64})=>{
        window.calls=[];
        const ts={folder:'VideoBench Delivery DCD26F91-A309-4F19-84B7-C0D213D3599C',file:'output.ts',files:1};
        const movie={name,mime:'video/mp4',modified:Date.now(),size:atob(base64).length,base64};
        window.webkit={messageHandlers:{videoBenchCapture:{async postMessage(msg) {
            if (msg.op==='modelAvailability') return 'unsupported';
            if (msg.op==='deliveryCapabilities') return {encoders:['libx264','aac'],pixelFormats:{libx264:['yuv420p']}};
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
    },{name,base64:readFileSync(fixture('aac/review.mp4')).toString('base64')});
    await p.reload();
    await open();
    assert.equal(await toB.innerText(),'Save MPEG-TS + review on B');
    assert(await review.isHidden());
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
