// SPDX-License-Identifier: LGPL-2.1-or-later
const assert=require('node:assert/strict');
const {join}=require('node:path');
require('./local-player.cjs')(async page=>{
    const q=id=>page.locator('#graphs-'+id);
    const shot=async name=>{
        if (process.env.GRAPH_SHOTS) await page.screenshot({path:join(process.env.GRAPH_SHOTS,name+'.png')});
    };
    await require('./test-card.cjs')(page);
    await q('open').click();
    assert.match(await q('clock').textContent(),/A 1.250000 s +B 1.125000 s/);
    assert.equal(await q('picture').textContent(),'Pair 10 / 23');
    assert.match(await q('summary').textContent(),/23\/24 A readings · 23\/23 B/);
    assert.equal(await q('a').getAttribute('aria-label'),'A 1.250000 s');
    await q('position').press('ArrowLeft');
    assert.equal(await q('picture').textContent(),'Unpaired · A');
    assert.equal(await q('b').getAttribute('aria-label'),'B No preview picture');
    assert.match(await q('plots').innerText(),/No reading/);
    await q('next').click();
    await q('in').click();
    await q('second').selectOption('B · Mean luma');
    assert.match(await q('fit').textContent(),/2×/);
    await q('range').locator('summary').click();
    await q('start').click();
    await q('next').click();
    await q('end').click();
    await q('low').fill('65');
    assert.match(await q('summary').textContent(),/2\/2 A readings · 2 outside · 0.125 s/);
    await q('high').fill('50');
    assert.match(await q('summary').textContent(),/Check limits/);
    await q('high').fill('');
    await q('metric').selectOption('A · Mean luma');
    assert.equal(await q('low').inputValue(),'');
    await q('metric').selectOption('A · Hash distance');
    assert.equal(await q('low').inputValue(),'65');
    assert.match(await q('fit').textContent(),/2×/);
    for (const [width,height] of [[1440,960],[1024,768],[768,1024],[390,844],[320,568]]) {
        await page.setViewportSize({width,height});
        await page.evaluate(()=>new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve))));
        assert(await q('view').evaluate(el=>el.clientWidth+1>=el.scrollWidth),'Overflow at '+width);
        const small=await q('view').evaluate(el=>[...el.querySelectorAll('button,select')]
            .filter(x=>x.getBoundingClientRect().height<44).map(x=>[x.id,x.getBoundingClientRect().height]));
        assert.deepEqual(small,[],'Tap targets at '+width+' '+JSON.stringify(small));
        await q('view').evaluate(el=>{el.scrollTop=0;});
        await shot(String(width));
    }
    await q('reset').click();
    const gap=q('jump').locator('option').filter({hasText:'Unpaired A 10'});
    await q('jump').selectOption(await gap.getAttribute('value'));
    assert.match(await q('clock').textContent(),/A 1.125000 s +B —/);
    await q('next').click();
    await q('close').click();
    await page.locator('#gap-info summary').click();
    await page.locator('#gaps button').click();
    assert.match(await q('clock').textContent(),/A 1.125000 s +B —/);
    await q('next').click();
    assert.equal(await q('picture').textContent(),'Pair 10 / 23');
    console.log('PASS source thumbnails, gap and report links, zoom, limits and narrow layouts.');
},'empty');
