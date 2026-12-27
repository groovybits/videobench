// SPDX-License-Identifier: LGPL-2.1-or-later
// Use a temporary shelf and generated files. Restore a fixed review without running analysis.
const assert=require('node:assert/strict');
require('./local-player.cjs')(async(page,file)=>{
    const q=id=>page.locator('#'+id);
    const click=id=>q(id).click();
    const rows=q('local-tapes').locator('article');
    const message=text=>q('tape-message').filter({hasText:text}).waitFor();
    const save=async name=>{
        await q('tape-title').fill(name);
        await click('save-tape');
    };
    await click('options-open');
    await q('auto-preview').uncheck();
    await click('options-close');
    for (const side of ['a','b']) await q(side).setInputFiles(file(side+'.mp4'));
    await q('start-a').fill('0.25');
    await q('start-b').fill('0.5');
    await q('span').fill('1.125');
    await click('show-tapes');
    await q('local-tapes').getByText('No tapes saved yet.').waitFor();
    assert(await q('recent-tapes').isHidden());

    // A rejected write must keep the title for retry, without a success notice.
    await page.evaluate(()=>{
        const store=IDBObjectStore.prototype, add=store.add;
        store.add=function(...args) {
            if (this.name!=='media') return add.apply(this,args);
            store.add=add;
            throw new DOMException('Test quota','QuotaExceededError');
        };
    });
    await save('First');
    await message('Browser storage is full');
    assert.equal(await q('tape-title').inputValue(),'First');
    assert.equal(await rows.count(),0);
    await click('save-tape');
    await message('Saved “First” in this browser. Find it under Recent tapes.');
    assert.equal(await rows.count(),1);
    assert(await rows.first().evaluate(row=>row.classList.contains('selected')));

    // A failed listing after a successful write must not invite a duplicate.
    await page.evaluate(()=>{
        const store=IDBObjectStore.prototype, getAll=store.getAll;
        store.getAll=function(...args) {
            if (this.name!=='cards') return getAll.apply(this,args);
            store.getAll=getAll;
            throw new DOMException('Test read','UnknownError');
        };
    });
    await save('Review');
    await message('Saved “Review” in this browser. Could not confirm the listing.');
    assert.equal(await q('tape-title').inputValue(),'');
    assert(await q('recent-tapes').isHidden());
    await click('close-tapes');

    // Attach a synthetic archived review to the newly saved files. There are
    // no live votes or running measurements to supply the restored values.
    await page.evaluate(async()=>{
        const {comparisonKey,loadTapeMedia,tapeTransaction}=await import('./result-store.js');
        const cards=await tapeTransaction('readonly',store=>store.getAll());
        const card=cards.find(c=>c.title==='Review');
        const media=await loadTapeMedia(card.id);
        card.previewKey=await comparisonKey(media,{starts:{a:250000,b:500000},span:1.125,avc:false});
        card.report={format:'groovy-preview/1',samples:[2,2],sampleTimesUs:[[250000,375000],[500000,625000]],
            pairs:[[0,0,250000,500000,0,0],[1,1,375000,625000,1,4]],
            skipped:[false,false],partial:[false,false],truncated:[false,false],seek:false};
        card.hasReadings=true;
        card.selection={previewPair:1};
        card.ratings=[{type:'overall',score:4,pair:2}];
        await tapeTransaction('readwrite',store=>store.put(card,card.id));
    });
    await page.setViewportSize({width:320,height:610});
    await page.reload();
    await click('show-signals');
    await q('signal-grid').locator('button[value=card]').waitFor();
    await q('recent-tapes').waitFor();
    assert(await q('tape-window').evaluate(el=>el.scrollWidth<=el.clientWidth+1));
    await q('recent-tapes').press('Enter');
    assert.equal(await q('my-tapes-toggle').getAttribute('aria-pressed'),'true');
    assert.equal(await page.evaluate(()=>document.activeElement.id),'recent-heading');
    assert.deepEqual(await rows.locator('strong').allTextContents(),['Review','First']);
    assert(await rows.first().locator('strong').evaluate(title=>{
        const {top,bottom}=title.getBoundingClientRect();
        return top>=document.querySelector('.shelf-head').getBoundingClientRect().bottom &&
            bottom<=document.getElementById('tape-window').getBoundingClientRect().bottom;
    }));
    const dates=await rows.locator('time').evaluateAll(times=>times.map(t=>Date.parse(t.dateTime)));
    assert.equal(dates.length,2);
    assert(dates[0]>dates[1]);
    await rows.first().getByRole('button',{name:'Load',exact:true}).click();
    await q('tape-window').waitFor({state:'hidden'});
    assert.equal(await q('start-a').inputValue(),'0.25');
    assert.equal(await q('start-b').inputValue(),'0.5');
    assert.equal(await q('span').inputValue(),'1.125');
    const review=q('tape-review');
    assert.match(await q('status').textContent(),/Saved personal ratings/);
    assert.equal(await review.getByLabel('Saved preview pair').inputValue(),'2');
    await review.getByText('Saved personal ratings · 1').click();
    assert.match(await review.locator('.ratings-history').innerText(),/Overall · 4\/5 · View pair 2/);
    assert.equal(await q('count').textContent(),'');
    console.log('PASS tape save, retry, failed list refresh, recent tapes, Test Signals, cues and saved rating');
},'video');
