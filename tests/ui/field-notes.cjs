// SPDX-License-Identifier: LGPL-2.1-or-later
const assert=require('node:assert/strict');
require('./local-player.cjs')(async page=>{
    await page.addInitScript(()=>{
        window.pending=[];
        Object.defineProperty(window,'LanguageModel',{configurable:true,value:{
            async availability(){return 'available';},
            async create(){return {prompt:text=>new Promise(reply=>pending.push({text,reply})),destroy(){}};}
        }});
    });
    await page.reload();
    const q=id=>page.locator('#'+id);
    const wait=n=>page.waitForFunction(n=>pending.length===n,n);
    const send=(n,msg)=>page.evaluate(([n,msg])=>pending[n-1].reply(msg),[n,msg]);
    await require('./test-card.cjs')(page);
    await q('results').waitFor({timeout:20000});
    await q('tab-gsi').click();
    await q('gi-model').selectOption('local');
    await q('tab-report').click();
    await q('report-writer').click();
    await wait(1);
    await send(1,'Compare detail on both sides of the edit.');
    await q('gi-written').filter({hasText:'Compare detail'}).waitFor();
    assert.equal(await page.evaluate(()=>pending.length),1);
    const toggle=q('reading-details').locator('summary');
    await toggle.click();
    await wait(2);
    const prompt=await page.evaluate(()=>pending[1].text);
    assert.match(prompt,/Unpaired/);
    assert.doesNotMatch(prompt,/PID|\.mp4|kb\/s|VMAF/);
    await send(2,'Inspect neighboring pictures for a cut.');
    const note=page.locator('[data-reading="alignment.preview"] .reading-note');
    await note.waitFor();
    assert.match(await note.textContent(),/AI · Alignment.*neighboring/);
    await wait(3);
    await toggle.click();
    await send(3,'Do not display this answer.');
    await toggle.click();
    await wait(4);
    await send(4,'The recording is 99999999 seconds long.');
    await page.waitForFunction(()=>pending.length>4 || !document.querySelector('#reading-progress').textContent.includes('…'));
    assert.doesNotMatch(await q('reading-details').textContent(),/Do not display|99999999/);
    await q('tab-gsi').click();
    await page.locator('#prompt-settings > summary').click();
    await q('gi-auto-write').uncheck();
    await page.evaluate(()=>pending.at(-1).reply('Late result.'));
    assert.equal(await page.locator('.reading-note').count(),0);
    assert.equal(await q('reading-progress').textContent(),'');
    console.log('PASS section isolation, cancellation, stale answers, invented numbers and opt-out');
});
