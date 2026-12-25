// SPDX-License-Identifier: LGPL-2.1-or-later
// The teletext reels extend the flash pair with two pages and an interruption on B.
const assert=require('node:assert/strict');
const {gunzipSync}=require('node:zlib');
require('./local-player.cjs')(async p=>{
    const q=id=>p.locator('#'+id);
    const panel=q('tape-text'), delivery=q('text-delivery'), rows=q('text-delivery-rows');
    const snapshot=async()=>{
        const status=(await q('text-delivery-status').textContent()).trim();
        const services=await rows.evaluate(body=>Array.from(body.rows,row=>({
            state:row.dataset.state,cells:Array.from(row.cells,cell=>cell.textContent.trim())
        })));
        assert.doesNotMatch(await delivery.textContent(),/FLASH|TONE|ORPHAN/i);
        return {status,services};
    };
    await q('show-signals').click();
    await p.locator('#signal-grid button[value=captions]').click();
    await q('demo-teletext').click();
    await p.waitForFunction(()=>['a','b'].every(k=>document.getElementById('text-service-'+k).value==='TTX-258-888'));
    assert(await delivery.evaluate(el=>el.closest('#tape-text') && !el.closest('#text-controls')));
    if (!await delivery.evaluate(el=>el.open)) await delivery.locator('summary').click();
    await rows.waitFor();
    const initial=await snapshot();
    const pages=services=>services.filter(row=>/Page (888|889)/.test(row.cells[0]));
    assert.equal(initial.services.length,4);
    assert.deepEqual(pages(initial.services).map(({state,cells})=>[state,cells[1],cells[2]]),
        Array(2).fill(['check','3 cues · 3 clears','4 cues · 3 clears']));
    // The reader also raises a program warning, so neither CEA row is certified.
    assert.equal(initial.status,'Service check · 4 to check');

    // Measure relative to the panel so Playwright scrolling cannot look like a layout shift.
    const positions=()=>panel.evaluate(el=>['text-next','text-delivery'].map(id=>
        document.getElementById(id).getBoundingClientRect().top-el.getBoundingClientRect().top));
    const baseline=await positions();
    for (const service of ['TTX-258-888','CC1','TTX-258-889']) {
        for (const k of 'ab') await q('text-service-'+k).selectOption(service);
        const clock=await q('text-clock').textContent();
        await q('text-next').click();
        assert.notEqual(await q('text-clock').textContent(),clock);
        const now=await positions();
        assert(now.every((y,i)=>Math.abs(y-baseline[i])<=1),service+' shifted controls or service check');
        assert.deepEqual(await snapshot(),initial,service);
    }

    // Unpack the original interleaved TS bytes. No saved report or external encoder.
    const sample=await import('../../lab/videobench/demo-flash.js');
    const raw=gunzipSync(Buffer.from(sample.default,'base64'));
    async function loadFlash(k) {
        const i='ab'.indexOf(k), blocks=[];
        for (let j=i*8192;j<raw.length;j+=16384) blocks.push(raw.subarray(j,j+8192));
        const buffer=Buffer.concat(blocks).subarray(0,JSON.parse(sample.report).decks[i].bytes);
        await q('ts-scan-'+k).setInputFiles({name:sample.names[i],mimeType:'video/mp2t',buffer});
        await p.waitForFunction(k=>document.getElementById('text-service-'+k).options.length===2,k);
        await q('ts-tab-captions').click();
    }
    await loadFlash('b');
    const missing=await snapshot();
    assert.equal(missing.status,'Service check · 2 to check');
    assert.deepEqual(pages(missing.services).map(({state,cells})=>[state,cells[1],cells[2]]),
        Array(2).fill(['missing','3 cues · 3 clears','—']));

    await loadFlash('a');
    const delayed=await snapshot();
    assert.equal(delayed.status,'Service check · 2 consistent');
    assert.deepEqual(delayed.services.map(row=>row.cells[0]).sort(),['708 S1','CC1']);
    for (const {state,cells} of delayed.services) {
        assert.equal(state,'same');
        assert.deepEqual(cells.slice(1,3),['3 cues · 3 clears','3 cues · 3 clears']);
        assert.match(cells[3],/clear/i);
    }
    await q('text-next').click();
    assert.match(await q('text-diff').textContent(),/Start \+500 ms · clear \+500 ms/);
    await q('eject-b').click();
    assert(await delivery.isHidden());
    assert.equal(await rows.locator('tr').count(),0);
    assert.equal(await q('text-delivery-status').textContent(),'Service check');
    console.log('PASS caption service check for interruption, missing pages, delayed clears, layout and eject.');
},'empty');
