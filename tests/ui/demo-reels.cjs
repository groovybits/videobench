// TapeDeck’s selected reel must compare real local movies, including the AAC
// tracks and VMAF. No uploaded media, precomputed report or synthetic scores.
const assert=require('node:assert/strict');
require('./local-player.cjs')(async p=>{
    const el=id=>p.locator('#'+id);
    const click=id=>el(id).click();
    const text=id=>el(id).innerText();
    const done=()=>p.waitForFunction(()=>!document.querySelector('#show-tapes').disabled,null,{timeout:70000});
    await done();
    const shelf=kind=>require('./test-card.cjs').selectReel(p,kind);
    assert.equal(await el('demo').count(),0);
    const master='VideoBench-master.mp4';
    const moduleNames=()=>p.evaluate(()=>performance.getEntriesByType('resource')
        .map(r=>new URL(r.name).pathname.split('/').pop()).filter(n=>/^demo-.*\.js$/.test(n)).sort());
    assert.deepEqual(await moduleNames(),[]);
    await p.locator('#show-tapes:visible').first().click();
    assert(await el('test-tapes-toggle').isVisible());
    assert(await el('demo-kind').isHidden(),'TapeDeck must open on the library');
    await shelf('compressed');
    assert.deepEqual(await el('demo-kind').evaluate(s=>[...s.options].map(o=>o.value).sort()),
        [
            'audiosides','avocets','beacon','captions','card','chroma','compressed','crawl',
            'cutburst','dipblack','dissolve','dropout','estuary','express','finegrid','gap',
            'hardcuts','highlights','lanterns','letterbox','levelstep','lineart','mpts','nightdrive',
            'orbit','pan','pillar','pulse','river','scale','shadows','spotlight',
            'spts','sync'
        ]);
    assert(await el('demo-mpts').isHidden() && await el('demo-spts').isHidden());
    await click('demo-run');
    await done();
    assert.equal(await text('name-a'),master,await text('status'));
    assert.equal(await text('name-b'),'VideoBench-compressed.mp4');
    assert(+await text('count')>0,await text('status'));
    assert(await el('auto-audio').isChecked());
    assert(await el('auto-vmaf').isChecked());
    console.log('Compared',await text('count'),await text('report-sound'));
    const timer=setInterval(async()=>{
        try {console.log('Progress',await text('report-sound'),await text('vmaf-status'));} catch {}
    },8000);
    try {
        await p.waitForFunction(()=>document.querySelector('#vmaf-strip').dataset.state==='error' ||
            /scored|incomplete|skipped/.test(document.querySelector('#report-quality').textContent),null,{timeout:300000});
        assert.notEqual(await el('vmaf-strip').getAttribute('data-state'),'error',await text('vmaf-status'));
    } finally {clearInterval(timer);}
    await el('report-sound').filter({hasText:/Audio measured · A \+ B/}).waitFor({state:'attached',timeout:35000});
    assert.match(await text('report-quality'),/VMAF · A [1-9]\d*\/240 · B [1-9]\d*\/240 scored/);
    assert.deepEqual(await moduleNames(),['demo-compressed.js','demo-master.js']);
    console.log('Default reel',await text('count'),await text('report-sound'),await text('report-quality'));
    await click('options-open');
    await el('auto-vmaf').uncheck();
    await el('auto-audio').uncheck();
    await click('options-close');
    await shelf('gap');
    await click('demo-run');
    await done();
    assert.equal(await text('name-b'),'VideoBench-gap.mp4');
    assert(+await text('count')>0,await text('status'));
    assert(!(await el('auto-vmaf').isChecked()));
    assert(!(await el('auto-audio').isChecked()));
    assert(await el('report-quality').isHidden());
    assert(await el('report-sound').isHidden());
    for (const kind of ['sync','scale']) {
        await shelf(kind);
        await click('demo-copy');
        await el('encoder-view').waitFor();
        assert.match(await text('encoder-source'),new RegExp('VideoBench-'+kind+'\\.mp4'));
        await click('encoder-close');
    }
    await shelf('compressed');
    await click('demo-encode');
    await el('encoder-view').waitFor();
    assert((await text('encoder-source')).includes(master));
    await click('encoder-close');
    await click('clear');
    await click('encoder-open');
    await click('encoder-demo');
    await el('encoder-source').filter({hasText:master}).waitFor();
    await click('encoder-run');
    await el('encoder-status').filter({hasText:/Copy ready in B|Encoding stopped/}).waitFor({timeout:70000});
    assert.match(await text('encoder-status'),/Copy ready in B/);
    assert(await el('results').isHidden());
    await click('encoder-close');
    await el('results').waitFor({timeout:30000});
    assert(+await text('count')>0,await text('status'));
    assert(await el('report-quality').isHidden());
    const copy=await text('name-b');
    let confirmed=false;
    p.once('dialog',async dialog=>{confirmed=true;await dialog.dismiss();});
    await shelf('compressed');
    await click('demo-run');
    assert(confirmed);
    assert.equal(await text('name-b'),copy);
    console.log('PASS TapeDeck, analyzer choices, encode master or copy, cancel replacement');
},'empty');
