// SPDX-License-Identifier: LGPL-2.1-or-later
// Save a delivery plan with a tape without starting a delivery encode.
const assert=require('node:assert/strict');
require('./local-player.cjs')(async(page,file)=>{
    const q=id=>page.locator('#'+id);
    const title='Transport settings';
    const row=q('local-tapes').locator('article').filter({hasText:title});
    const preset=q('delivery-preset'), command=q('delivery-command');
    const selected=()=>preset.locator('option:checked').textContent();
    const manual=async()=>{
        await q('options-open').click();
        await q('auto-preview').uncheck();
        await q('options-close').click();
    };
    const open=async()=>{
        await q('encoder-open').click();
        await q('delivery-mode').click();
        await preset.waitFor();
    };
    await manual();
    for (const side of ['a','b']) await q(side).setInputFiles(file(side+'.mp4'));
    await open();
    const initial=await selected(), defaults=await command.inputValue();
    const label='MPEG-TS · HEVC · 10-bit';
    await preset.selectOption({label});
    const index=Number(await preset.inputValue());
    await q('out-size').selectOption('custom');
    const fields={width:'1024',height:'576',bitrate:'7250',service:'41',videoPid:'510',audioPid:'511'};
    for (const [key,value] of Object.entries(fields)) await q('out-'+key).fill(value);
    const generated=await command.inputValue();
    assert.match(generated,/scale=1024:576.*-b:v 7250k.*-mpegts_service_id 41.*0:510.*1:511.*output\.ts$/);
    await page.locator('#delivery-panel .delivery-expert summary').click();
    await command.fill('ffmpeg -i expert-only-marker.mov');
    await q('encoder-close').click();
    await q('show-tapes').click();
    await q('tape-title').fill(title);
    await q('save-tape').click();
    await row.waitFor();

    // Check storage itself. Rebuilding the command in the UI could mask a leak.
    const card=await page.evaluate(async title=>{
        const {tapeTransaction}=await import('./result-store.js');
        const cards=await tapeTransaction('readonly',store=>store.getAll());
        return cards.find(c=>c.title===title);
    },title);
    assert.equal(card.decks,'ab');
    assert.equal(card.run,undefined);
    assert.equal(card.report,null);
    assert.doesNotMatch(JSON.stringify(card),/expert-only-marker|ffmpeg -hide_banner/);
    assert.equal(card.delivery?.version,1);
    assert.equal(card.delivery.preset,index);
    assert(Object.values(card.delivery.values).every(v=>typeof v==='string'));
    assert.equal(card.delivery.values.bitrate,fields.bitrate);

    await page.reload();
    await manual();
    await q('show-tapes').click();
    await row.getByRole('button',{name:'Load',exact:true}).click();
    await q('tape-window').waitFor({state:'hidden'});
    for (const side of ['a','b']) assert.equal(await q('name-'+side).textContent(),side+'.mp4');
    await open();
    assert.equal(await selected(),label);
    assert.equal(await q('out-size').inputValue(),'custom');
    for (const [key,value] of Object.entries(fields)) assert.equal(await q('out-'+key).inputValue(),value,key);
    assert.equal(await command.inputValue(),generated);
    await q('encoder-close').click();

    await q('a').setInputFiles(file('b.mp4'));
    assert.equal(await q('name-a').textContent(),'b.mp4');
    await open();
    assert.equal(await selected(),initial);
    assert.equal(await command.inputValue(),defaults);
    console.log('PASS saved A+B delivery settings, excluded expert text, preset recall and reset on replacing A');
},'video');
