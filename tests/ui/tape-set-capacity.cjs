// SPDX-License-Identifier: LGPL-2.1-or-later
// Generated files and a private browser context. Never open a real device.
'use strict';
const assert=require('node:assert/strict');
const {readFileSync}=require('node:fs');
require('./local-player.cjs')(async(page,fixture)=>{
    const q=id=>page.locator('#'+id);
    await q('options-open').click();
    for (const id of ['auto-preview','auto-vmaf','auto-audio','auto-mux','auto-ai']) {
        await q(id).uncheck();
        await q(id).dispatchEvent('change');
    }
    await q('options-close').click();
    await page.evaluate(async data=>{
        const {packTapeSet,saveTapeMedia}=await import('./result-store.js');
        const source=new File([Uint8Array.from(atob(data),c=>c.charCodeAt(0))],'Master.mp4',{type:'video/mp4'});
        const card={id:crypto.randomUUID(),created:Date.now(),title:'Capacity',summary:'Full set',
            originalFiles:true,decks:'a',a:'0',b:'0',span:'',report:null};
        const media={a:source};
        packTapeSet(card,media,Array.from({length:64},(_,i)=>({
            file:i?new File([source],i+'.mp4',{type:'video/mp4'}):source,
            id:i+1,role:'source',parent:null
        })));
        await saveTapeMedia(card,media);
    },readFileSync(fixture('a.mp4'),'base64'));
    const load=q('local-tapes').locator('article').filter({hasText:'Capacity'}).getByRole('button',{name:'Load',exact:true});
    const count=()=>q('tape-take-a').locator('option').count();
    await q('show-tapes').click();
    await load.click();
    await q('tape-window').waitFor({state:'hidden'});
    assert.equal(await count(),65);
    const original=await q('name-a').textContent();
    await q('a').setInputFiles([fixture('a.mp4'),fixture('b.mp4')]);
    assert.match(await q('status').innerText(),/Tape full/);
    assert.equal(await q('name-a').textContent(),original);
    assert.equal(await count(),65);
    const camera=await q('tuner-a').isVisible();
    if (camera) {
        await q('tuner-a').click();
        assert(await q('camera-picker').isHidden());
        assert.match(await q('status').innerText(),/Tape full/);
    }
    await q('eject-a').click();
    await q('deck-more').locator('summary').click();
    const clear=async yes=>{
        const [message]=await Promise.all([page.waitForEvent('dialog').then(async d=>{
            if (yes) await d.accept(); else await d.dismiss();
            return d.message();
        }),q('clear').click()]);
        assert.match(message,/64 working tape entries/);
    };
    await clear(false);
    assert.equal(await count(),65);
    if (!await q('clear').isVisible()) await q('deck-more').locator('summary').click();
    await clear(true);
    assert(await q('tape-take-a').isHidden());
    await q('show-tapes').click();
    await load.click();
    await q('tape-window').waitFor({state:'hidden'});
    assert.equal(await count(),65);
    console.log('PASS full tape, eject, cancel, clear and reopen saved revision, camera guard '+(camera?'checked':'not exposed'));
},'video');
