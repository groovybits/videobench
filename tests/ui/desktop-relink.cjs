// SPDX-License-Identifier: LGPL-2.1-or-later
'use strict';
const assert=require('node:assert/strict');
const {readFileSync}=require('node:fs');

require('./local-player.cjs')(async(page,fixture)=>{
    const {exportRecipe}=await import('../../lab/videobench/tape-recipe.js');
    const {packTapeSet}=await import('../../lab/videobench/result-store.js');
    const q=id=>page.locator('#'+id);
    const movie=(name,bytes)=>new File([bytes],name,{type:'video/mp4'});
    const a=movie('Master.mp4',readFileSync(fixture('a.mp4')));
    const bytes=readFileSync(fixture('b.mp4'));
    const b=movie('Selected.mp4',bytes);
    const extras=Array.from({length:6},(_,i)=>
        movie('Take '+(i+1)+'.mp4',Buffer.concat([bytes,Buffer.from([0,0,0,9,102,114,101,101,i])])));
    const media={a,b};
    const card={originalFiles:true,decks:'ab',a:'.125',b:'.5',span:'1',
        pictureFit:{target:[1280,720],kernel:'lanczos',a:{range:'full',crop:[2,0,0,0]},
            b:{range:'limited',crop:[0,0,4,0]}}};
    packTapeSet(card,media,[{file:a,id:1,role:'source',parent:null},
        ...[b,...extras].map((file,i)=>({file,id:i+2,role:'encode',parent:1}))]);
    const manifest=await exportRecipe(card,media);
    const recipe={name:'recipe.json',mimeType:'application/json',buffer:Buffer.from(JSON.stringify(manifest))};
    const originals=await Promise.all([extras[0],b,...extras.slice(1),a].map(async file=>({
        name:file.name,mimeType:file.type,buffer:Buffer.from(await file.arrayBuffer())
    })));
    await page.addInitScript(()=>{
        window.grants=[];
        window.webkit={messageHandlers:{videoBenchCapture:{postMessage:async request=>{
            window.grants.push(request);
            return true;
        }}}};
    });
    await page.reload();
    await q('options-open').click();
    await q('auto-preview').uncheck();
    await q('options-close').click();
    await q('show-tapes').click();
    await q('tape-relink').setInputFiles([...originals,recipe]);
    await q('tape-window').waitFor({state:'hidden'});
    assert.equal(await q('name-a').textContent(),a.name);
    assert.equal(await q('name-b').textContent(),b.name);
    assert.equal(await q('start-b').inputValue(),'0.5');
    assert.equal(await q('crop-b').inputValue(),'0,0,4,0');
    assert(await q('picture-on').isChecked());
    assert(await q('tape-review').evaluate(el=>el.hidden));
    const request=await page.evaluate(()=>grants.find(g=>g.op==='selectRecipe' && !g.discard));
    assert.deepEqual(request.b.map(file=>file.name),[b,...extras.slice(0,5)].map(file=>file.name));
    assert.deepEqual(Object.keys(request.a).sort(),['modified','name','size']);

    // A missing intermediate take must not disturb the playing comparison.
    const videos=q('originals').locator('video');
    await videos.evaluateAll(async elements=>{
        await Promise.all(elements.map((video,i)=>new Promise(resolve=>{
            video.pause();
            video.addEventListener('seeked',resolve,{once:true});
            video.currentTime=i ? 0.4 : 0.3;
        })));
    });
    const positions=await videos.evaluateAll(elements=>elements.map(video=>video.currentTime));
    await q('show-tapes').click();
    await q('tape-relink').setInputFiles([recipe,...originals.filter(file=>file.name!==extras[2].name)]);
    await q('tape-relink-status').filter({hasText:'Missing or mismatched selected file for tape slot'}).waitFor();
    assert.equal(await q('name-a').textContent(),a.name);
    assert.equal(await q('name-b').textContent(),b.name);
    assert.deepEqual(await videos.evaluateAll(elements=>elements.map(video=>video.currentTime)),positions);
    assert.equal(await page.evaluate(()=>grants.filter(g=>g.op==='selectRecipe' && !g.discard).length),1);
    page.once('dialog',dialog=>dialog.accept());
    await q('tape-relink').setInputFiles([recipe,...originals]);
    await q('tape-window').waitFor({state:'hidden'});
    assert.equal(await q('name-a').textContent(),a.name);
    assert.equal(await q('name-b').textContent(),b.name);

    await q('variant').selectOption('1');
    await q('name-b').filter({hasText:extras[0].name}).waitFor();
    await q('variant').selectOption('0');
    await q('name-b').filter({hasText:b.name}).waitFor();
    assert.equal(await q('crop-b').inputValue(),'0,0,4,0');

    await q('show-tapes').click();
    const group=q('tape-relink-take');
    await group.locator('option').filter({hasText:extras[5].name}).waitFor({state:'attached'});
    page.once('dialog',dialog=>dialog.dismiss());
    await q('tape-relink').setInputFiles([recipe,...originals]);
    await q('tape-relink-status').filter({hasText:'Recipe cancelled'}).waitFor();
    assert.equal(await q('name-b').textContent(),b.name);
    assert.equal(await q('variant').inputValue(),'0');
    assert.equal(await page.evaluate(()=>grants.filter(g=>g.op==='selectRecipe' && !g.discard).length),2);

    const wrong=Buffer.from(originals[1].buffer);
    wrong[wrong.length-1]^=1;
    await q('tape-relink').setInputFiles([recipe,...originals.map((file,i)=>i===1?{...file,buffer:wrong}:file)]);
    await q('tape-relink-status').filter({hasText:'Missing or mismatched selected file for tape slot b.'}).waitFor();
    assert.equal(await q('name-b').textContent(),b.name);
    assert.equal(await page.evaluate(()=>grants.filter(g=>g.op==='selectRecipe' && !g.discard).length),2);

    await group.selectOption({label:extras[5].name});
    const [picker]=await Promise.all([page.waitForEvent('filechooser'),q('tape-relink-reselect').click()]);
    assert(picker.isMultiple());
    assert.equal(await page.evaluate(()=>window.groovyDeckPicker),'tape-relink');
    page.once('dialog',dialog=>dialog.accept());
    await picker.setFiles(originals);
    await q('tape-window').waitFor({state:'hidden'});
    assert.equal(await q('name-b').textContent(),extras[5].name);
    assert.equal(await q('name-a').textContent(),a.name);

    // Keep the generated progressive clip playable while changing its fingerprint.
    const originalA=originals.find(file=>file.name===a.name);
    const correctedA={...originalA,name:'Corrected master.mp4',
        buffer:Buffer.concat([originalA.buffer,Buffer.from([0,0,0,9,102,114,101,101,1])])};
    const corrected=await exportRecipe({originalFiles:true,decks:'ab',a:card.a,b:card.b,span:card.span},
        {a:movie(correctedA.name,correctedA.buffer),b});
    const correctedRecipe={...recipe,buffer:Buffer.from(JSON.stringify(corrected))};
    const originalB=originals.find(file=>file.name===b.name);
    const picks=[correctedRecipe,originalB,correctedA];
    const grantCount=()=>page.evaluate(()=>grants.filter(g=>g.op==='selectRecipe' && !g.discard).length);
    const before=await grantCount();
    await q('show-tapes').click();
    await q('tape-relink').setInputFiles([recipe,...originals.map(file=>file===originalA?correctedA:file)]);
    await q('tape-relink-status').filter({hasText:'Missing or mismatched selected file for tape slot a.'}).waitFor();

    page.once('dialog',dialog=>dialog.dismiss());
    await q('tape-relink').setInputFiles(picks);
    await q('tape-relink-status').filter({hasText:'Recipe cancelled'}).waitFor();
    assert.equal(await q('name-a').textContent(),a.name);
    assert.equal(await q('name-b').textContent(),extras[5].name);
    assert.equal(await grantCount(),before);

    page.once('dialog',dialog=>dialog.accept());
    await q('tape-relink').setInputFiles(picks);
    await q('tape-window').waitFor({state:'hidden'});
    assert.equal(await q('name-a').textContent(),correctedA.name);
    assert.equal(await q('name-b').textContent(),b.name);
    assert.equal(await grantCount(),before+1);
    console.log('PASS desktop recipe relinks verified takes and requires fresh consent for a corrected original');
},'video');
