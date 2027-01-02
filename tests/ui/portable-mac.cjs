// SPDX-License-Identifier: LGPL-2.1-or-later
// Portable two-variant import through the simulated Mac picker bridge.
'use strict';
const assert=require('node:assert/strict');
const {readFileSync}=require('node:fs');

require('./local-player.cjs')(async(page,fixture)=>{
    const {exportRecipe}=await import('../../lab/videobench/tape-recipe.js');
    const {packTapeSet}=await import('../../lab/videobench/result-store.js');
    const q=id=>page.locator('#'+id);
    const movie=(name,bytes)=>new File([bytes],name,{type:'video/mp4'});
    const a=movie('Generated A.mp4',readFileSync(fixture('a.mp4')));
    const bytes=readFileSync(fixture('b.mp4'));
    const b1=movie('Generated B1.mp4',bytes);
    const b2=movie('Generated B2.mp4',Buffer.concat([bytes,Buffer.from([0,0,0,9,102,114,101,101,1])]));
    const media={a,b:b2,other:b1};
    const card={originalFiles:true,decks:'ab',a:'0.125',b:'0.5',span:'1',
        run:{format:'groovy-webcodecs/1',version:'2.2.0',active:1,sourceBytes:a.size,
            tracks:[b1,b2].map((file,i)=>({cue:['0.25','0.5'][i],targetKbps:[750,1500][i],
                codec:'avc1.64001e',width:640,height:360,frames:47,bytes:file.size,copiedAudio:false}))}};
    packTapeSet(card,media,[a,b1,b2].map((file,i)=>({file,id:i+1,role:i?'encode':'source',parent:i?1:null})));
    const manifest=await exportRecipe(card,media);
    assert.equal(manifest.run.active,1);
    const recipe={name:'recipe.json',mimeType:'application/json',buffer:Buffer.from(JSON.stringify(manifest))};
    const files=await Promise.all([a,b1,b2].map(async file=>({name:file.name,mimeType:file.type,buffer:Buffer.from(await file.arrayBuffer())})));
    await page.addInitScript(()=>{
        window.grants=[];
        window.webkit={messageHandlers:{videoBenchCapture:{postMessage:async request=>{
            window.grants.push(request); return true;
        }}}};
    });
    await page.reload();
    await q('options-open').click();
    await q('auto-preview').uncheck();
    await q('options-close').click();
    await q('show-tapes').click();
    await q('tape-relink').setInputFiles([files[1],recipe,files[0],files[2]]);
    await q('tape-window').waitFor({state:'hidden',timeout:15000});
    const requests=()=>page.evaluate(()=>grants.filter(g=>g.op==='selectRecipe' && !g.discard));
    const granted=await requests();
    assert.equal(granted.length,1);
    assert.equal(granted[0].a.name,a.name);
    assert.deepEqual(granted[0].b.map(file=>file.name),[b2.name,b1.name]);
    // The Mac picker puts the active take first, regardless of its index in the recipe.
    assert.equal(await q('variant').inputValue(),'0');
    assert.equal(await q('name-a').textContent(),a.name);
    assert.equal(await q('name-b').textContent(),b2.name);
    assert.equal(await q('start-b').inputValue(),'0.5');
    assert.equal(await q('variant').locator('option').count(),2);
    await q('variant').selectOption('1');
    assert.equal(await q('name-b').textContent(),b1.name);
    assert.equal(await q('start-b').inputValue(),'0.25');
    await q('variant').selectOption('0');
    assert.equal(await q('name-b').textContent(),b2.name);
    assert.equal(await q('start-b').inputValue(),'0.5');
    // Export just the active pair, then relink it in a fresh web player without the bridge.
    await q('show-tapes').click();
    const [transfer]=await Promise.all([
        page.waitForEvent('download',{timeout:9000}),q('mac-save-recipe').click()
    ]);
    const buffer=readFileSync(await transfer.path());
    const pair=JSON.parse(buffer);
    assert.deepEqual([pair.a,pair.b,pair.span],['0.125','0.5','1']);
    assert.equal(pair.files.length,2);
    assert.deepEqual(Object.keys(pair.slots).sort(),['a','b']);
    assert(!('run' in pair) && !('measurement' in pair));
    const context=await page.context().browser().newContext({serviceWorkers:'block'});
    try {
        const other=await context.newPage();
        const origin=new URL(page.url()).origin;
        await other.route('**/*',route=>new URL(route.request().url()).origin===origin ?
            route.continue() : route.abort());
        other.setDefaultTimeout(6500);
        await other.goto(page.url());
        const el=id=>other.locator('#'+id);
        await el('options-open').click();
        await el('auto-preview').uncheck();
        await el('options-close').click();
        await el('show-tapes').click();
        assert(await el('mac-tapes').isHidden());
        await el('tape-relink').setInputFiles([files[2],{name:'pair.json',mimeType:'application/json',buffer},files[0]]);
        await el('tape-window').waitFor({state:'hidden'});
        assert.equal(await el('name-a').textContent(),a.name);
        assert.equal(await el('name-b').textContent(),b2.name);
        assert.equal(await el('start-a').inputValue(),'0.125');
        assert.equal(await el('start-b').inputValue(),'0.5');
        assert.equal(await el('span-seconds').inputValue(),'1');
        console.log('PASS current pair saved from simulated Mac and relinked in a fresh web profile');
    } finally {await context.close();}
    await q('close-tapes').click();
    const wrong=Buffer.from(files[2].buffer);
    wrong[Math.floor(wrong.length/2)]^=0xff;
    await q('show-tapes').click();
    await q('tape-relink').setInputFiles([recipe,files[0],files[1],{...files[2],buffer:wrong}]);
    await q('tape-relink-status').filter({hasText:'Missing or mismatched selected file for tape slot b.'}).waitFor({timeout:15000});
    assert.equal((await requests()).length,1);
    assert.equal(await q('name-b').textContent(),b2.name);
    assert.equal(await q('start-b').inputValue(),'0.5');
    console.log('PASS simulated Mac portable B1/B2 grants, selection, names, cues and same-size rejection');
},'video');
