// SPDX-License-Identifier: LGPL-2.1-or-later
// Exercise the ordinary packet scanner and separate saved transport reports.
// Only the compact cue rows are synthetic. The SEI report is an existing reel.
const assert=require('node:assert/strict');
const {join}=require('node:path');

async function check(page) {
    const q=id=>page.locator('#'+id);
    const tab=key=>q('ts-tab-'+key).click();
    const read=async doc=>{
        await q('ts-file').setInputFiles({name:'recorded.json',mimeType:'application/json',
            buffer:Buffer.from(JSON.stringify(doc))});
        await q('ts-selector').waitFor();
        await q('ts-close').click();
    };
    await q('tab-ts').click();
    assert.equal(await q('ts-tabs').getByRole('tab').count(),9);
    await tab('tr290');
    await q('ts-panel-tr290').locator('[data-go-scan]').click();
    const [chooser]=await Promise.all([page.waitForEvent('filechooser'),q('ts-pick-b').click()]);
    await chooser.setFiles(join(__dirname,'../../lab/videobench/candle-example-297.ts'));
    await q('ts-packets').filter({hasText:'297'}).waitFor();
    await tab('tr290');
    const tr=await q('ts-scan-tr290').innerText();
    assert.match(tr,/Deck B.*Whole scan/);
    assert.match(tr,/297 packets · 0–296/);
    assert.match(tr,/Continuity errors · 2/);
    assert.match(tr,/TEI flags · 3/);
    assert.match(tr,/PAT\/PMT CRC errors · 0/);
    assert.match(tr,/Packet 141 · PID 256 · CC expected 4, saw 5/);
    assert.match(tr,/Packet 296 · PID 257 · TEI/);
    console.log('PASS',tr);
    const state=async()=>Promise.all(['ts-program','ts-stream'].map(k=>q(k).inputValue()));
    const selected=await state();
    await tab('sei');
    assert.match(await q('ts-scan-sei').innerText(),/H\.264 · PID 256/);
    await q('ts-open-sei').click();
    const sample=await import('../../lab/videobench/demo-flash.js');
    const doc=JSON.parse(sample.report);
    await read(doc);
    await q('ts-report-sei').filter({hasText:'Files unverified'}).waitFor();
    const sei=await q('ts-report-sei').innerText();
    assert.equal(sei.match(/47 SEI messages · 46 pictures with caption markers/g)?.length,2);
    // Report rows are in packet order. Presentation starts before pictures 18 and 33.
    assert.match(sei,/First marked picture 16 · Packet 243 · PTS 180000/);
    assert.match(sei,/First marked picture 31 · Packet 463 · PTS 225000/);
    console.log('PASS',sei);
    await q('ts-open-sei').click();
    await q('ts-sei').locator('article').first().waitFor();
    // Restore the two original recordings from the bundled reel. Verify
    // the actual files, then replace B with different bytes of the same size.
    const raw=require('node:zlib').gunzipSync(Buffer.from(sample.default,'base64'));
    const inputs=doc.decks.map((deck,i)=>{
        const blocks=[];
        for (let j=i*8192;j<raw.length;j+=16384) blocks.push(raw.subarray(j,j+8192));
        return {name:sample.names[i],mimeType:'video/mp2t',buffer:Buffer.concat(blocks).subarray(0,deck.bytes)};
    });
    await q('ts-a').setInputFiles(inputs[0]);
    await q('ts-b').setInputFiles(inputs[1]);
    await q('ts-status').filter({hasText:'Both recordings match'}).waitFor();
    await page.setViewportSize({width:320,height:820});
    await q('ts-next').click();
    assert.equal(await q('ts-position').inputValue(),'1');
    await q('ts-close').click();
    assert.match(await q('ts-report-sei').innerText(),/Files verified/);
    await q('ts-report-sei').getByRole('button', {name: /^Go to B picture 0 · Packet 3 · Byte 646 · Exact PTS 132000$/}).click();
    await page.locator('#ts-view[open]').waitFor();
    assert.equal(await q('ts-position').inputValue(),'0');
    const source=q('ts-deck-1');
    assert.equal(await source.getByRole('heading').innerText(),'B · Picture 0');
    assert.deepEqual((await source.locator('dd').allTextContents()).slice(0,5),
        [doc.decks[1].program,doc.decks[1].pid,132000,3,564].map(String));
    inputs[1].buffer[188]^=1;
    await q('ts-b').setInputFiles(inputs[1]);
    await q('ts-status').filter({hasText:'Recording B does not match'}).waitFor();
    await q('ts-report-sei').getByRole('heading', {name: /Only recording A verified/}).waitFor();
    assert.equal(await q('ts-report-sei').getByRole('button', {name: /^Go to A picture/}).count(),1);
    assert.equal(await q('ts-report-sei').getByRole('button', {name: /^Go to B picture/}).count(),0);
    await q('ts-verify').locator('summary').click();
    await q('ts-unverify').click();
    assert.match(await q('ts-report-sei').innerText(),/Files unverified/);
    console.log('PASS verified original files, same-size B substitution refused, explicit report-only fallback.');
    await q('ts-close').click();
    await tab('scte35');
    assert.match(await q('ts-report-scte35').innerText(),/Cues 0 · Section errors 0/);
    // A report without cue or SEI coverage must never read as a measured zero.
    const decks=['a','b'].map(letter=>({sha256:letter.repeat(64),bytes:120*188,program:7,pid:256,
        frames:[[0,0,0,0,null,'Packet']],transport:{pids:[[256,119,0,0,0],[500,1,0,0,0]],
            events:[],tables:[],pcr:[],rates:[],window:null}}));
    decks[0].transport.cues=[[110,110,500,'Out',77,45000,90000,135000,90000,1]];
    decks[0].transport.cue_errors=[];
    decks[1].transport.cue_errors=[[111,111,500,'crc']];
    await q('ts-open-scte35').click();
    await read({format:doc.format,decks,pairs:[]});
    await q('ts-report-scte35').filter({hasText:'CRC mismatch'}).waitFor();
    const cues=await q('ts-report-scte35').innerText();
    assert.match(cues,/PID 500 · Out · Event 77 · Adjusted PTS 135000/);
    assert.match(cues,/Cues unreported · Section errors 1/);
    assert.match(cues,/Packet 111 · PID 500 · CRC mismatch/);
    console.log('PASS synthetic saved rows',cues);
    await q('ts-open-scte35').click();
    await q('ts-cue-label').filter({hasText:'Event 77'}).waitFor();
    await q('ts-close').click();
    await tab('sei');
    assert.match(await q('ts-report-sei').innerText(),/SEI unreported/);
    assert.deepEqual(await state(),selected);
    for(const key of ['tr290','scte35','sei']) {
        await tab(key);
        assert(await q('ts-panel-'+key).evaluate(n=>n.clientWidth>=n.scrollWidth-1 && document.documentElement.scrollWidth<=innerWidth+1));
    }
    await q('ts-open-sei').click();
    await q('ts-clear').click();
    await q('ts-close').click();
    assert(await q('ts-report-sei').isHidden());
    assert(await q('ts-report-scte35').isHidden());
    await tab('tr290');
    assert.equal(await q('ts-scan-tr290').innerText(),tr);
    console.log('PASS saved report separate from Scan B, unreported distinct from zero, 320 px, selection unchanged.');
}
module.exports=check;
if (require.main===module) require('./local-player.cjs')(check,'empty');
