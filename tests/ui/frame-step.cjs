// Real moving card and transport. A sampled frame can be unpaired.
const assert=require('node:assert/strict');
const run=require('./browser.cjs');

run(async ({p,click,fixture})=>{
    const q=id=>p.locator('#'+id);
    const monitor=p.locator('.review');
    const pos=async (id='timeline')=>Number(await q(id).inputValue());
    const right=()=>p.keyboard.press('ArrowRight');
    await p.evaluate(()=>{
        Object.defineProperty(document,'fullscreenEnabled',{value:false,configurable:true});
        Object.defineProperty(document,'webkitFullscreenEnabled',{value:false,configurable:true});
    });
    await click('monitor-full');
    assert.equal(await monitor.getAttribute('data-view'),'full');
    await monitor.focus();
    for(const [key,id] of [['1','a'],['2','b'],['d','delta'],['w','wipe']]){
        await p.keyboard.press(key);
        assert.equal(await q('mode-'+id).getAttribute('aria-pressed'),'true');
        for(const deck of ['a','b'])assert.equal(await q('sound-'+deck).getAttribute('aria-pressed'),'false');
    }
    await p.keyboard.press('h');
    assert.equal(await monitor.evaluate(n=>n.classList.contains('quiet')),true);
    await p.keyboard.press('h');
    assert.equal(await monitor.evaluate(n=>n.classList.contains('quiet')),false);
    await p.keyboard.press('k');
    assert.equal(await q('play').getAttribute('aria-pressed'),'true');
    await p.keyboard.press('Space');
    assert.equal(await q('play').getAttribute('aria-pressed'),'false');
    await p.keyboard.press('f');
    assert.equal(await monitor.getAttribute('data-view'),null);
    await q('rewind').evaluate(b=>b.click());
    await monitor.focus();
    await p.keyboard.press('f');
    assert.equal(await monitor.getAttribute('data-view'),'full');
    await p.keyboard.press('.');
    assert.equal(await pos(),2);
    await p.keyboard.press(',');
    assert.equal(await pos(),1);
    await p.keyboard.press('Escape');
    assert.equal(await monitor.getAttribute('data-view'),null);
    assert.equal(await q('next').textContent(),'+1 pair');
    await click('next');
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
    await click('monitor-full');
    // The demo contains a single skipped picture. Both directions wrap to it.
    for(const [id,step] of [['gap-next','prev'],['gap-prev','next']]){
        await click(step);
        assert.notEqual(await pos('review-timeline'),gap);
        await click(id);
        assert.equal(await pos('review-timeline'),gap);
    }
    await monitor.focus();
    for(const [key,step] of [[']','ArrowLeft'],['[','ArrowRight']]){
        await p.keyboard.press(step);
        assert.notEqual(await pos('review-timeline'),gap);
        await p.keyboard.press(key);
        assert.equal(await pos('review-timeline'),gap);
    }
    await p.keyboard.press('Escape');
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
    await click('play-a');
    await p.locator('#originals video').first().waitFor();
    assert.equal(await q('next').textContent(),'+1 s');
    await q('rewind').evaluate(el=>el.click());
    await click('next');
    assert.equal(await pos(),1000);
    console.log('PASS monitor stepping, gap review, pause, range keys, responsive sizing and source seconds');
});
