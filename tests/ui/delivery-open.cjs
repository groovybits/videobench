// SPDX-License-Identifier: LGPL-2.1-or-later
// Generate the package locally, then exercise the same picker as a saved delivery.
const assert=require('node:assert/strict');
const {execFileSync}=require('node:child_process');
const {readFileSync}=require('node:fs');
const {join}=require('node:path');

function delivery(fixture) {
    const source=fixture('source.mp4'), sweep=fixture('sweep'), output=fixture('delivery');
    const tool=(name,...args)=>execFileSync('python3',['-B',join(__dirname,'../../tools',name),...args]);
    execFileSync('ffmpeg',['-nostdin','-v','error','-n','-f','lavfi','-i',
        'testsrc2=size=320x180:rate=24:duration=3','-an','-c:v','libx264','-threads','2','-g','24','-bf','0',source]);
    tool('encode-variants.py',source,sweep,'--seconds','3',
        '--variant','18:veryfast:24:0','--variant','26:veryfast:24:0');
    tool('package-variants.py','--sweep',sweep,'--output',output,'--segment-seconds','1');
    return ['receipt.json','VB01.ts','VB02.ts'].map(name=>({
        name,mimeType:name.endsWith('.ts')?'video/mp2t':'application/json',
        buffer:readFileSync(join(output,name))
    }));
}

require('./browser.cjs')(async({p,fixture,click,done,requests})=>{
    const q=id=>p.locator('#'+id);
    const files=delivery(fixture), picker=q('delivery-files'), choice=q('delivery-select');
    const receipt=JSON.parse(files[0].buffer);
    async function openShelf() {
        await done();
        await click('show-tapes');
        await q('tape-window').waitFor();
        const collapsed=picker.locator('xpath=ancestor::details[not(@open)]/summary');
        if (await collapsed.count()) await collapsed.click();
    }
    async function load(side,id) {
        await choice.selectOption(id);
        const row=receipt.variants.find(v=>v.id===id);
        const bytes=files.find(f=>f.name===row.transport).buffer.length;
        const kbps=bps=>(bps/1000).toFixed(1)+' kb/s';
        const avg=kbps(bytes*8/3); // Known three-second recording, including TS overhead.
        assert.equal(await choice.locator('option:checked').textContent(),id+' · 320×180 · TS avg '+avg);
        const stats=await q('delivery-stats').textContent();
        assert(await q('delivery-ready').evaluate(el=>el.scrollWidth<=el.clientWidth+1));
        assert.equal(await q('delivery-stats').getAttribute('aria-live'),'polite');
        assert(stats.includes('TS file avg '+avg+' over 3 s of video'),stats);
        assert(stats.includes('HLS avg '+kbps(row.average_bandwidth)+' · HLS peak '+kbps(row.bandwidth)),stats);
        await click('delivery-'+side);
        await q('tape-window').waitFor({state:'hidden'});
        await q('name-'+side).filter({hasText:id+'.ts'}).waitFor({state:'attached'});
    }
    async function checkPair() {
        assert.match(await q('name-a').textContent(),/VB01\.ts/);
        assert.match(await q('name-b').textContent(),/VB02\.ts/);
        assert.equal(await q('count').textContent(),'72',await q('status').textContent());
        assert(await q('download').isEnabled());
    }

    await openShelf();
    await picker.setInputFiles(files);
    await load('a','VB01');
    await openShelf();
    await load('b','VB02'); // The shelf must remember the other rendition.
    await p.locator('#download:enabled').waitFor({state:'attached',timeout:30000});
    await checkPair();

    // Keep names and sizes identical. Only a content check can detect this edit.
    await openShelf();
    files[2].buffer[files[2].buffer.length-1]^=1;
    await picker.setInputFiles(files);
    await q('delivery-status').filter({hasText:/\bchanged\b|mismatch|does not match|doesn.t match|failed verification|could not verify|wrong hash/i}).waitFor();
    await click('close-tapes');
    await checkPair();
    assert.deepEqual(requests,[]);
    console.log('PASS TapeDeck delivery · two local renditions, 72 automatic pairs, changed TS rejected with both decks intact');
},{reels:true});
