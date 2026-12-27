// SPDX-License-Identifier: LGPL-2.1-or-later
// One generated clip in the full-window monitor used by the iOS app.
const assert=require('node:assert/strict');
const {execFileSync}=require('node:child_process');
require('./local-player.cjs')(async(page,file)=>{
    const q=id=>page.locator('#'+id);
    const portrait={width:390,height:844}, landscape={width:844,height:390};
    await page.setViewportSize(portrait);
    await page.evaluate(()=>{
        for(const key of ['fullscreenEnabled','webkitFullscreenEnabled'])
            Object.defineProperty(document,key,{value:false,configurable:true});
    });
    await q('options-open').click();
    for(const id of ['auto-preview','auto-audio','auto-vmaf'])await q(id).uncheck();
    await q('options-close').click();
    await q('a').setInputFiles(file('a.mp4'));
    await q('play-a').click();
    await page.waitForFunction(()=>document.querySelector('#originals video')?.currentTime>0);
    await q('play').click();
    const video=await page.locator('#originals video').elementHandle();
    const time=await video.evaluate(v=>v.currentTime);
    await q('monitor-full').click();
    assert.equal(await page.locator('.review').getAttribute('data-view'),'full');
    await page.setViewportSize(landscape);
    await page.locator('.monitor-close').click();
    async function back(key){
        await page.evaluate(()=>new Promise(done=>requestAnimationFrame(()=>requestAnimationFrame(()=>done()))));
        assert.equal(await page.locator('.review').getAttribute('data-view'),null);
        assert(await q(key).evaluate(b=>b===document.activeElement));
        assert(await q('play-a').evaluate(b=>!b.closest('[inert]')));
        const {height}=page.viewportSize();
        for(const id of ['stage','play']){
            const box=await q(id).boundingBox();
            assert(box && box.y>=-1 && box.y+box.height<=height+1,id+' outside the bench '+JSON.stringify(box));
        }
        // Sample the composited picture, not just the decoder's readyState.
        const clip=await q('stage').boundingBox();
        const input=await page.screenshot({clip});
        const pixels=execFileSync('ffmpeg',['-nostdin','-v','error','-i','pipe:0','-vf','scale=16:9',
            '-pix_fmt','rgb24','-f','rawvideo','pipe:1'],{input});
        assert(pixels.filter(v=>v>128).length>50,'The generated test card should still be visible');
    }
    await back('monitor-full');
    assert(await video.evaluate(v=>v===document.querySelector('#originals video') && v.paused));
    assert.equal(await video.evaluate(v=>v.currentTime),time);
    await q('play').click();
    await page.waitForFunction(t=>document.querySelector('#originals video').currentTime>t,time);
    await q('play').click();

    // A paused canvas has no playback loop to repair a lost backing store.
    await q('inspect').click();
    await q('results').waitFor({timeout:30000});
    await q('enlarge').click();
    await q('enlarge').click();
    await page.setViewportSize(portrait);
    const image=()=>q('image').evaluate(c=>c.toDataURL());
    const before=await image();
    await q('image').evaluate(c=>c.getContext('2d').clearRect(0,0,c.width,c.height));
    assert(before!==await image());
    await q('enlarge').click();
    await back('enlarge');
    assert(before===await image(),'Restore the same paused sample');
    console.log('PASS in-place fullscreen return, rotation, original playback and paused preview');
},'video');
