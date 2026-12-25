// One browser profile for tape persistence, then a mocked Mac File menu bridge.
const assert=require('node:assert/strict');
const localPlayer=require('./local-player.cjs');

localPlayer(async(page,file)=>{
    const q=id=>page.locator('#'+id);
    const shelf=q('tape-window');
    const card=q('local-tapes').locator('article').filter({hasText:'Reference at half a second'});
    const desktop={width:1400,height:980};
    async function openShelf() {
        await q('show-tapes').click();
        await shelf.waitFor();
    }

    await q('a').setInputFiles(file('a.mp4'));
    await q('start-a').fill('0.5');
    await openShelf();
    assert(await q('mac-open-tape').isHidden());
    assert(await q('mac-save-tape').isHidden());
    await q('tape-title').fill('Reference at half a second');
    await q('save-tape').click();
    await card.waitFor();
    await card.locator('canvas[data-ready]').waitFor();
    await q('shelf-a').locator('canvas[data-ready]').waitFor();
    assert.match(await card.innerText(),/a\.mp4/);

    await page.setViewportSize({width:390,height:844});
    await page.reload();
    assert.notEqual(await q('name-a').textContent(),'a.mp4');
    await openShelf();
    await q('storage-help').locator('summary').click();
    assert.match(await q('storage-help').innerText(),/Clearing site data can erase this shelf/);
    await q('storage-help').locator('summary').click();
    await card.scrollIntoViewIfNeeded();
    await card.locator('canvas[data-ready]').waitFor();
    await card.getByRole('button',{name:'Load',exact:true}).click();
    await shelf.waitFor({state:'hidden'});
    assert.equal(await q('name-a').textContent(),'a.mp4');
    assert.equal(await q('start-a').inputValue(),'0.5');

    await page.addInitScript(()=>{
        window.tapeRequests=[];
        window.webkit={messageHandlers:{videoBenchCapture:{async postMessage(message) {
            if(message.op==='openLocalTape' || message.op==='saveLocalTape')window.tapeRequests.push(message);
            return true;
        }}}};
    });
    await page.setViewportSize(desktop);
    await page.reload();
    await q('a').setInputFiles(file('a.mp4'));
    await openShelf();
    await q('mac-open-tape').click();
    if(await shelf.isHidden())await openShelf();
    await q('mac-save-tape').click();
    assert.deepEqual(await page.evaluate(()=>window.tapeRequests),[{op:'openLocalTape'},{op:'saveLocalTape'}]);
    console.log('PASS tape shelf · save on desktop, recall on mobile · Mac open and save requests');
});
