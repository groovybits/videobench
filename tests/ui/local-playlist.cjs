// SPDX-License-Identifier: LGPL-2.1-or-later
// A local playlist or media fragment must leave loaded recordings in place.
'use strict';
const assert=require('node:assert/strict');
const {execFileSync}=require('node:child_process');
const {readFileSync}=require('node:fs');

require('./local-player.cjs')(async(page,file)=>{
    const q=id=>page.locator('#'+id);
    const requests=[];
    page.on('request',r=>{
        if (/\.(?:m3u8|m4s|ts)(?:[?#]|$)|\/init\.mp4/i.test(r.url())) requests.push(r.url());
    });
    await q('options-open').click();
    for (const id of ['auto-preview','auto-vmaf','auto-ai','auto-audio','auto-mux']) {
        await q(id).uncheck();
        await q(id).dispatchEvent('change');
        assert(!await q(id).isChecked());
    }
    await q('options-close').click();
    await page.evaluate(()=>{
        window.playAttempts=0;
        HTMLMediaElement.prototype.play=async()=>{window.playAttempts++;};
        window.Worker=class {constructor(){throw Error('Workers disabled during import')}};
    });
    // Explicit Scan A can inspect the program while automatic checks stay off.
    execFileSync('ffmpeg',['-nostdin','-v','error','-n','-i',file('sound-a.mp4'),'-i',file('sound-b.mp4'),
        '-map','0:v','-map','0:a','-map','1:a','-c','copy','-mpegts_service_id','101',file('program.ts')]);
    async function scan() {
        await q('ts-scan-a').setInputFiles(file('program.ts'));
        await page.waitForFunction(()=>document.querySelector('#ts-video-a').value==='101:256' &&
            document.querySelector('#ts-listen-a').options.length===3 && !document.querySelector('#play-a').disabled);
        assert.equal(await q('ts-listen-a').inputValue(),'');
        await q('ts-listen-a').selectOption('258');
    }
    await scan();
    await q('b').setInputFiles([file('a.mp4'),file('sound-b.mp4')]);
    await q('variant').selectOption('1');
    const state=()=>page.evaluate(()=>{
        const el=id=>document.getElementById(id);
        return {
            a:el('name-a').textContent,b:el('name-b').textContent,
            program:el('ts-video-a').value,listen:el('ts-listen-a').value,
            variants:Array.from(el('variant').options,o=>o.textContent),index:el('variant').selectedIndex,
            pending:[el('a').files.length,el('b').files.length],
            playAttempts:window.playAttempts
        };
    });
    const before=await state();
    assert.equal(before.listen,'258');
    assert.equal(before.variants.length,2);
    assert.equal(before.index,1);
    assert.deepEqual(before.pending,[0,0]);
    assert.equal(before.playAttempts,0);
    async function unchanged(action) {
        const message=await q('status').textContent();
        assert.deepEqual(await state(),before,action+' changed the decks. '+message);
        assert.match(message,/HLS/i);
        assert.match(message,/\.ts\b/i);
        assert.deepEqual(requests,[]);
        console.log('PASS',action,message);
        // Both original variants must still load. Switching clears this warning
        // so the next rejection cannot pass on a stale message.
        await q('variant').selectOption('0');
        assert.equal(await q('name-b').textContent(),'a.mp4');
        await q('variant').selectOption('1');
        assert.deepEqual(await state(),before);
        assert.doesNotMatch(await q('status').textContent(),/HLS/i);
    }
    const buffer=readFileSync(file('sample.m3u8'));
    await q('a').setInputFiles({name:'LOCAL.M3U8',mimeType:'application/octet-stream',buffer});
    await unchanged('Uppercase playlist picker A');
    await q('b').setInputFiles({name:'playlist',mimeType:'application/vnd.apple.mpegurl',buffer});
    await unchanged('MIME-only playlist picker B');
    await q('pick-b').evaluate((zone,mp4)=>{
        const dataTransfer=new DataTransfer();
        const bytes=Uint8Array.from(atob(mp4),c=>c.charCodeAt(0));
        dataTransfer.items.add(new File([bytes],'new.mp4',{type:'video/mp4'}));
        dataTransfer.items.add(new File(['#EXTM3U\n#EXTINF:2,\npart.ts\n'],'sample.m3u8'));
        zone.dispatchEvent(new DragEvent('drop',{dataTransfer,bubbles:true,cancelable:true}));
    },readFileSync(file('sound-a.mp4'),'base64'));
    await unchanged('Mixed drop B');
    await q('b').setInputFiles([file('sound-a.mp4'),file('sample0.m4s')]);
    await unchanged('Mixed fragment picker B');
    await q('a').setInputFiles(file('sample0.m4s'));
    await unchanged('Fragment picker A');
    await scan();
    assert.deepEqual(await state(),before);
    assert.deepEqual(requests,[]);
    console.log('PASS explicit TS scan, program 101, monitor PID 258, two B variants, no playback or segment requests');
});
