// Real moving card and transport. A sampled frame can be unpaired.
const assert=require('node:assert/strict');
const run=require('./browser.cjs');

run(async ({p,click,fixture})=>{
    const q=id=>p.locator('#'+id);
    const monitor=p.locator('.review');
    const pos=async (id='timeline')=>Number(await q(id).inputValue());
    const right=()=>p.keyboard.press('ArrowRight');
    assert.equal(await q('next').textContent(),'+1 pair');
    await click('rewind');
    assert.equal(await pos(),1);
    await monitor.focus();
    await right();
    assert.equal(await pos(),2);
    await q('prev').focus();
    await p.keyboard.press('ArrowLeft');
    assert.equal(await pos(),1);
    await right(); // focus stays in the monitor at the first pair
    assert.equal(await pos(),2);
    await p.keyboard.press('Shift+ArrowRight');
    assert.equal(await pos(),2);
    await q('split').focus();
    const wipe=await pos('split');
    await right();
    assert.equal(await pos('split'),wipe+1);
    assert.equal(await pos(),2);
    await q('timeline').focus();
    await right();
    assert.equal(await pos(),3,'slider gets its native step only');
    await q('show-gaps').check();
    assert.equal(await q('prev').textContent(),'−1 frame');
    assert.match(await q('next').getAttribute('aria-label'),/sampled preview frame/);
    await click('jump');
    const gap=await pos('review-timeline');
    assert.match(await q('position').textContent(),/Unpaired/);
    await click('next');
    assert.equal(await pos('review-timeline'),gap+1);
    await click('prev');
    assert.equal(await pos('review-timeline'),gap);
    // Run both actions in one event turn so the playback clock cannot advance.
    const paused=await p.evaluate(()=>{
        document.querySelector('#play').click();
        document.querySelector('#next').click();
        return document.querySelector('#play').getAttribute('aria-pressed');
    });
    assert.equal(paused,'false');
    assert.equal(await pos('review-timeline'),gap+1);
    for(const width of [1400,390,320]){
        await p.setViewportSize({width,height:844});
        assert(await p.locator('.scrub').evaluate(bar=>[bar,...bar.querySelectorAll('button')]
            .every(el=>el.scrollWidth<=el.clientWidth+1)), 'scrub fits '+width);
    }
    await click('clear');
    await q('a').setInputFiles(fixture('a.mp4'));
    await click('watch');
    await q('cue-now').waitFor();
    assert.equal(await q('next').textContent(),'+1 s');
    await q('rewind').evaluate(el=>el.click());
    await click('next');
    assert.equal(await pos(),1000);
    console.log('PASS monitor stepping, gap review, pause, range keys, responsive sizing and source seconds');
});
