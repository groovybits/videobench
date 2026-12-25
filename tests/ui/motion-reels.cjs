// Check the final timestamps, which also work after a browser capture retry.
const assert = require('node:assert/strict');
const {readFileSync} = require('node:fs');
const {selectReel} = require('./test-card.cjs');
require('./local-player.cjs')(async page=>{
    const q=id=>page.locator('#'+id);
    await q('options-open').click();
    for (const name of ['auto-vmaf','auto-audio']) await q(name).uncheck();
    await q('options-close').click();
    for (const [name,rate] of [['estuary',15],['nightdrive',30]]) {
        await selectReel(page,name);
        await q('demo-run').click();
        await page.waitForFunction(()=>!document.querySelector('#show-signals').disabled,null,{timeout:60000});
        const [csv]=await Promise.all([page.waitForEvent('download'),q('download').evaluate(b=>b.click())]);
        const lines=readFileSync(await csv.path(),'utf8').trim().split(/\r?\n/);
        assert(lines.shift().includes('a_time_us,b_time_us'));
        assert.equal(lines.length,Number(await q('count').textContent()));
        const seen=new Set(), misses=[];
        for (const row of lines) {
            const [,,a,b]=row.split(',').map(Number);
            const i=Math.round(a*30/1e6), j=Math.round(b*rate/1e6);
            assert(j>=0 && j<rate*4 && !seen.has(j));
            seen.add(j);
            if (i!==j*30/rate) misses.push([i,j]);
        }
        console.log(name,lines.length,'pairs of',rate*4,'expected,',misses.length,'wrong');
        assert.deepEqual(misses,[]);
        assert(lines.length>=(name==='nightdrive'?119:30));
    }
},'empty');
