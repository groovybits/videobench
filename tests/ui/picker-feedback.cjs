// SPDX-License-Identifier: LGPL-2.1-or-later
// Open the native chooser on each tape. No playback or analysis is needed.
'use strict';
const assert=require('node:assert/strict');
const {readFileSync}=require('node:fs');

require('./local-player.cjs')(async(page,file)=>{
    await page.setViewportSize({width:390,height:844});
    const q=id=>page.locator('#'+id);
    const origin=new URL(page.url()).origin;
    await page.route(/^https?:/,route=>new URL(route.request().url()).origin===origin ?
        route.continue() : route.abort());
    await q('options-open').click();
    for (const id of ['auto-preview','auto-audio','auto-vmaf','auto-mux','auto-ai']) {
        await q(id).uncheck();
        await q(id).dispatchEvent('change');
        assert(!await q(id).isChecked());
    }
    await q('options-close').click();

    async function open(side) {
        const [picker]=await Promise.all([page.waitForEvent('filechooser'),q(side).click()]);
        assert.equal(await picker.element().getAttribute('id'),side);
        assert(picker.isMultiple(),'Tape '+side+' should allow multiple files');
        assert.match(await q('action-receipt').textContent(),new RegExp('deck '+side.toUpperCase()));
        return picker;
    }
    async function pick(side,files) {
        const picker=await open(side);
        await picker.setFiles(files);
        assert.doesNotMatch((await page.locator('#action-receipt:visible').allTextContents()).join(''),
            /Opening file picker/);
    }
    const state=()=>page.evaluate(()=>{
        const el=id=>document.getElementById(id);
        const menu=id=>[el(id).value,Array.from(el(id).options,o=>[o.value,o.text])];
        return {
            a:el('name-a').textContent,b:el('name-b').textContent,
            starts:[el('start-a').value,el('start-b').value],
            sources:menu('tape-take-a'),variants:menu('variant'),
            pending:[el('a').files.length,el('b').files.length]
        };
    });

    // Tuner is one row even when editing a URL. Verify controls can be reached,
    // not just that the panel has the expected width.
    async function face(side,loaded) {
        assert.equal(await q('pick-'+side).locator('.well span').isVisible(),!loaded);
        assert.equal(await q('pick-'+side).locator('.tape').isVisible(),loaded);
        assert.equal(await q('eject-'+side).isEnabled(),loaded);
    }
    async function tuner(width,height,side) {
        await page.setViewportSize({width,height});
        const deck=page.locator('.deck-'+side);
        const field=q('url-'+side), toggle=q('feed-'+side).locator('summary');
        const layout=()=>page.evaluate(async()=>{
            await new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(r)));
            return ['.deck-a','.deck-b','.review','.selector'].map(s=>{
                const b=document.querySelector(s).getBoundingClientRect();
                return [b.x+scrollX,b.y+scrollY,b.width,b.height].map(Math.round);
            });
        });
        await toggle.scrollIntoViewIfNeeded();
        const before=await layout();
        await toggle.click();
        await field.fill('https://media.invalid/test.mp4');
        assert.deepEqual(await layout(),before,'Opening the URL bar moved a panel at '+width);
        await field.scrollIntoViewIfNeeded();
        const size=await field.evaluate(el=>({
            height:el.getBoundingClientRect().height,
            type:getComputedStyle(el).fontSize,
            strip:el.closest('.deck-inputs').getBoundingClientRect().height
        }));
        assert(size.height<=24 && size.strip<=31,JSON.stringify({side,width,size}));
        assert.equal(size.type,width<960?'16px':'12px','Address type at '+width);
        const bars=await deck.evaluate(node=>{
            const items=[...node.querySelectorAll('.feed summary,.feed input,.feed button')];
            const row=node.querySelector('.deck-inputs').getBoundingClientRect();
            return items.map(el=>{
                const r=el.getBoundingClientRect();
                const hits=[.08,.5,.92].every(x=>el.contains(document.elementFromPoint(r.left+x*r.width,r.top+r.height/2)));
                return r.left>=-1 && r.right<=innerWidth+1 && r.top>=row.top-1 &&
                    r.bottom<=row.bottom+1 && r.width>=22 && hits;
            });
        });
        assert.deepEqual(bars,[true,true,true,true],width+'px on '+side+' '+bars);
        await deck.locator('.url-info').click();
        const help=page.getByRole('dialog',{name:'Supported links and privacy'});
        assert.match(await help.innerText(),/host directly/);
        await help.getByRole('button',{name:'Close'}).click();
        assert.equal(await field.inputValue(),'https://media.invalid/test.mp4');
        await field.press('Escape');
        await field.waitFor({state:'hidden'});
        await page.waitForFunction(id=>document.getElementById(id).value==='', 'url-'+side);
        assert.deepEqual(await layout(),before);
    }
    for (const side of ['a','b']) {
        await face(side,false);
        await tuner(1286,690,side);
    }
    assert.equal(await page.locator('label.select-file').count(),0);
    await page.setViewportSize({width:390,height:844});

    await pick('a',[file('a.mp4'),file('b.mp4')]);
    const {a,sources:[active,sources]}=await state();
    const refs=sources.filter(([id])=>id);
    assert.equal(a,'a.mp4');
    assert.equal(refs.length,2);
    assert.equal(active,refs[0][0]);
    assert.match(refs[0][1],/^Source 1 · a\.mp4 · .* MiB$/);
    assert.match(refs[1][1],/^Source 2 · b\.mp4 · .* MiB$/);
    await q('tape-take-a').selectOption(refs[1][0]);
    assert.equal(await q('name-a').textContent(),'b.mp4');

    await pick('b',[file('sound-a.mp4'),file('sound-b.mp4')]);
    assert.equal(await q('name-b').textContent(),'sound-a.mp4');
    await q('variant').selectOption('1');
    await q('start-b').fill('0.375');
    const paired=await state();
    assert.equal(paired.a,'b.mp4');
    assert.equal(paired.b,'sound-b.mp4');
    assert.equal(paired.variants[1].length,2);
    await q('tape-take-a').selectOption(refs[0][0]);
    await q('start-a').fill('0.25');
    const before=await state();
    assert.equal(before.a,'a.mp4');
    assert.equal(before.b,paired.b);
    assert.deepEqual(before.variants,paired.variants);
    assert.deepEqual(before.starts,['0.25','0.375']);
    assert.deepEqual(before.pending,[0,0]);

    const empty={name:'empty.mp4',mimeType:'video/mp4',buffer:Buffer.alloc(0)};
    const movie={name:'valid.mp4',mimeType:'video/mp4',buffer:readFileSync(file('long.mp4'))};
    const seven=['long','wide','black','a','b','sound-a','sound-b'].map(name=>file(name+'.mp4'));
    for (const side of ['a','b']) {
        const picker=await open(side);
        // Playwright intercepts the chooser. Simulate its cancel notification.
        await picker.element().dispatchEvent('cancel');
        assert(await q('action-receipt').isHidden());
        assert.deepEqual(await state(),before,'Cancel on '+side);
        for (const [reason,files] of [
            ['mixed TS',[movie,{...movie,name:'broadcast.ts',mimeType:'video/mp2t'}]],
            ['empty file',[empty]],['empty member',[movie,empty]],['seven movies',seven],
            ['mixed playlist',[file('long.mp4'),file('sample.m3u8')]]
        ]) {
            await pick(side,files);
            const message=await q('status').textContent();
            assert.deepEqual(await state(),before,side+' '+reason+' changed a deck. '+message);
            assert(await page.locator('#status.problem').isVisible(),side+' '+reason+' needs a warning');
            // Exercise both retained B slots and clear the warning before the next refusal.
            await q('variant').selectOption('0');
            assert.equal(await q('name-b').textContent(),'sound-a.mp4');
            await q('variant').selectOption('1');
            assert.deepEqual(await state(),before);
            assert.equal(await page.locator('#status.problem').count(),0);
        }
    }
    for (const [width,height] of [[320,640],[390,844],[844,390],[820,1180],[1024,768],[1286,690]]) {
        for (const side of ['a','b']) {
            await face(side,true);
            await tuner(width,height,side);
            assert.deepEqual(await state(),before);
        }
    }
    await q('eject-a').click();
    await face('a',false);
    await face('b',true);
    await q('eject-b').click();
    await face('b',false);
    assert(await q('results').isHidden());
    console.log('PASS empty, loaded and ejected faces, URL width, hit testing, help, dismissal and retained state');
    console.log('PASS tape pickers, A source switch, B variants, cancellation and whole-pick refusals');
});
