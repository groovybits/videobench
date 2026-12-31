// Exercise only local source selection and the working tape. No analysis or autoplay.
'use strict';
const assert=require('node:assert/strict');
const {selectReel}=require('./test-card.cjs');
require('./local-player.cjs')(async p=>{
    const q=id=>p.locator('#'+id);
    const key=side=>q('keep-take-'+side),take=side=>q('tape-take-'+side);
    const label=side=>q('name-'+side).textContent();
    await p.setViewportSize({width:375,height:812});
    await q('options-open').click();
    for(const id of ['auto-preview','auto-vmaf','auto-audio','auto-mux','auto-ai']){
        await q(id).uncheck();
        await q(id).dispatchEvent('change');
    }
    await q('options-close').click();
    async function movie(kind,button) {
        await selectReel(p,kind);
        await q(button).click();
        await q('encoder-close').waitFor({state:'visible',timeout:15000});
        await q('encoder-close').click();
        await q('encoder-view').waitFor({state:'hidden'});
    }
    async function keep(side,id){
        assert(await key(side).isHidden());
        assert(await take(side).isVisible() && await take(side).isEnabled());
        const name=await label(side);
        assert.equal(await take(side).locator('option:checked').textContent(),name);
        await take(side).selectOption('keep');
        assert(await key(side).isHidden());
        assert.equal(await take(side).inputValue(),String(id));
        assert((await take(side).locator('option:checked').textContent()).includes(name));
        assert.equal(await label(side),name);
        for (const key of ['a','b'])
            assert.equal(await take(key).locator('option:not([value="keep"])').count(),id+1);
    }
    await movie('compressed','demo-copy');
    await keep('a',1);
    await movie('river','demo-encode');
    await keep('a',2);
    await take('b').selectOption('1');
    assert.equal(await label('b'),'VideoBench-compressed.mp4');
    assert(await key('b').isHidden());
    const file=await p.evaluate(async()=>(await import('./demo-compressed.js')).default);
    await q('b').setInputFiles({name:'VideoBench-compressed.mp4',mimeType:'video/mp4',buffer:Buffer.from(file,'base64')});
    await keep('b',3);
    assert.equal(await take('a').inputValue(),'2');
    await q('eject-b').click();
    assert(await key('b').isHidden());
    assert.equal(await take('b').inputValue(),'');
    await take('b').selectOption('2');
    assert.equal(await label('b'),await label('a'));
    assert(await key('b').isHidden());
    // A fresh copy of the same named reel must remain addable while the decks
    // are locked. Hold the local queue before any processing can start.
    assert.equal(await p.locator('meta[name="videobench-queue"]').getAttribute('content'),'home');
    const events=[];
    await p.route('**/_queue/*',route=>{
        const action=new URL(route.request().url()).pathname.split('/').pop();
        events.push(action);
        return route.fulfill({json:{ticket:'q'.repeat(32),position:1,limit:1}});
    });
    await selectReel(p,'compressed');
    await q('demo-run').click();
    await p.waitForFunction(()=>document.getElementById('status').textContent.includes('Queued'));
    assert.equal(await label('a'),'VideoBench-master.mp4');
    assert.equal(await label('b'),'VideoBench-compressed.mp4');
    for(const side of ['a','b'])
        assert.equal(await take(side).locator('option:enabled').count(),1);
    await keep('a',4);
    await keep('b',5);
    assert(!events.includes('release'),'Keeping a source should leave the active task alone');
    assert(await take('a').isDisabled() && await take('b').isDisabled());
    await q('stop').click();
    await p.waitForFunction(()=>!document.getElementById('tape-take-a').disabled);
    assert.equal(await take('a').inputValue(),'4');
    assert.equal(await take('b').inputValue(),'5');
    assert.equal(events.filter(s=>s==='release').length,1);
    // Keep a plain local clip while Play is still waiting for its slot.
    await q('a').setInputFiles({name:'New file.mp4',mimeType:'video/mp4',buffer:Buffer.from(file,'base64')});
    await q('play-a').click();
    await p.waitForFunction(()=>document.getElementById('status').textContent.includes('Queued'));
    await keep('a',6);
    assert.equal(events.filter(s=>s==='release').length,1);
    await q('stop').click();
    await p.waitForFunction(()=>!document.getElementById('tape-take-a').disabled);
    assert.equal(await take('a').inputValue(),'6');
    assert.equal(await take('b').inputValue(),'5');
    assert.equal(events.filter(s=>s==='release').length,2);
    await q('encoder-open-b').click();
    assert.equal(await q('encoder-from').inputValue(),'a');
    await q('encoder-from').selectOption('b');
    assert.equal(await q('encoder-from').inputValue(),'b');
    assert.equal(await q('encoder-to').inputValue(),'b');
    await q('encoder-close').click();
    console.log('PASS movies, fresh same-name picks, queued reels, Play and B destination');
},'empty');
