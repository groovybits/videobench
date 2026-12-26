// SPDX-License-Identifier: LGPL-2.1-or-later
// Picture 16 was removed from b.mp4. Retain the original side across a restart.
const assert=require('node:assert/strict');
const fs=require('node:fs');
require('./local-player.cjs')(async(page,file)=>{
    const q=id=>page.locator('#'+id);
    const wait=()=>page.waitForFunction(()=>!document.getElementById('show-tapes').disabled &&
        document.getElementById('count').textContent==='47',null,{timeout:30000});
    const manual=async()=>{
        await q('options-open').click();
        await q('auto-preview').uncheck();
        await q('options-close').click();
    };
    for (const side of ['A','B']) {
        await page.reload();
        await manual();
        await q('a').setInputFiles(file(side==='A'?'a.mp4':'b.mp4'));
        await q('b').setInputFiles(file(side==='B'?'a.mp4':'b.mp4'));
        await q('compare').click();
        await wait();
        await q('jump').click();
        const gap=async()=>{
            assert.equal(await q('review-timeline').inputValue(),'16');
            assert.equal(await q('timeline').inputValue(),'0');
            assert.equal(await q('position').textContent(),'Unpaired '+side);
            assert.equal(await q('count').textContent(),'47');
            assert(await q('mode-delta').isDisabled());
        };
        await gap();
        const label='Saved gap on '+side;
        const row=q('local-tapes').locator('article').filter({hasText:label});
        await q('show-tapes').click();
        await q('tape-title').fill(label);
        await q('save-tape').click();
        const [job]=await Promise.all([page.waitForEvent('download'),row.getByRole('button',{name:/Tape.json/}).click()]);
        const fileName=file('gap-'+side+'.json');
        await job.saveAs(fileName);
        const s=JSON.parse(fs.readFileSync(fileName)).settings;
        assert.deepEqual(s.selection,{gapStep:15});
        assert.equal(s.readings.length,47);
        assert(!('likely' in s));
        await page.reload();
        await manual();
        await q('show-tapes').click();
        await row.getByRole('button',{name:'Load',exact:true}).click();
        await q('tape-window').waitFor({state:'hidden'});
        const report=q('tape-review');
        const view=report.getByRole('button',{name:'View saved gap'});
        await view.waitFor();
        assert.match(await report.innerText(),/Saved gap · Unscored/);
        assert.match(await report.innerText(),new RegExp(side+' 16 at 0.625 s'));
        assert.doesNotMatch(await report.innerText(),/RGB MSE/);
        await view.click();
        await report.getByRole('status').filter({hasText:'Paused at the saved times'}).waitFor();
        const times=await q('originals').locator('video').evaluateAll(nodes=>nodes.map(v=>v.currentTime));
        assert.equal(times.length,1);
        assert(Math.abs(times[0]-.625)<.002);
        await q('compare').click();
        await wait();
        await gap();
        await q('next').click();
        await view.click();
        await gap();
        await q('graphs-open').click();
        assert.equal(await q('graphs-picture').textContent(),'Unpaired · '+side);
        assert.equal(await q('graphs-'+side.toLowerCase()).getAttribute('aria-label'),side+' 0.625000 s');
        assert.equal(await q('graphs-position').inputValue(),'15');
        await q('graphs-close').click();
        if (!(await q('span').isVisible())) await q('deck-setup').click();
        await q('span').fill('1');
        await q('compare').click();
        await page.waitForFunction(()=>!document.getElementById('show-tapes').disabled &&
            document.getElementById('count').textContent==='23',null,{timeout:15000});
        await view.click();
        await report.getByText(/different timing or pairs/).waitFor();
        assert.notEqual(await q('review-timeline').inputValue(),'16');
        console.log('PASS saved gap on '+side+', single source, analysis restart, changed map');
    }
},'video');
