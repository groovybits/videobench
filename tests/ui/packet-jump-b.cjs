// SPDX-License-Identifier: LGPL-2.1-or-later
// Browser-encoded original TS B: packet share navigation uses its verified clock.
// Run from the repository root: node tests/ui/packet-jump-b.cjs /path/to/transport.wasm
'use strict';
const assert=require('node:assert/strict');
const {execFileSync}=require('node:child_process');
const {resolve}=require('node:path');
const {advanced}=require('./encoder-panels.cjs');
assert(process.argv[2],'Supply the pinned transport.wasm');

require('./local-player.cjs')(async(page,fixture)=>{
    const q=id=>page.locator('#'+id);
    const source=fixture('source.mp4');
    execFileSync('ffmpeg',['-nostdin','-v','error','-xerror','-n',
        '-f','lavfi','-i','testsrc2=size=1920x1080:rate=24:duration=2',
        '-f','lavfi','-i','sine=frequency=440:sample_rate=48000:duration=2',
        '-vf','scale=in_color_matrix=bt601:out_color_matrix=bt709:in_range=tv:out_range=tv',
        '-color_range','tv','-colorspace','bt709','-color_primaries','bt709','-color_trc','bt709',
        '-c:v','libx264','-threads:v','2','-preset','veryfast','-pix_fmt','yuv420p',
        '-bf','0','-g','24','-c:a','aac','-ac','2','-b:a','192k',source],{timeout:30000});
    await q('options-open').click();
    for(const id of ['auto-preview','auto-vmaf','auto-audio','auto-mux','auto-ai']) await q(id).uncheck();
    await q('options-close').click();
    await q('a').setInputFiles(source);
    await q('encoder-open').click();
    await advanced(page);
    await q('delivery-preset').selectOption({label:'MPEG-TS · H.264 · 1080p · AAC'});
    if(process.env.VIDEOBENCH_TS_FPS==='25') await q('out-fps').selectOption('25');
    await q('delivery-to-b:enabled').waitFor({timeout:30000});
    await q('delivery-to-b').click();
    await q('encoder-stop').waitFor({state:'hidden',timeout:90000});
    await q('encoder-view').getByRole('button',{name:'Save TS',exact:true}).waitFor({timeout:15000});
    await q('encoder-close').click();
    await page.waitForFunction(()=>document.querySelector('#name-b').title==='Program 101 · Video PID 256' &&
        !document.querySelector('#play-b').disabled,null,{timeout:30000});
    await q('compare').click();
    await q('results').waitFor({timeout:90000});
    assert(Number(await q('count').innerText())>1,'Need multiple matched pairs');

    // Turning on the analyzer scans the retained original B, not a new picker File.
    await q('options-open').click();
    await q('auto-mux').check();
    await q('options-close').click();
    await q('tab-ts').click();
    assert.equal(await q('ts-side-b').getAttribute('aria-pressed'),'true');
    await q('ts-readings').waitFor({state:'visible',timeout:30000});
    await q('ts-picture-map').filter({hasText:/B · Program 101 · Video PID 256(?: · Audio PID 257)? · [1-9]\d*\/\d+ samples located/}).waitFor({timeout:6000});
    const frames=process.env.VIDEOBENCH_TS_FPS==='25'?50:48;
    assert((await q('ts-picture-map').textContent()).includes(frames+'/'+frames+' samples located'));
    await q('ts-tab-pids').click();
    await q('ts-stream').selectOption('256');
    const canvas=q('ts-traffic'), position=()=>q('position').innerText();
    assert.equal(await canvas.locator('button').count(),0);
    await canvas.scrollIntoViewIfNeeded();
    const box=await canvas.boundingBox();
    assert(box && box.width>0);
    const before=await position();
    let found=null;
    for(let bin=0;bin<96;bin++) {
        const x=(bin+.5)*box.width/96;
        await page.mouse.move(box.x+x,box.y+box.height/2);
        const title=await canvas.getAttribute('title');
        const pair=/Seek pair (\d+)/.exec(title || '');
        if(pair && !before.match(new RegExp('\\bPair '+pair[1]+'\\b'))) {found={x,pair:Number(pair[1])};break;}
    }
    assert(found,'A different mapped pair must be available on the packet plot');
    await canvas.click({position:{x:found.x,y:box.height/2}});
    await page.waitForFunction(n=>Number(/Pair (\d+)/.exec(document.querySelector('#position').textContent)?.[1])===n,found.pair);
    assert.notEqual(await position(),before);

    // A different PID must not reuse the video mapping at the same location.
    await q('ts-stream').selectOption('257');
    const selected=await position();
    await canvas.click({position:{x:found.x,y:box.height/2}});
    assert.equal(await position(),selected,'Audio PID must not seek a stale video pair');
    // Replacing B invalidates the comparison and its packet map.
    await q('b').setInputFiles(source);
    await q('ts-tab-pids').click();
    assert(await q('ts-picture-map').isHidden());
    await canvas.waitFor({state:'hidden'});
    console.log('PASS TS B packet jump from',before,'to pair',found.pair,'with',frames,'mapped pictures and stale selection invalidation');
},'empty',null,resolve(process.argv[2]));
