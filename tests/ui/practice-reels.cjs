// Exercise the real bundled pairs and check that browsing does not fetch movies.
const assert=require('node:assert/strict');
const {selectReel}=require('./test-card.cjs');
require('./local-player.cjs')(async page=>{
    const el=id=>page.locator('#'+id);
    const text=id=>el(id).innerText();
    const click=id=>el(id).click();
    const done=()=>page.waitForFunction(()=>!document.querySelector('#show-tapes').disabled,null,{timeout:70000});
    const modules=()=>page.evaluate(()=>performance.getEntriesByType('resource')
        .map(r=>new URL(r.name).pathname.split('/').pop()).filter(n=>/^demo-.*\.js$/.test(n)).sort());
    await done();
    await click('show-signals');
    await page.waitForFunction(()=>document.querySelectorAll('#signal-grid canvas[data-ready]').length===34);
    for (const [value,count] of [['ts',3],['timing',8],['picture',14],['scenes',5],['audio',4],['all',34]]) {
        await page.locator('#signal-filters [value='+value+']').click();
        assert.equal(await page.locator('#signal-grid button:visible').count(),count);
        assert.equal(await page.locator('#signal-grid button[aria-pressed=true]:visible').count(),1);
    }
    await page.locator('#signal-filters [value=ts]').click();
    await selectReel(page,'lineart');
    assert.equal(await page.locator('#signal-filters [aria-pressed=true]').getAttribute('value'),'all');
    assert.deepEqual(await modules(),[]);
    const loaded=[];
    for (const kind of ['lineart','shadows','crawl','river','avocets','nightdrive','estuary']) {
        await selectReel(page,kind);
        const silent=['river','avocets','estuary'].includes(kind);
        assert.match(await text('demo-overview'),silent?/video only/:/AAC stereo/);
        await page.locator('#signal-notes summary').click();
        assert((await text('signal-recipe')).length>24);
        assert.match(await text('signal-origin'),silent?/U.S. Geological Survey/:/Ensomnia Labs/);
        await page.locator('#signal-notes summary').click();
        await click('demo-run');
        await done();
        assert.equal(await text('name-a'),'VideoBench-'+kind+'-master.mp4',await text('status'));
        assert.equal(await text('name-b'),'VideoBench-'+kind+'.mp4');
        assert(+await text('count')>0,await text('status'));
        loaded.push('demo-'+kind+'-master.js','demo-'+kind+'.js');
        assert.deepEqual(await modules(),loaded.sort());
        console.log(kind,await text('count'),'preview pairs');
        if (kind==='lineart' || kind==='river') {
            await page.waitForFunction(()=>document.querySelector('#vmaf-strip').dataset.state==='error' ||
                /scored|skipped|incomplete/.test(document.querySelector('#report-quality').textContent),null,{timeout:120000});
            assert.notEqual(await el('vmaf-strip').getAttribute('data-state'),'error',await text('vmaf-status'));
            assert.match(await text('report-quality'),/VMAF · A [1-9]\d*\/120 · B [1-9]\d*\/120 scored/);
            if (silent) assert.match(await text('report-sound'),/No audio tracks/);
            else await el('report-sound').filter({hasText:/Audio measured · A \+ B/}).waitFor({state:'attached',timeout:35000});
            console.log(await text('report-quality'),await text('report-sound'));
        }
        if (!['lineart','crawl','river'].includes(kind)) continue;
        await click('options-open');
        await el('auto-vmaf').setChecked(kind==='crawl');
        await el('auto-audio').setChecked(kind==='crawl');
        await click('options-close');
    }
    for (const [kind,suffix,button] of [['river','','demo-copy'],['crawl','-master','demo-encode']]) {
        await selectReel(page,kind);
        await click(button);
        await el('encoder-view').waitFor();
        assert((await text('encoder-source')).includes('VideoBench-'+kind+suffix+'.mp4'));
        if (button==='demo-encode') {
            await click('encoder-run');
            await el('encoder-status').filter({hasText:/Copy ready in B|Encoding stopped/}).waitFor({timeout:70000});
            assert.match(await text('encoder-status'),/Copy ready in B/);
        }
        await click('encoder-close');
    }
    await el('results').waitFor({timeout:50000});
    assert(+await text('count')>0,await text('status'));
    console.log('PASS Test Tapes groups, sources, seven pairs, measured audio, VMAF and re-encode');
},'empty');
