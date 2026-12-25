// SPDX-License-Identifier: LGPL-2.1-or-later
// Exercise the native tape bridge with A/V and video-only remuxes of
// the built-in MPTS. Only the original picker grants allow TS reads.
const assert=require('node:assert/strict');
const {execFileSync}=require('node:child_process');
const {createHash}=require('node:crypto');
require('./local-player.cjs')(async page=>{
    const q=id=>page.locator('#'+id);
    const mux=(await import('../../lab/videobench/demo-mpts.js')).default;
    const input=Buffer.from(mux,'base64');
    const tracks={a:{program:101,pid:256,leadingBytes:0},b:{program:202,pid:512,leadingBytes:11}};
    tracks.b.audioPID=513;
    const copies=[],decks=[];
    for(const [side,{program,pid}] of Object.entries(tracks)){
        const audioPID=tracks[side].audioPID;
        const buffer=execFileSync('ffmpeg',['-nostdin','-v','error','-i','pipe:0','-map','0:i:'+pid,
            ...(audioPID?['-map','0:i:'+audioPID,'-c:a','copy','-bsf:a','aac_adtstoasc']:['-an']),
            '-c:v','copy','-movflags','frag_keyframe+empty_moov','-f','mp4','pipe:1'],{input});
        const streams=JSON.parse(execFileSync('ffprobe',['-v','error','-count_packets','-show_entries',
            'stream=codec_name,codec_type,nb_read_packets','-of','json','pipe:0'],{input:buffer})).streams;
        assert.equal(streams.some(s=>s.codec_type==='audio' && s.codec_name==='aac' && +s.nb_read_packets>0),!!audioPID);
        const label='Reel (TS copy 1 · P'+program+(audioPID?'':' · video only')+').mp4';
        decks.push({side,label,ext:'mp4',bytes:buffer.length,sha256:createHash('sha256').update(buffer).digest('hex')});
        copies.push({name:side.toUpperCase()+'.mp4',mimeType:'video/mp4',buffer});
    }
    await page.addInitScript(({mux,tracks})=>{
        const bytes=atob(mux), granted={};
        window.packetReads=0;
        window.webkit={messageHandlers:{videoBenchCapture:{async postMessage(m){
            const t=tracks[m.side];
            if (m.op==='select') {
                granted[m.side]=m.name?.includes('TS copy 1 · P'+t.program+(t.audioPID?'':' · video only')+')');
                return true;
            }
            if (m.op!=='transportChunk') return false;
            window.packetReads++;
            if (!granted[m.side] || (m.offset && m.grant!==m.side)) throw Error('No original grant');
            const raw='\0'.repeat(t.leadingBytes)+bytes;
            return {...t,size:raw.length,grant:m.side,data:btoa(raw.slice(m.offset,m.offset+65536))};
        }}}};
    },{mux,tracks});
    const reload=async()=>{
        await page.reload();
        await q('native-tape-input').waitFor({state:'attached'});
    };
    await reload();
    await q('options-open').click();
    await q('auto-preview').uncheck();
    await q('options-close').click();
    for (const [i,{side,label}] of decks.entries()) {
        await q(side).setInputFiles({...copies[i],name:label});
        await q('report-mux-'+side).filter({hasText:'Original · 2 programs'}).waitFor({state:'attached'});
    }
    // B plays 202 even while the packet graph inspects program 101's audio.
    await q('tab-ts').click();
    await q('ts-tab-pids').click();
    await q('ts-side-b').click();
    await q('ts-program').selectOption('101');
    await q('ts-stream').selectOption('257');
    const settings=JSON.parse(await page.evaluate(()=>window.groovyTape.snapshot()));
    assert.deepEqual(settings.sides,['a','b']);
    assert.equal(settings.preview,null);
    for (const [side,{program,pid,leadingBytes}] of Object.entries(tracks)){
        const graph=settings.packets[side];
        assert.deepEqual([graph.scope,graph.program,graph.pid,graph.programs,graph.leadingBytes],
            ['original',program,pid,2,leadingBytes]);
        assert.equal(graph.sourceBytes,input.length+leadingBytes);
        assert.equal(graph.packets,input.length/188);
        const video=Array(96).fill(0);
        for(let i=0;i<graph.packets;i++) if((input.readUInt16BE(i*188+1)&8191)===pid)
            video[Math.floor(i*96/graph.packets)]++;
        assert.deepEqual(graph.video,video);
        assert.equal(graph.audioPID,tracks[side].audioPID);
        if (side==='b') {
            const audio=Array(96).fill(0);
            for(let i=0;i<graph.packets;i++) if((input.readUInt16BE(i*188+1)&8191)===513)
                audio[Math.floor(i*96/graph.packets)]++;
            assert.deepEqual(graph.audio,audio);
        } else assert(!('audio' in graph));
    }
    const tape={format:'groovy-tape/1',decks,settings};
    const open=async data=>{
        assert(await page.evaluate(json=>window.groovyTape.prepare(json),JSON.stringify(data)));
        await q('native-tape-input').setInputFiles(copies);
    };
    await reload();
    const changed=structuredClone(tape);
    changed.settings.packets.b=changed.settings.packets.a;
    await open(changed);
    await q('status').filter({hasText:'saved packet graph does not match'}).waitFor({state:'attached'});
    assert(await q('tape-review').isHidden());
    assert.equal(await page.evaluate(()=>window.groovyTape.snapshot()),null);
    await open(tape);
    const review=q('tape-review');
    await review.locator('details[open]').waitFor();
    for (const [side,{program,pid}] of Object.entries(tracks)){
        const panel=review.locator('.saved-packets[data-side='+side+']');
        assert((await panel.innerText()).includes('Saved original TS · Program '+program+' · Video PID '+pid));
        assert.equal(await panel.locator('canvas').count(),side==='b'?3:2);
        assert.equal((await panel.innerText()).includes('Audio PID 513'),side==='b');
        const slider=panel.getByRole('slider'), graph=settings.packets[side];
        await slider.fill('62');
        const text=await slider.getAttribute('aria-valuetext');
        assert(text.includes(graph.video[61]+'/'+graph.bins[61]+' video packets'),text);
        if (side==='b') assert(text.includes(graph.audio[61]+'/'+graph.bins[61]+' audio packets'),text);
        assert.match(text,/83\.33 ms peak PCR spacing/);
    }
    assert.equal(await page.evaluate(()=>window.packetReads),0,'No TS grant survives the folder reopen');
    assert.equal(await q('count').textContent(),'');
    console.log('PASS mocked Mac MPTS grants, AAC and video-only remuxes, restored PID 513, original packet charts and swapped-program rejection');
},'empty');
