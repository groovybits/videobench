// SPDX-License-Identifier: LGPL-2.1-or-later
// Older shelves retained the selected video and its receipt, without the
// original multiplex. Use a generated transport reel and no analysis.
'use strict';
const assert=require('node:assert/strict');
require('./local-player.cjs')(async(page,fixture)=>{
    const q=id=>page.locator('#'+id);
    const row=title=>q('local-tapes').locator('article').filter({hasText:title});
    const receipt=await page.evaluate(async()=>{
        const {default:data}=await import('./demo-mpts.js');
        const {selectTransportVideo}=await import('./transport-picture.js');
        const {saveProgram,saveTapeMedia}=await import('./result-store.js');
        const file=new File([Uint8Array.from(atob(data),c=>c.charCodeAt(0))],'multiplex.ts');
        const selection={file,program:202,pid:512};
        const video=await selectTransportVideo(file,selection.program,selection.pid);
        const pick=await saveProgram({file,selection,video,options:[selection]},video);
        const card={id:crypto.randomUUID(),created:Date.now(),title:'Legacy program',summary:'Deck A',
            originalFiles:true,decks:'a',a:'0.5',b:'0',span:'',report:null,transport:{a:pick}};
        await saveTapeMedia(card,{a:video});
        return pick;
    });
    assert.equal(receipt.kind,'selected-video');
    assert.notEqual(receipt.sourceHash,receipt.playedHash);
    async function load(title) {
        await page.reload();
        await q('options-open').click();
        for (const id of ['auto-preview','auto-vmaf','auto-audio','auto-ai','auto-mux']) await q(id).uncheck();
        await q('auto-vmaf').dispatchEvent('change');
        await q('options-close').click();
        await q('show-tapes').click();
        await row(title).getByRole('button',{name:'Load',exact:true}).click();
        await q('tape-window').waitFor({state:'hidden'});
        await page.waitForFunction(()=>document.getElementById('ts-ready-a').textContent.includes('Saved video only'));
        assert.equal(await q('ts-video-a').inputValue(),'202:512');
        assert.equal(await q('start-a').inputValue(),'0.5');
        assert(await q('keep-take-a').isHidden(),'The original TS cannot be added from an isolated copy');
        assert.equal(await q('tape-take-a').inputValue(),'');
        assert.equal(await q('count').textContent(),'');
    }
    async function save(title,mixed) {
        await q('show-tapes').click();
        assert.match(await q('tape-message').textContent(),/only the saved video/);
        await q('tape-title').fill(title);
        await q('save-tape').click();
        await row(title).waitFor();
        assert.match(await row(title).innerText(),/Selected video only/);
        const saved=await page.evaluate(async name=>{
            const {tapeTransaction,loadTapeMedia}=await import('./result-store.js');
            const cards=await tapeTransaction('readonly',store=>store.getAll());
            const card=cards.find(c=>c.title===name);
            const media=await loadTapeMedia(card.id);
            return {pick:card.transport.a,keys:card.tapeSet?.members.map(m=>m.key) ?? [],
                bytes:media.a.size,extra:Object.keys(media).filter(k=>k.startsWith('v'))};
        },title);
        assert.deepEqual(saved.pick,receipt);
        assert.equal(saved.bytes,receipt.playedBytes);
        assert.deepEqual(saved.keys,mixed?['b']:[]);
        assert.deepEqual(saved.extra,[]);
    }
    await load('Legacy program');
    await save('Video alone',false);
    await load('Video alone');
    await q('b').setInputFiles(fixture('b.mp4'));
    await q('tape-take-b').selectOption('keep');
    await save('Video with another source',true);
    await load('Video with another source');
    assert.equal(await q('name-b').textContent(),'b.mp4');
    assert.equal(await q('tape-take-a').locator('option:not([value=""])').count(),1);
    assert.match(await q('tape-take-b').inputValue(),/^[1-9]\d*$/);
    console.log('PASS resaved legacy video keeps its isolated stream, cue and receipt alongside a real source');
},'video');
