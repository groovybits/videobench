// A single local movie should produce a report without a separate action.
const assert=require('node:assert/strict');
const {execFileSync}=require('node:child_process');
require('./local-player.cjs')(async(p,file)=>{
    const q=id=>p.locator('#'+id);
    await p.setViewportSize({width:390,height:844});
    await q('options-open').click();
    assert(await q('auto-preview').isChecked());
    for(const id of ['auto-vmaf','auto-audio','auto-mux','auto-ai'])await q(id).uncheck();
    await q('options-close').click();
    const clip=file('test.mp4');
    execFileSync('ffmpeg',['-v','error','-nostdin','-n','-f','lavfi','-i',
        'testsrc2=size=320x180:rate=24:duration=2','-an','-threads','1','-c:v','libx264','-preset','ultrafast',clip]);
    for(const side of ['a','b']){
        assert(await q(side==='a'?'eject-b':'eject-a').isDisabled());
        await q(side).setInputFiles(clip);
        if(side==='a'){
            await q('studio-about').click();
            // Stay on the info sheet beyond the delayed preview start.
            await p.waitForTimeout(1100);
            assert(await q('results').isHidden());
            await q('studio-close').click();
        }
        await q('results').waitFor({timeout:16000});
        for(const id of ['compare','inspect','inspect-a','inspect-b','report-action','watch'])
            assert(!await q(id).isVisible(),id);
        assert(await q('play').isVisible());
        assert.equal(await q('play').getAttribute('aria-pressed'),'false');
        const row=await q('play-'+side).locator('..').locator('button:visible').evaluateAll(nodes=>nodes.map(n=>n.id));
        assert.deepEqual(row,[side==='a'?'encoder-open':'encoder-open-b','play-'+side]);
        const detail=await q('status').innerText();
        console.log('Solo',side,detail.slice(0,125),row);
        if(process.env.MONITOR_SHOTS){
            await p.locator('.rack').screenshot({path:process.env.MONITOR_SHOTS+'/decks-'+side+'.png'});
            await p.locator('.review').screenshot({path:process.env.MONITOR_SHOTS+'/solo-'+side+'.png'});
        }
        if(side==='b'){
            const count=async()=>Number((await q('position').innerText()).split('/').at(-1));
            const full=await count();
            await q('span').fill('1');
            await q('span').press('Tab');
            await q('results').waitFor({timeout:20000});
            const shortened=await count();
            console.log('Reading range',full,'to',shortened);
            assert(shortened>0 && shortened<full);
            assert.equal(await q('play').getAttribute('aria-pressed'),'false');
        }
        await q('clear').click();
        assert(await q('results').isHidden());
    }
},'empty');
