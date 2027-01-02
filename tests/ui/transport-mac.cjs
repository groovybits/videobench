// SPDX-License-Identifier: LGPL-2.1-or-later
// Generated recordings, original packet oracle, simulated Mac bridge and real
// player. The Swift test independently checks AVFoundation and the PES bytes.
const assert=require('node:assert/strict');
const {readFileSync}=require('node:fs');
const {execFileSync}=require('node:child_process');

require('./browser.cjs')(async ({p,fixture,click,done,requests})=>{
    const {transportClock}=await import('../../lab/videobench/transport.js');
    function recording(side,multi) {
        const path=fixture('clock-'+side+'.ts'), program=multi?202:101, pid=multi?258:256;
        execFileSync('ffmpeg',['-v','error','-nostdin','-n','-i',fixture('sound-a.mp4'),
            '-map','0:v','-map','0:a',...(multi?['-map','0:v','-map','0:a']:[]),
            '-c','copy','-program','program_num=101:st=0:st=1',
            ...(multi?['-program','program_num=202:st=2:st=3','-output_ts_offset','3']:[]),
            '-f','mpegts',path]);
        const {frames}=JSON.parse(execFileSync('ffprobe',['-v','error','-select_streams','i:'+pid,
            '-show_entries','frame=pts,pkt_pos','-of','json',path]));
        const leadingBytes=multi?11:0;
        const bytes=Buffer.concat([Buffer.alloc(leadingBytes),readFileSync(path)]);
        const picturePackets=frames.slice(0,multi?9:8)
            .map(f=>[f.pts-frames[0].pts,f.pts,+f.pkt_pos+leadingBytes]);
        return {bytes,size:bytes.length,program,pid,audioPID:pid+1,picturePackets,leadingBytes};
    }
    function deck(recording,decoded,faultIndex) {
        const {bytes,...fields}=recording, picturePackets=fields.picturePackets.slice(0,decoded);
        const data=Buffer.from(bytes);
        let fault;
        if(faultIndex!==undefined) {
            const [,pts,byte]=picturePackets[faultIndex];
            assert.equal(data[byte],0x47);
            assert.equal(data.readUInt16BE(byte+1)&8191,fields.pid);
            assert(data[byte+1]&64,'Fault must be at the selected video PES start');
            assert(data[byte+3]&16,'PES start must carry payload');
            const expected=data[byte+3]&15, observed=(expected+2)&15;
            fault={pts,byte,packet:(byte-fields.leadingBytes)/188,expected,observed};
            // Shift this PID's counters from the PES start onward so there is
            // one measured CC jump and the packet and PTS coordinates stay put.
            for(let offset=byte;offset<data.length;offset+=188) {
                if((data.readUInt16BE(offset+1)&8191)===fields.pid)
                    data[offset+3]=(data[offset+3]&240)|(((data[offset+3]&15)+2)&15);
            }
            picturePackets.splice(4,1); // Deliberately leave one timestamp unresolved.
        }
        return {...fields,decoded,fault,picturePackets,data:data.toString('base64')};
    }
    const a=deck(recording('a',false),8), multi=recording('b',true);
    const b=deck(multi,8,6), unpaired=deck(multi,9,8);
    const clock=transportClock(b), meta={decoded:8};
    assert.equal(clock.locate({timeUs:41667},meta).pts,b.picturePackets[1][1]);
    assert.equal(clock.locate({timeUs:41668},meta),null);
    assert.equal(clock.locate({timeUs:41667},{...meta,seek:true}),null);
    assert.equal(clock.locate({timeUs:41667},{}),null);
    assert.equal(clock.locate({timeUs:166667},meta),null);
    const field={timeUs:62500,origin:{sourcePts:3750,field:'bottom'}};
    assert.equal(clock.locate(field,{...meta,scan:{timeBase:'1/90000'}}).pts,b.picturePackets[1][1]);
    assert.equal(clock.locate(field,{...meta,scan:{timeBase:'1/1000'}}),null);
    for (const bad of [[0,0,188],b.picturePackets[0],[30000,1,11],[30000,1,b.size]]) {
        assert.equal(transportClock({...b,picturePackets:[...b.picturePackets,bad]}),null);
    }

    await p.addInitScript(()=>{
        const frames={};
        window.webkit={messageHandlers:{videoBenchCapture:{async postMessage(m) {
            switch(m.op) {
                case 'select':case 'begin':case 'end':case 'current':return true;
                case 'transportChunk': {
                    const {data,...fields}=window.testTransportDecks[m.side];
                    if(m.offset && m.grant!==m.side)throw Error('Wrong grant');
                    return {...fields,grant:m.side,data:btoa(atob(data).slice(m.offset,m.offset+32768))};
                }
                case 'inspect':return {width:320,height:180,
                    durationUs:Math.round(window.testTransportDecks[m.side].decoded*1e6/24)};
                case 'open': {
                    // Deterministic textured samples. Only the time mapping is under test.
                    const {width:w,height:h}=m;
                    frames[m.side]=Array.from({length:window.testTransportDecks[m.side].decoded},(_,i)=>{
                        const lines=[];
                        for(let y=0;y<h;y++) {
                            let line='';
                            for(let x=0;x<w;x++) {
                                const v=Math.round(125+100*Math.sin((1+(x>>4)+31*(y>>4))*(i+1)));
                                line+=String.fromCharCode(v,v,v,255);
                            }
                            lines.push(line);
                        }
                        return {us:Math.round(i*1e6/24),pixels:btoa(lines.join(''))};
                    });
                    return true;
                }
                case 'pull':return {frames:frames[m.side],done:true};
                default:throw Error('Unexpected native operation '+m.op);
            }
        }}}};
    });
    await p.reload();
    const el=id=>p.locator('#'+id), panel=el('ts-picture-map');
    async function load(candidate) {
        await done();
        await p.evaluate(decks=>{window.testTransportDecks=decks;},{a,b:candidate});
        for(const [id,d] of Object.entries({a,b:candidate})) {
            await el(id).setInputFiles({name:id+' (TS copy 1 · P'+d.program+').mp4',
                mimeType:'video/mp4',buffer:readFileSync(fixture('sound-'+id+'.mp4'))});
            await el('ts-meter-note').filter({hasText:/Original TS/}).waitFor();
        }
        await p.waitForFunction(() => document.querySelector('#count').textContent === '8',
            null, {timeout: 15000});
        await done();
        await click('tab-ts');
    }
    await load(b);
    const result=await panel.innerText();
    assert.match(result,/7\/8 pairs located/);
    assert.match(result,/A · Program 101 · Video PID 256 · Audio PID 257/);
    assert.match(result,/B · Program 202 · Video PID 258 · Audio PID 259/);
    const slider=panel.locator('input');
    await slider.press('Home');await slider.press('ArrowRight');
    assert.equal(await el('timeline').inputValue(),'2');
    for(const d of [a,b]) {
        const [,pts,byte]=d.picturePackets[1];
        assert((await panel.innerText()).includes('PTS '+pts+' · Packet '+(byte-d.leadingBytes)/188+' · Byte '+byte));
    }
    const canvas=()=>el('image').evaluate(e=>e.toDataURL());
    // Capture the actual matched picture before navigating away from it.
    await slider.press('Home');
    for(let i=1;i<7;i++) await slider.press('ArrowRight');
    assert.equal(await el('timeline').inputValue(),'7');
    const picture=await canvas();
    await p.evaluate(()=>{window.testDeckFiles=['a','b'].map(id=>document.getElementById(id).files[0]);});
    const settings=()=>p.evaluate(()=>Object.fromEntries(
        ['ts-video-a','ts-video-b','ts-listen-a','ts-listen-b','scan-a','scan-b','auto-mux']
            .map(id=>{const e=document.getElementById(id);return [id,e.type==='checkbox'?e.checked:e.value];})));
    const before=await settings();
    await el('ts-program').selectOption('101');
    assert.match(await panel.innerText(),/B · Program 202 · Video PID 258/);
    await slider.evaluate(e=>{e.value='5';e.dispatchEvent(new Event('input'));});
    assert.match(await panel.innerText(),/Sample 5 · Packet unavailable/);
    await click('next');
    assert.equal(await slider.inputValue(),'6');
    await slider.press('Home');
    assert.equal(await el('timeline').inputValue(),'1');
    assert.notEqual(await canvas(),picture);
    async function followCC(d,sample,outcome) {
        await click('ts-side-a');
        await click('tab-gsi');
        await p.locator('#gi-review[open] #gi-model').waitFor();
        await click('gi-read');
        if (!await el('gi-references').evaluate(e=>e.open)) await el('gi-reference-label').click();
        const note=el('gi-notes').locator('button').filter({hasText:/continuity counter expected/});
        const {packet,byte,pts,expected,observed}=d.fault;
        const evidence='packet '+packet+' · byte '+byte+' · PID 258 · continuity counter expected '+
            expected+', saw '+observed+'. Program 202 · nearest mapped sample '+sample+
            ' in this interval at packet '+packet+' · PTS '+pts+' (90 kHz).';
        assert.match(await note.innerText(),/Deck B .*1 mux error\./);
        assert((await note.innerText()).includes(evidence));
        assert.match(await note.innerText(),outcome);
        await note.click();
        assert.equal(await el('ts-meter').getAttribute('data-side'),'b');
        assert.equal(await el('ts-program').inputValue(),'202');
        assert.equal(await el('ts-stream').inputValue(),'258');
        assert((await el('ts-finding').innerText()).includes(evidence));
        assert.match(await el('ts-finding').innerText(),outcome);
    }
    await followCC(b,7,/Pair 7 gives context only/);
    assert.equal(await slider.inputValue(),'7');
    assert.equal(await el('timeline').inputValue(),'7');
    assert.equal(await canvas(),picture);
    assert.deepEqual(await settings(),before);
    assert(await p.evaluate(()=>['a','b'].every((id,i)=>document.getElementById(id).files[0]===window.testDeckFiles[i])));
    for(const width of [1280,390,320]) {
        await p.setViewportSize({width,height:820});
        assert(await el('bay-ts').evaluate(e=>document.documentElement.scrollWidth<=innerWidth+1 &&
            e.clientWidth>=e.scrollWidth-1 && e.clientHeight>=e.scrollHeight-1));
    }
    await click('clear');
    assert(await panel.isHidden());
    assert(await el('ts-finding').isHidden());
    await p.setViewportSize({width:1400,height:980});
    await p.reload();
    await load(unpaired);
    await slider.press('Home');
    const start=await canvas();
    await followCC(unpaired,9,/Unpaired\./);
    assert.equal(await slider.inputValue(),'1');
    assert.equal(await el('timeline').inputValue(),'1');
    assert.equal(await canvas(),start);
    assert.deepEqual(requests,[]);
    console.log('PASS selected original TS program/PID, measured CC pair jump, unpaired refusal and clock guards.');
});
