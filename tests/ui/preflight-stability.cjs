// SPDX-License-Identifier: LGPL-2.1-or-later
// Run with Node and repeat with VIDEOBENCH_WEBKIT=1. No transport kit required.
'use strict';
const assert=require('node:assert/strict');
const {quick}=require('./encoder-panels.cjs');
const {execFileSync}=require('node:child_process');
const {readFileSync}=require('node:fs');
const {join}=require('node:path');

require('./local-player.cjs')(async(page,fixture)=>{
    const q=id=>page.locator('#'+id);
    const file=fixture('source.mp4');
    execFileSync('ffmpeg',['-v','error','-nostdin','-n',
        '-f','lavfi','-i','testsrc2=size=1920x1080:rate=24:duration=0.5',
        '-f','lavfi','-i','sine=frequency=440:sample_rate=44100:duration=0.5',
        '-c:v','libx264','-threads:v','2','-pix_fmt','yuv420p','-bf','0','-preset','veryfast',
        '-color_range','tv','-colorspace','bt709','-color_primaries','bt709','-color_trc','bt709',
        '-c:a','aac','-ac','2',file]);
    const buffer=readFileSync(file);
    await q('options-open').click();
    for(const id of ['auto-preview','auto-vmaf','auto-audio','auto-mux','auto-ai']) await q(id).uncheck();
    await q('options-close').click();
    console.log('Browser',page.context().browser().version(),'· controlled AVC capability responses');
    // Exercise the same layout even on hosts without an AVC codec. The player
    // still parses the MP4. See record-preflight.cjs for real capability checks.
    await page.evaluate(()=>{
        for(const name of ['VideoDecoder','VideoEncoder','EncodedVideoChunk','VideoFrame'])
            window[name]??=class { constructor(){throw Error('Unexpected '+name+' during preflight');} };
        VideoDecoder.isConfigSupported=async config=>({supported:config.codec.startsWith('avc1.'),config});
    });
    const target=q('delivery-mode'),status=q('encoder-preflight');
    const check=async(state,label)=>{
        await q('encoder-preflight[data-state='+state+']').filter({hasText:label}).waitFor();
        assert.equal(await q('encoder-run').isDisabled(),state!=='ready');
        assert.equal(await status.getAttribute('role'),'status');
        assert(await q('encoder-view').evaluate(dialog=>{
            const bottom=dialog.getBoundingClientRect().bottom;
            const top=dialog.querySelector('.vm-actions').getBoundingClientRect().bottom;
            return dialog.scrollWidth<=dialog.clientWidth+1 &&
                ['#encoder-preflight','#quick-panel .encoder-path'].every(selector=>{
                    const el=dialog.querySelector(selector), rect=el.getBoundingClientRect();
                    return rect.height>0 && rect.top>=top-1 && rect.bottom<=bottom+1 &&
                        el.clientWidth>=el.scrollWidth-1 && el.clientHeight>=el.scrollHeight-1;
                });
        }),'Show both messages without cropping or horizontal scrolling');
    };
    // The short window pins the dialog at its height limit, just like expanded notices.
    for(const [width,height] of [[390,680],[390,844],[320,750],[1024,900]]) {
        await page.setViewportSize({width,height});
        for(const blocked of [false,true]) for(const keyboard of [false,true]){
            // Release the query only after pointer down or keyboard focus.
            await page.evaluate(deny=>{
                const probe=window.encoderProbe={pending:false};
                const gate=new Promise(resolve=>probe.finish=resolve);
                VideoEncoder.isConfigSupported=async config=>{
                    probe.pending=true;
                    await gate;
                    return {supported:!deny && config.codec.startsWith('avc1.'),config};
                };
            },blocked);
            const name=[width+'x'+height,blocked?'blocked':'ready',keyboard?'keyboard':'pointer'].join('-');
            await q('a').setInputFiles({name:name+'.mp4',mimeType:'video/mp4',buffer});
            await q('encoder-open').click();
            await quick(page);
            // Quick opens size and audio for editing. Collapse before checking
            // the compact profile and its Advanced target at short heights.
            const size=q('encoder-help');
            if (await size.evaluate(el=>el.open)) await size.locator('summary').click();
            await page.waitForFunction(()=>window.encoderProbe.pending);
            await check('checking',/Checking A/);
            if(process.env.EVID && !keyboard && !blocked)
                await page.screenshot({path:join(process.env.EVID,width+'x'+height+'-checking.png')});
            if(keyboard){
                await q('encoder-plan').focus();
                await page.keyboard.press('Tab');
                assert(await target.evaluate(el=>document.activeElement===el),'Tab to Advanced');
            }
            await target.scrollIntoViewIfNeeded();
            const before=await target.boundingBox();
            const x=before.x+before.width/2,y=before.y+before.height/2;
            const onTarget=()=>target.evaluate((el,[x,y])=>document.elementFromPoint(x,y)===el,[x,y]);
            assert(await onTarget(),name+' before');
            if(!keyboard){
                await page.mouse.move(x,y);
                await page.mouse.down();
            }
            await page.evaluate(()=>window.encoderProbe.finish());
            if(blocked){
                await check('blocked',/No H.264 encoder.*lower bitrate/);
                assert(await q('encoder-recover').isVisible());
            } else await check('ready',/H.264 encoder supports 1920 × 1080/);
            const after=await target.boundingBox();
            console.log(name, before.y, after.y, await status.innerText());
            if(process.env.EVID) await page.screenshot({path:join(process.env.EVID,name+'.png')});
            assert(Math.abs(before.y-after.y)<=1,name+' disclosure moved');
            assert(await onTarget(),name+' after');
            if(keyboard){
                assert(await target.evaluate(el=>document.activeElement===el),'Focus lost');
                await page.keyboard.press('Enter');
            } else await page.mouse.up();
            await q('delivery-options[open]').waitFor();
            await q('delivery-preset').selectOption({label:'MPEG-TS · H.264 · 1080p · AAC'});
            assert.equal(await q('delivery-preset').inputValue(),'15');
            await q('encoder-close').click();
        }
    }
    console.log('PASS Advanced target, keyboard focus, text fit and preset after pending checks');
},'empty');
