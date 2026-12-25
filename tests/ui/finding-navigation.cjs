// Generated MPEG-TS packets and the existing demo. No personal files.
const assert=require('node:assert/strict');
require('./browser.cjs')(async({p,click,done,requests})=>{
    const q=id=>p.locator('#'+id);
    const explain=async()=>{
        await click('tab-gsi');
        if (!await q('gi-review').evaluate(el=>el.open)) await p.locator('#gi-review summary').click();
        await click('gi-read');
        await click('gi-reference-label');
    };
    const note=re=>q('gi-notes').locator('button').filter({hasText:re});
    await require('./test-card.cjs')(p);await done();
    await explain();
    const audio=note(/Both soundtracks/);
    const label=await audio.innerText();
    assert.match(label,/\+125\.0 ms at A 1\.700 s/);
    const pair=label.match(/Inspect pair (\d+)/)[1];
    await audio.click();
    assert.equal(await q('timeline').inputValue(),pair);
    assert(await q('inspect-drift').evaluate(e=>e===document.activeElement));
    await click('next');
    await click('inspect-drift');
    assert.equal(await q('timeline').inputValue(),pair);
    await click('clear');await done();
    assert.equal(await q('gi-notes').textContent(),'');
    // Deck A has one continuity jump, B a short tail. Neither has a PTS map.
    for(const side of ['a','b']) {
        const bytes=Buffer.alloc(188*960+(side==='b'?37:0),255);
        for(let n=0;n*188<bytes.length;n++)
            bytes.set([0x47,1,0,16+((n+(side==='a' && n>=45?2:0))&15)],n*188);
        await q('ts-scan-'+side).setInputFiles({name:side+'.ts',mimeType:'video/mp2t',buffer:bytes});
        await q('report-mux-'+side).filter({hasText:/960 packets/}).waitFor({state:'attached'});
    }
    await explain();
    const cc=note(/expected 13, saw 15/);
    assert.match(await cc.innerText(),/packet 45 .*byte 8460 .*PID 256.*No verified picture map/);
    await cc.click();
    assert.equal(await q('ts-meter').getAttribute('data-side'),'a');
    assert(await q('ts-traffic').isVisible());
    assert.match(await q('ts-traffic').getAttribute('aria-label'),/Selected section 5 of 96/);
    await click('tab-gsi');
    await note(/37 extra bytes/).click();
    assert.equal(await q('ts-meter').getAttribute('data-side'),'b');
    assert(await q('ts-traffic').isVisible());
    assert.match(await q('ts-finding').innerText(),/Partial packet 960 .*byte 180480/);
    await click('ts-side-a');
    assert(await q('ts-finding').isHidden());
    await click('tab-report');
    await q('report-mux-b').locator('button').click();
    assert.equal(await q('ts-meter').getAttribute('data-side'),'b');
    assert.deepEqual(requests,[]);
    console.log('PASS drift window to pair, CC jump, tail, deck selection, reset and no unverified picture seek.');
});
