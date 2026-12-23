// SPDX-License-Identifier: LGPL-2.1-or-later
// Run with node tests/ui/file-evidence.cjs <directory created by prove_tracks.py --save>.
const {readFileSync}=require('node:fs');
const {join}=require('node:path');
const assert=require('node:assert/strict');
const report=JSON.parse(readFileSync(join(process.argv[2],'tracks.json'),'utf8'));

require('./local-player.cjs')(async page=>{
    const ts=id=>page.locator('#ts-'+id);
    const open=async doc=>{
        await ts('file').setInputFiles({name:'tracks.json',mimeType:'application/json',
            buffer:Buffer.from(JSON.stringify(doc))});
        await ts('selector').waitFor({state:'visible'});
        await ts('counters').locator('summary').click();
    };
    await page.locator('#tab-streams').click();
    await ts('open').click();
    await open(report);
    const delta=/\+120 ms \(10800 ticks\)/;
    assert.match(await ts('audio-note').innerText(),delta);
    await page.getByLabel('A audio PID',{exact:true}).selectOption('301');
    assert.doesNotMatch(await ts('audio-note').innerText(),delta);
    await page.getByLabel('B audio PID',{exact:true}).selectOption('640');
    assert.match(await ts('audio-note').innerText(),delta);
    assert.match(await ts('audio').innerText(),/44100 Hz · 2 ch/);
    const stats=ts('stats-0');
    await page.getByLabel('A table sections',{exact:true}).selectOption({label:'PMT · '+
        report.decks[0].tables_detail.filter(r=>r[3]===2).length});
    await page.getByLabel('A section index',{exact:true}).press('End');
    assert.match(await stats.locator('.ts-section-info').innerText(),/PMT · PID 4096 .*CRC valid/);
    await stats.locator('.ts-section-jump').click();
    const [packet]=report.decks[0].tables_detail.filter(r=>r[3]===2).at(-1);
    const frames=report.decks[0].frames;
    const nearest=frames.map((row,i)=>[Math.abs(row[1]-packet),row[1],i])
        .sort((a,b)=>a[0]-b[0] || a[1]-b[1])[0][2];
    assert(nearest>0);
    assert.equal(await ts('position').inputValue(),String(nearest));
    await stats.locator('.ts-event-jump').click();
    assert.equal(await ts('position').inputValue(),'0');
    for(const width of [320,390,1280]) {
        await page.setViewportSize({width,height:844});
        for(const id of ['html','#ts-view','#ts-audio','#ts-stats-0','#ts-stats-1']) {
            const sizes=await page.locator(id).evaluate(el=>[el.scrollWidth,el.clientWidth]);
            assert(sizes[0]<=sizes[1]+1,JSON.stringify([width,id,sizes]));
        }
    }
    const changed=structuredClone(report);
    changed.decks[1].tables_detail[0]=[0,0,17,66,null,'crc',[]];
    changed.pairs.shift();
    await open(changed);
    assert.match(await ts('stats-1').locator('.ts-section-info').innerText(),/Packet 0 · CRC error/);
    await ts('stats-1').locator('.ts-section-jump').click();
    assert.equal(await ts('label').innerText(),'Picture B 0');
    assert.match(await ts('audio').innerText(),/No picture selected/);
    assert.equal(await ts('counts').innerText(),'24 pairs · Unpaired A 1 / B 1');
    for(const d of changed.decks) {delete d.audio;delete d.tables_detail;}
    await open(changed);
    assert(await ts('audio').isHidden());
    assert.equal(await ts('audio-note').textContent(),'');
    assert.equal(await stats.locator('.ts-section-jump').count(),0);
    await ts('clear').click();
    console.log('PASS audio track switch, clock deltas, section and event navigation, real gaps, older reports, 320/390/1280 px');
});
