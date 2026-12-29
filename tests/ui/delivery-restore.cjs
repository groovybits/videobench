// SPDX-License-Identifier: LGPL-2.1-or-later
// Save a delivery plan and review controls with local tapes.
const {external}=require('./encoder-panels.cjs');
const assert=require('node:assert/strict');
const {readFileSync}=require('node:fs');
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
        await external(page);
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
    const fields={width:'1024',height:'576',bitrate:'7250',service:'41',videoPid:'510',audioPid:'511',
        transportId:'7',networkId:'101',tableVersion:'12',pmtPid:'520',pcrPeriod:'20',patPeriod:'70',sdtPeriod:'250'};
    for (const [key,value] of Object.entries(fields)) await q('out-'+key).fill(value);
    const generated=await command.inputValue();
    assert.match(generated,/scale=1024:576.*-b:v 7250k.*-mpegts_service_id 41.*0:510.*1:511.*output\.ts$/);
    assert.match(generated,/-mpegts_pmt_start_pid 520.*-mpegts_transport_stream_id 7 -mpegts_original_network_id 101/);
    assert.match(generated,/-tables_version 12 -pcr_period 20 -pat_period 70ms -sdt_period 250ms/);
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
    assert.equal(card.reviewCopy,undefined);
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
    await q('encoder-close').click();

    const analyze=async()=>{
        await q('compare').click();
        await page.waitForFunction(()=>!document.getElementById('show-tapes').disabled &&
            Number(document.getElementById('count').textContent)>8,null,{timeout:30000});
        await q('tab-report').click();
    };
    const openCopy=async()=>{
        await q('copy-open').click();
        assert.equal(await q('copy-save').getAttribute('href'),null);
        assert(await q('copy-build').isVisible());
    };
    const review='Review excerpt';
    const saved=q('local-tapes').locator('article').filter({hasText:review});
    const reload=async()=>{
        await page.reload();
        await manual();
        await q('show-tapes').click();
        await saved.getByRole('button',{name:'Load',exact:true}).click();
        await q('tape-window').waitFor({state:'hidden'});
    };
    const expected={view:'wipe',shape:'tall',fit:'crop',length:1,split:31,cursor:true,scores:false};
    await q('a').setInputFiles(file('a.mp4'));
    await analyze();
    await q('jump').click();
    assert.equal(await q('position').textContent(),'Unpaired A');
    await openCopy();
    assert(!await q('copy-remember').isChecked());
    await q('copy-shape').selectOption('tall');
    await q('copy-fit').selectOption('crop');
    await q('copy-remember').check();
    await q('copy-length').selectOption('1');
    await q('copy-view').selectOption('wipe');
    await q('copy-split').fill('31');
    await q('copy-cursor').check();
    await q('copy-scores').uncheck();
    const preview=await q('copy-info').textContent();
    assert.match(preview,/720 × 1280.*00:00\.625/);
    if (await q('copy-build').isEnabled()) {
        await q('copy-build').click();
        await q('copy-save').waitFor({timeout:40000});
    }
    await q('copy-close').click();
    await q('show-tapes').click();
    await q('tape-title').fill(review);
    await q('save-tape').click();
    await saved.waitFor();
    // The complete settings record must be seven scalar controls, even
    // after encoding a clip. The report and portable measurements stay clean.
    const controls=await page.evaluate(async title=>{
        const {tapeTransaction}=await import('./result-store.js');
        const cards=await tapeTransaction('readonly',store=>store.getAll());
        return cards.find(c=>c.title===title).reviewCopy;
    },review);
    assert.deepEqual(controls,expected);
    for (const name of [/Tape\.json/,/^Report ↓$/]) {
        const [download]=await Promise.all([page.waitForEvent('download'),saved.getByRole('button',{name}).click()]);
        const text=readFileSync(await download.path(),'utf8');
        assert.doesNotMatch(text,/reviewCopy|blob:|data:video|expert-only-marker/);
    }

    await reload();
    await analyze();
    assert.equal(await q('position').textContent(),'Unpaired A');
    await openCopy();
    assert(await q('copy-remember').isChecked());
    for (const key of ['view','shape','fit','length','split'])
        assert.equal(await q('copy-'+key).inputValue(),String(expected[key]),key);
    for (const key of ['cursor','scores']) assert.equal(await q('copy-'+key).isChecked(),expected[key],key);
    assert.equal(await q('copy-info').textContent(),preview);
    await q('copy-remember').uncheck();
    await q('copy-close').click();
    await openCopy();
    assert(!await q('copy-remember').isChecked());
    assert.equal(await q('copy-shape').inputValue(),'auto');
    await q('copy-close').click();

    await reload();
    await q('span').fill('1');
    await analyze();
    await openCopy();
    assert(!await q('copy-remember').isChecked());
    assert.equal(await q('copy-shape').inputValue(),'auto');
    assert(await q('copy-scores').isChecked());
    console.log('PASS opt-in Annotated MP4 settings, gap recovery, private controls, unchanged exports and changed-window isolation');
},'video');
