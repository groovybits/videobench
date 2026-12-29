// Local movie controls only. No preview, scoring or network sources.
const assert=require('node:assert/strict');
const {execFileSync}=require('node:child_process');

require('./browser.cjs')(async ({p,click,done,fixture,requests,text})=>{
    const clip=fixture('moving.mp4');
    execFileSync('ffmpeg',['-nostdin','-v','error','-n','-f','lavfi','-i',
        'testsrc2=size=320x180:rate=30:duration=6','-an','-c:v','libx264',
        '-threads','2','-pix_fmt','yuv420p','-movflags','+faststart',clip]);
    await p.setViewportSize({width:402,height:778});
    await p.evaluate(()=>{
        for(const id of ['auto-preview','auto-audio','auto-vmaf','auto-mux','auto-ai']) {
            const box=document.getElementById(id);
            box.checked=false;
            box.dispatchEvent(new Event('change',{bubbles:true}));
        }
    });
    const q=id=>p.locator('#'+id);
    const videos=p.locator('#originals video');
    const moving=async (key,target)=>{
        await click(key);
        await done();
        await p.waitForFunction(()=>document.querySelector('#timeline').valueAsNumber>=300 &&
            document.querySelector('#play').getAttribute('aria-pressed')==='true' &&
            !document.querySelector('#originals video')?.paused);
        assert((await text('status')).startsWith('Playing '+target+'.'),await text('status'));
    };
    async function paused(target) {
        assert.equal(await text('status'),'Paused '+target+'.');
        assert.equal(await q('play').getAttribute('aria-pressed'),'false');
        assert(await videos.evaluateAll(vs=>vs.length>0 && vs.every(v=>v.paused)));
    }
    async function clock(start) {
        const time=await videos.first().evaluate(v=>v.currentTime);
        const ms=Number(await q('timeline').inputValue());
        assert(Math.abs(ms-(time-start)*1000)<=1,'Elapsed '+ms+' ms at source time '+time);
        assert.equal(await q('timeline').getAttribute('aria-valuetext'),(ms/1000).toFixed(3)+' seconds');
        return ms;
    }

    await q('a').setInputFiles(clip);
    await moving('play-a','deck A');
    await click('play-a');
    await paused('deck A');
    assert.equal(await text('play-a'),'Play A');
    const elapsed=await clock(0);
    await p.evaluate(()=>new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(()=>resolve()))));
    await paused('deck A');
    assert.equal(await clock(0),elapsed);

    await moving('watch','deck A');
    // A resumed element can report playing before its media clock advances.
    await p.waitForFunction(ms=>document.querySelector('#timeline').valueAsNumber>ms+100,elapsed);
    await click('play');
    await paused('deck A');
    await clock(0);

    // The timeline's capture listener stops playback before the seek handler.
    // A final clock refresh must never overwrite the operator's requested seek.
    await moving('play','deck A');
    await q('timeline').evaluate(slider=>{
        slider.value='2000';
        slider.dispatchEvent(new Event('input',{bubbles:true}));
    });
    await paused('deck A');
    assert.equal(await q('timeline').inputValue(),'2000');
    await p.waitForFunction(()=>!document.querySelector('#originals video').seeking);
    await clock(0);

    // A newer validation warning has priority over the pause message.
    await moving('play-a','deck A');
    await q('feed-a').locator('summary').click();
    await click('load-a');
    const warning=await text('status');
    assert.match(warning,/HTTPS/);
    await click('play-a');
    assert.equal(await text('status'),warning);
    assert(await videos.first().evaluate(v=>v.paused));
    await q('feed-a').locator('summary').click();

    await p.setViewportSize({width:820,height:1128});
    await q('b').setInputFiles(clip);
    await q('start-b').fill('0.750');
    await moving('play-b','deck B');
    await click('play-b');
    await paused('deck B');
    await clock(.75);
    await moving('watch','both decks');
    await click('watch');
    await paused('both decks');
    assert.equal(await videos.count(),2);
    assert(await q('results').isHidden());
    assert.equal(await text('count'),'');
    assert.deepEqual(requests,[]);
    console.log('PASS local pause, resume, scrub, warning, offset and both decks');
},{reels:true});
