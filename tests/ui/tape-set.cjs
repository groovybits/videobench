// SPDX-License-Identifier: LGPL-2.1-or-later
// Three local encodes, including one made from an earlier copy. No scoring.
'use strict';
const assert=require('node:assert/strict');
const {quick}=require('./encoder-panels.cjs');

require('./local-player.cjs')(async(page,fixture)=>{
    const q=id=>page.locator('#'+id);
    const picker=side=>page.locator('select#tape-take-'+side);
    const members=q('tape-members').locator('li');
    const title='Three copies on one tape';
    const saved=q('local-tapes').locator('article').filter({hasText:title});
    const names=()=>Promise.all(['a','b'].map(side=>q('name-'+side).textContent()));
    async function manual() {
        await q('options-open').click();
        for (const id of ['auto-preview','auto-vmaf','auto-audio','auto-mux','auto-ai']) await q(id).uncheck();
        // Even when initially unchecked, record an explicit override before ENC.
        await q('auto-vmaf').dispatchEvent('change');
        await q('options-close').click();
    }
    async function encode(profile) {
        await q('encoder-open').click();
        await q('encoder-from').selectOption('a');
        await q('encoder-to').selectOption('b');
        await quick(page);
        await q('quick-panel').getByRole('button',{name:profile}).click();
        await q('encoder-preflight[data-state=ready]').waitFor();
        await q('encoder-run').click();
        await q('encoder-stop').waitFor({state:'hidden',timeout:90000});
        assert.match(await q('encoder-status').innerText(),/Copy ready in B/);
        await q('encoder-close').click();
        return q('name-b').textContent();
    }
    async function check(count,a,b) {
        const rows=side=>picker(side).evaluate(el=>Array.from(el.options)
            .filter(o=>o.value).map(o=>({id:o.value,label:o.text})));
        const list=await rows('a');
        assert.equal(list.length,count);
        assert.deepEqual(await rows('b'),list,'Both decks should offer the same files in order');
        const ids=list.map(row=>row.id);
        assert.equal(new Set(ids).size,count);
        for (const [i,{id,label}] of list.entries()) {
            assert.match(id,/^[1-9]\d*$/);
            assert.match(label,i===0?/Source/i:/Encode/i);
        }
        assert.equal(await picker('a').inputValue(),ids[a]);
        assert.equal(await picker('b').inputValue(),ids[b]);
        assert(!await q('auto-preview').isChecked());
        assert(!await q('auto-vmaf').isChecked());
        return list;
    }

    await manual();
    await q('a').setInputFiles(fixture('a.mp4'));
    const first=await encode(/Smaller file/);
    const original=await check(2,0,1);
    const second=await encode(/Balanced/);
    const copies=await check(3,0,2);
    assert.deepEqual(copies.slice(0,2),original);
    assert.deepEqual(await names(),['a.mp4',second]);
    await picker('a').selectOption(original[1].id);
    assert.deepEqual(await names(),[first,second]);
    const third=await encode(/Fine detail/);
    assert.equal(new Set([first,second,third]).size,3);
    const full=await check(4,1,3);
    assert.deepEqual(full.slice(0,3),copies);
    assert.deepEqual(await names(),[first,third]);
    await q('show-tapes').click();
    await q('tape-title').fill(title);
    await q('save-tape').click();
    await saved.waitFor({timeout:15000});

    async function reopen() {
        await page.reload();
        await manual();
        await q('show-tapes').click();
        await saved.getByRole('button',{name:'Load',exact:true}).click();
        await q('tape-window').waitFor({state:'hidden',timeout:15000});
        assert.deepEqual(await check(4,1,3),full);
        assert.deepEqual(await names(),[first,third]);
    }
    await reopen();
    await q('show-tapes').click();
    assert.equal(await members.count(),4);
    const remove=index=>members.nth(index).getByRole('button');
    assert.deepEqual(await members.getByRole('button').allTextContents(),['Remove','Deck A','Remove','Deck B']);
    for (const i of [0,1,2,3]) assert.equal(await remove(i).isEnabled(),i===0 || i===2);
    const accept=dialog=>dialog.accept();
    page.once('dialog',accept);
    await remove(2).click();
    page.off('dialog',accept);
    assert.equal(await members.count(),3);
    await q('close-tapes').click();
    const kept=await check(3,1,2);
    assert.deepEqual(kept.map(row=>row.id),[full[0].id,full[1].id,full[3].id]);
    assert.deepEqual(await names(),[first,third]);
    // Removal changes the working list only. The saved revision still owns all four files.
    await reopen();
    await picker('a').selectOption(full[0].id);
    await picker('b').selectOption(full[2].id);
    assert.deepEqual(await names(),['a.mp4',second]);
    console.log('PASS both pickers, chained encode, saved selections, inactive removal and immutable tape');
},'video');
