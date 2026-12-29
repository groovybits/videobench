// The receipt mirrors the deck controls, including after ejecting a clip.
const assert = require('node:assert/strict');
require('./local-player.cjs')(async(page, fixture) => {
    const q=id=>page.locator('#'+id);
    const check=async (a,b,action)=>{
        assert.equal(await q('ready-a').innerText(),a);
        assert.equal(await q('ready-b').innerText(),b);
        assert.equal(await q('report-action').innerText(),action);
        assert(await q('report-action').isVisible());
        assert(await page.evaluate(()=>document.documentElement.scrollWidth<=window.innerWidth+1));
    };
    await q('report-action').waitFor();
    for(const [width,height] of [[375,812],[1280,800],[1440,900]]) {
        await page.setViewportSize({width,height});
        await check('Add reference','Add encode','Choose reference');
        assert.equal(await page.locator('#show-tapes:visible').count(),1);
        const [tapes,signals,a,b]=await Promise.all(
            ['#show-tapes','#show-signals','.deck-a','.deck-b']
                .map(selector=>page.locator(selector).boundingBox()));
        assert(tapes.width>0 && tapes.y+tapes.height<=Math.min(a.y,b.y)+1);
        assert(tapes.x+tapes.width<=signals.x && Math.abs(tapes.y-signals.y)<1 && Math.abs(tapes.width-signals.width)<1);
        await q('show-signals').click();
        await page.waitForFunction(()=>document.querySelectorAll('#signal-grid canvas[data-ready]').length===
            document.querySelector('#demo-kind').options.length);
        assert(await q('signal-grid').evaluate(grid=>{
            const frames=[...grid.querySelectorAll('canvas')].map(c=>c.toDataURL());
            return new Set(frames).size===document.querySelector('#demo-kind').options.length && grid.scrollWidth<=grid.clientWidth+1;
        }));
        const first=page.locator('#signal-grid button:visible').first();
        await first.focus();
        await page.keyboard.press('ArrowDown');
        assert.equal(await page.evaluate(()=>document.activeElement.value),width===375?'scale':'card');
        await page.locator('#signal-grid button[value=mpts]').click();
        assert.equal(await q('demo-kind').inputValue(),'mpts');
        assert(await q('demo-mpts').isVisible());
        assert(await q('demo-mpts').evaluate(b=>b.getBoundingClientRect().top>=
            document.querySelector('#tape-window').getBoundingClientRect().top));
        await page.locator('#signal-filters [value=ts]').click();
        await first.focus();
        await page.keyboard.press('End');
        assert.equal(await page.evaluate(()=>document.activeElement.value),'captions');
        await page.keyboard.press('Home');
        assert.equal(await page.evaluate(()=>document.activeElement.value),'spts');
        await page.keyboard.press('ArrowRight');
        await page.keyboard.press('Enter');
        assert.equal(await page.evaluate(()=>document.activeElement.id),'demo-mpts');
        await q('demo-kind').selectOption('card');
        assert.equal(await page.locator('#signal-grid [aria-pressed=true]').getAttribute('value'),'card');
        await q('close-tapes').click();
        await q('show-tapes').click();
        assert(await q('my-library').isVisible() && await q('demo-kind').isHidden());
        await q('close-tapes').click();
        await check('Add reference','Add encode','Choose reference');
        for (const side of ['a','b']) {
            const tag=side.toUpperCase(), deck=page.locator('.deck-'+side);
            const encode=deck.getByRole('button',{name:'Encode from '+tag,exact:true});
            const inspect=deck.getByRole('button',{name:'Analyze '+tag,exact:true});
            assert.equal((await encode.textContent()).trim(),'ENC');
            assert.equal((await inspect.textContent()).trim(),'Analyze');
            assert(await encode.isEnabled() && await inspect.isDisabled());
            await encode.focus();
            await page.keyboard.press('Enter');
            await q('encoder-view').waitFor();
            assert.equal(await q('encoder-from').inputValue(),side);
            assert.equal(await q('encoder-to').inputValue(),side==='a'?'b':'a');
            await q('encoder-close').click();
        }
        assert(await q('watch').isDisabled());
        assert(await q('compare').isDisabled());
        assert.equal(await q('compare').innerText(),'Compare A/B');
        assert.equal((await q('camera-record').textContent()).trim(),'Record');
        assert.equal(await page.locator('.rack [aria-controls="vmaf-view"]').count(),0);
        assert.equal(await page.locator('#options-open svg').count(),1);
        assert.equal(await page.locator('.instrument-label button').count(),1);
        assert(await q('graphs-open').isDisabled());
        assert.equal(await page.getByRole('button',{name:'Run demo'}).count(),0);
        assert(await page.locator('.title-strip').evaluateAll(labels=>labels.every(el=>el.scrollWidth<=el.clientWidth+1)));
        const [chooser]=await Promise.all([page.waitForEvent('filechooser'),q('report-action').click()]);
        assert.equal(await chooser.element().getAttribute('id'),'a');
        await chooser.setFiles(fixture('sound-a.mp4'));
        await check('File loaded','Add encode','Analyze');
        await q('b').setInputFiles(fixture('sound-b.mp4'));
        await check('File loaded','File loaded','Compare A/B');
        await q('eject-a').click();
        await check('Add reference','File loaded','Analyze');
        await q('deck-more').locator('summary').click(); await q('clear').click();
    }
    await q('a').setInputFiles(fixture('sound-a.mp4'));
    await q('b').setInputFiles(fixture('sound-b.mp4'));
    await q('report-action').click();
    await q('results').waitFor({timeout:30000});
    assert.equal(await q('count').textContent(),'47',await q('status').innerText());
    assert(!await q('report-action').isVisible());
    console.log('Deck prompts, mobile and laptop layout, eject and compare passed.');
});
