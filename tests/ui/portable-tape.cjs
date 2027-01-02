// SPDX-License-Identifier: LGPL-2.1-or-later
// Transfer a saved local tape and verify its preview readings stay local.
'use strict';
const assert=require('node:assert/strict');
const {readFileSync}=require('node:fs');

require('./local-player.cjs')(async(page,fixture)=>{
    const q=(p,id)=>p.locator('#'+id);
    const title='Portable generated pair';
    const names=async p=>Promise.all(['a','b'].map(side=>q(p,'name-'+side).textContent()));
    const range=async p=>Promise.all(['start-a','start-b','span','span-seconds'].map(id=>q(p,id).inputValue()));
    const picker=(p,side)=>q(p,'tape-take-'+side);
    const noScore=async p=>{
        assert(await q(p,'tape-review').isHidden());
        assert(await q(p,'results').isHidden());
        for (const id of ['quality','quality-mean','report-quality']) assert.equal(await q(p,id).textContent(),'');
    };
    const files=['a.mp4','b.mp4'].map(name=>({name,mimeType:'video/mp4',buffer:readFileSync(fixture(name))}));
    await q(page,'options-open').click();
    await q(page,'auto-preview').uncheck();
    await q(page,'options-close').click();
    await q(page,'a').setInputFiles(fixture('a.mp4'));
    await q(page,'b').setInputFiles(fixture('b.mp4'));
    await picker(page,'b').selectOption('keep');
    await picker(page,'a').selectOption('keep');
    await q(page,'start-a').fill('0.25');
    await q(page,'start-b').fill('0.5');
    await q(page,'span').fill('1.125');
    await q(page,'span').blur();
    await page.waitForFunction(()=>document.querySelector('#span-seconds').value==='1.125');
    await q(page,'compare').click();
    await page.waitForFunction(()=>Number(document.querySelector('#count').textContent)>0,null,{timeout:30000});
    assert.notEqual(await q(page,'quality').textContent(),'');
    await q(page,'show-tapes').click();
    await q(page,'tape-title').fill(title);
    await q(page,'save-tape').click();
    const saved=q(page,'local-tapes').locator('article').filter({hasText:title});
    await saved.getByRole('button',{name:'Report ↓',exact:true}).waitFor();
    const [download]=await Promise.all([
        page.waitForEvent('download'),
        saved.getByRole('button',{name:'Save recipe',exact:true}).click()
    ]).catch(async error=>{
        throw new Error('Save recipe failed. TapeDeck status: '+await q(page,'tape-message').textContent(),{cause:error});
    });
    const recipe={name:'recipe.json',mimeType:'application/json',buffer:readFileSync(await download.path())};
    const manifest=JSON.parse(recipe.buffer);
    for (const key of ['report','previewKey','vmaf','quality']) assert(!Object.hasOwn(manifest,key));

    // A new context has its own cookies, local storage and IndexedDB.
    const context=await page.context().browser().newContext({viewport:{width:1400,height:980},serviceWorkers:'block'});
    try {
        const other=await context.newPage();
        other.setDefaultTimeout(6500);
        await other.route('**/*',route=>{
            const url=new URL(route.request().url());
            return url.origin===new URL(page.url()).origin ? route.continue() : route.abort();
        });
        await other.goto(page.url());
        await q(other,'options-open').click();
        await q(other,'auto-preview').uncheck();
        await q(other,'options-close').click();
        await q(other,'show-tapes').click();
        await q(other,'local-tapes').getByText('No tapes saved yet.').waitFor();
        // The recipe need not be first and the originals need not be in deck order.
        await q(other,'tape-relink').setInputFiles([files[1],recipe,files[0]]);
        await q(other,'tape-window').waitFor({state:'hidden',timeout:15000});
        assert.deepEqual(await names(other),['a.mp4','b.mp4']);
        const expectedRange=['0.25','0.5','1.125','1.125'];
        assert.deepEqual(await range(other),expectedRange);
        assert.match(await q(other,'status').textContent(),/fresh measurements/);
        await noScore(other);
        const options=await picker(other,'b').evaluate(el=>Array.from(el.options)
            .filter(o=>/^[1-9]\d*$/.test(o.value)).map(o=>o.value));
        assert.equal(options.length,2);
        assert.equal(await picker(other,'a').inputValue(),options[1]);
        assert.equal(await picker(other,'b').inputValue(),options[0]);
        await picker(other,'b').selectOption(options[1]);
        assert.deepEqual(await names(other),['a.mp4','a.mp4']);
        await picker(other,'b').selectOption(options[0]);
        assert.deepEqual(await names(other),['a.mp4','b.mp4']);
        assert.deepEqual(await range(other),expectedRange);
        await noScore(other);

        // Same name and length cannot stand in for the original bytes on either deck.
        await q(other,'show-tapes').click();
        for (const [i,side] of ['a','b'].entries()) {
            const wrong=Buffer.from(files[i].buffer);
            wrong[Math.floor(wrong.length/2)]^=0xff;
            const picks=files.slice();
            picks[i]={...files[i],buffer:wrong};
            await q(other,'tape-relink').setInputFiles([recipe,...picks]);
            await q(other,'tape-relink-status').filter({hasText:'Missing or mismatched selected file for tape slot '+side+'.'})
                .waitFor({timeout:15000});
            assert(await q(other,'tape-window').isVisible());
            assert.deepEqual(await names(other),['a.mp4','b.mp4']);
            assert.deepEqual(await range(other),expectedRange);
            assert.equal(await picker(other,'a').inputValue(),options[1]);
            assert.equal(await picker(other,'b').inputValue(),options[0]);
            await noScore(other);
        }
        console.log('PASS portable B take and range recall, no imported score, and either changed file rejected');
    } finally {
        await context.close();
    }
},'video');
