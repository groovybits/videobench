const assert=require('node:assert/strict');
require('./local-player.cjs')(async page=>{
    await page.addInitScript(()=>{
        window.jobs=[];
        Object.defineProperty(window,'LanguageModel',{configurable:true,value:{
            async availability(){return 'available';},
            async create(){return {prompt:()=>new Promise(resolve=>jobs.push(resolve)),destroy(){}};}
        }});
    });
    await page.reload();
    const q=id=>page.locator('#'+id);
    await require('./test-card.cjs')(page);
    await q('results').waitFor({timeout:20000});
    await q('reading-details').locator('summary').click();
    const gap=page.locator('[data-reading="alignment.preview"] button:first-child');
    assert.match(await gap.innerText(),/A 1 · B 0/);
    await gap.click();
    assert(await q('gap-info').evaluate(e=>e.open));
    await q('tab-gsi').click();
    await q('gi-model').selectOption('local');
    await q('tab-report').click();
    await q('report-writer').click();
    await page.waitForFunction(()=>window.jobs.length===1);
    await q('report-writer').click();
    assert(!await q('gi-auto-write').isChecked());
    await page.evaluate(()=>jobs[0]('Check the old report.'));
    await q('report-writer').click();
    await page.waitForFunction(()=>window.jobs.length===2);
    await q('deck-more').locator('summary').click();
    await q('clear').click();
    await page.evaluate(()=>jobs[1]('Check the old report.'));
    await q('gi-overview').waitFor({state:'hidden'});
    assert.equal(await q('gi-written').textContent(),'');
    assert.equal(await q('reading-list').locator('article').count(),0);
    console.log('PASS field navigation, cancellation and replacing a comparison with work pending');
});
