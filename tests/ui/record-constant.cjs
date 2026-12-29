// SPDX-License-Identifier: LGPL-2.1-or-later
// Synthetic MP4 only. Observe real encoder configuration and the saved track independently.
'use strict';
const assert=require('node:assert/strict');
const {execFileSync}=require('node:child_process');
const {readFileSync}=require('node:fs');
const {quick,external}=require('./encoder-panels.cjs');

require('./local-player.cjs')(async(page,file)=>{
    const source=file('source.mp4'), other=file('other.mp4');
    for(const path of [source,other]) execFileSync('ffmpeg',['-nostdin','-v','error','-n',
        '-f','lavfi','-i','testsrc2=size=320x192:rate=24:duration=2',
        '-f','lavfi','-i','sine=f=440:r=48000:d=2','-threads','1','-bf','0','-c:v','libx264','-pix_fmt','yuv420p',
        '-color_range','tv','-colorspace','bt709','-color_primaries','bt709','-color_trc','bt709','-c:a','aac',path]);
    const master=readFileSync(source);
    const q=id=>page.locator('#'+id), mode=q('out-mode'), rate=q('out-bitrate'), run=q('delivery-to-b');
    const ready=()=>q('encoder-preflight[data-state=ready]').waitFor({timeout:15000});
    const cbr=mode.locator('option[value=cbr]');
    const save=q('encoder-view').getByRole('button',{name:'Save MP4',exact:true});
    const names=()=>Promise.all(['a','b'].map(side=>q('name-'+side).textContent()));
    const open=async()=>{
        await q('options-open').click();
        for(const id of ['auto-preview','auto-audio','auto-vmaf','auto-mux','auto-ai']) {
            await q(id).uncheck();
            await q(id).dispatchEvent('change');
        }
        await q('options-close').click();
        await q('a').setInputFiles(source);
        await q('b').setInputFiles(other);
        await q('encoder-open').click();
        await ready();
        assert.equal(await mode.inputValue(),'vbr');
    };
    await page.evaluate(()=>{
        const support=VideoEncoder.isConfigSupported.bind(VideoEncoder);
        const configure=VideoEncoder.prototype.configure;
        window.settings=[];
        window.probes=[];
        window.ignore=false;
        VideoEncoder.prototype.configure=function(config) {
            settings.push([config.bitrate,config.bitrateMode??null]);
            return configure.call(this,config);
        };
        VideoEncoder.isConfigSupported=async config=>{
            const ignore=window.ignore;
            const result=await support(config);
            if(config.bitrateMode!=='constant') return result;
            probes.push(config.bitrate);
            if(config.bitrate===777000 && !window.hold)
                await new Promise(resolve=>{window.hold=resolve;});
            if(!ignore) return result;
            // Simulate a browser accepting a dictionary but dropping the new member.
            const copy={...config};
            delete copy.bitrateMode;
            return {supported:true,config:copy};
        };
    });
    await open();
    const before=await names();
    assert.deepEqual(before,['source.mp4','other.mp4']);
    await rate.fill('900');
    await ready();
    await page.waitForFunction(()=>!document.querySelector('#out-mode option[value=cbr]').disabled);
    await mode.selectOption('cbr');
    await ready();
    await q('delivery-to-b:enabled').waitFor();
    assert.match(await q('encoder-view').innerText(),/Constant video bitrate requested/);
    // Even after positive preflight, reject a missing echo on the actual encode.
    await page.evaluate(()=>{window.ignore=true;});
    await run.click();
    await q('encoder-view').getByText(/could not confirm a constant H.264/i).first().waitFor({timeout:15000});
    assert.deepEqual(await names(),before);
    assert.deepEqual(await page.evaluate(()=>settings),[]);
    await mode.selectOption('vbr');
    await ready();
    assert(await cbr.evaluate(o=>o.disabled));
    await external(page);
    assert(await cbr.evaluate(o=>!o.disabled));
    await mode.selectOption('cbr');
    assert.match(await q('delivery-command').inputValue(),/-minrate:v 900k.*-maxrate:v 900k.*nal-hrd=cbr/);
    await q('encoder-preflight[data-state=blocked]').waitFor();
    assert(await run.isDisabled());
    await mode.selectOption('vbr');
    await q('delivery-external').locator(':scope > summary').click();
    // VBR can already be ready while the queued details toggle still shows external options.
    await q('delivery-panel[data-local]').waitFor();
    await ready();
    assert(await cbr.evaluate(o=>o.disabled));
    // A late supported answer for a different bitrate must not unlock this mode.
    await page.evaluate(()=>{window.ignore=false;});
    await rate.fill('777');
    await page.waitForFunction(()=>!!window.hold);
    await page.evaluate(()=>{window.ignore=true;});
    await rate.fill('901');
    await ready();
    await page.waitForFunction(()=>probes.includes(901000));
    await page.evaluate(()=>hold());
    await page.evaluate(()=>new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve))));
    assert(await cbr.evaluate(o=>o.disabled));
    console.log('PASS missing echo held both decks, no fallback, external command preserved, stale probe ignored');
    await page.evaluate(()=>{window.ignore=false;});
    await rate.fill('900');
    await ready();
    await page.waitForFunction(()=>!document.querySelector('#out-mode option[value=cbr]').disabled);
    await mode.selectOption('cbr');
    await q('out-fps').selectOption('25');
    await ready();
    await run.click();
    await save.waitFor({timeout:18000});
    const [item]=await Promise.all([page.waitForEvent('download'),save.click()]);
    const output=file('actual.mp4');
    await item.saveAs(output);
    assert.deepEqual(await names(),['source.mp4',item.suggestedFilename()]);
    assert.deepEqual(await page.evaluate(()=>settings),[[900000,'constant']]);
    const inspect=stream=>JSON.parse(execFileSync('ffprobe',['-v','error','-select_streams',stream,
        '-show_data_hash','sha256','-count_frames','-show_entries','stream=codec_name,nb_read_frames,duration:packet=size,data_hash',
        '-of','json',output]));
    const {streams:[video],packets}=inspect('v');
    assert.equal(video.codec_name,'h264');
    assert.equal(+video.nb_read_frames,50);
    assert.equal(+video.duration,2);
    assert.equal(inspect('a').streams[0].codec_name,'aac');
    const measured=(packets.reduce((n,p)=>n+Number(p.size),0)*8/Number(video.duration)/1000).toFixed(1);
    const receipt=await page.locator('.encoder-check').last().textContent();
    assert.match(receipt,/900 kb\/s constant video/);
    assert.match(receipt,/WebCodecs constant request/);
    assert(receipt.includes(measured+' kb/s video average'),receipt);
    assert(readFileSync(source).equals(master));
    console.log('PASS saved A → B H.264 MP4 + AAC, 50 pictures at 25 fps, WebCodecs requested 900 kb/s constant, measured '+measured+' kb/s video average');
    await q('encoder-close').click();
    await q('encoder-open').click();
    await quick(page);
    await ready();
    await q('encoder-run').click();
    await save.waitFor({timeout:18000});
    assert.deepEqual((await page.evaluate(()=>settings)).at(-1),[4000000,null]);
    console.log('PASS Quick retained default bitrate and encoder mode');
},'empty');
