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
        // Deliberately leave one B timestamp unresolved.
        const picturePackets=frames.slice(0,8).map(f=>[f.pts-frames[0].pts,f.pts,+f.pkt_pos+leadingBytes]);
        if(multi) {
            picturePackets.splice(4,1);
            // Keep the original packet positions and mark a known video PES.
            const offset=picturePackets[2][2];
            assert.equal(bytes[offset],0x47);
            assert.equal(bytes.readUInt16BE(offset+1)&8191,pid);
            bytes[offset+1]|=128;
        }
        return {size:bytes.length,program,pid,audioPID:pid+1,picturePackets,leadingBytes,
            data:bytes.toString('base64')};
    }
    const a=recording('a',false), b=recording('b',true);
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

    await p.addInitScript(decks=>{
        let frames;
        window.webkit={messageHandlers:{videoBenchCapture:{async postMessage(m) {
            switch(m.op) {
                case 'select':case 'begin':case 'end':case 'current':return true;
                case 'transportChunk': {
                    const {data,...fields}=decks[m.side];
                    if(m.offset && m.grant!==m.side)throw Error('Wrong grant');
                    return {...fields,grant:m.side,data:btoa(atob(data).slice(m.offset,m.offset+32768))};
                }
                case 'inspect':return {width:320,height:180,durationUs:333333};
                case 'open': {
                    // Deterministic textured samples. Only the time mapping is under test.
                    const {width:w,height:h}=m;
                    frames=Array.from({length:8},(_,i)=>{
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
                case 'pull':return {frames,done:true};
                default:throw Error('Unexpected native operation '+m.op);
            }
        }}}};
    },{a,b});
    await p.reload();await done();
    const el=id=>p.locator('#'+id), panel=el('ts-picture-map');
    for(const [id,d] of Object.entries({a,b})) {
        await el(id).setInputFiles({name:id+' (TS copy 1 · P'+d.program+').mp4',
            mimeType:'video/mp4',buffer:readFileSync(fixture('sound-'+id+'.mp4'))});
        await el('ts-meter-note').filter({hasText:/Original TS/}).waitFor();
    }
    // Wait for analysis of both files, including the asynchronous transport scan.
    await p.waitForFunction(() => document.querySelector('#count').textContent === '8',
        null, {timeout: 15000});
    await done();
    await click('tab-ts');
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
    // Capture the actual matched picture before navigating away from it.
    await slider.press('ArrowRight');
    const picture=await el('image').evaluate(canvas=>canvas.toDataURL());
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
    assert.notEqual(await el('image').evaluate(canvas=>canvas.toDataURL()),picture);
    await click('ts-side-a');
    await click('tab-gsi');
    await p.locator('#gi-review[open] #gi-model').waitFor();
    await click('gi-read');
    if (!await el('gi-references').evaluate(e=>e.open)) await el('gi-reference-label').click();
    const fault=el('gi-notes').locator('button').filter({hasText:/transport error flag/});
    assert.match(await fault.innerText(),/Deck B .*PID 258.*Pair 3/);
    await fault.click();
    assert.equal(await el('ts-meter').getAttribute('data-side'),'b');
    assert.equal(await el('ts-program').inputValue(),'202');
    assert.equal(await el('ts-stream').inputValue(),'258');
    assert.equal(await slider.inputValue(),'3');
    assert.equal(await el('timeline').inputValue(),'3');
    assert.equal(await el('image').evaluate(canvas=>canvas.toDataURL()),picture);
    assert.deepEqual(await settings(),before);
    assert(await p.evaluate(()=>['a','b'].every((id,i)=>document.getElementById(id).files[0]===window.testDeckFiles[i])));
    assert((await el('ts-finding').innerText()).includes('byte '+b.picturePackets[2][2]));
    for(const width of [1280,390,320]) {
        await p.setViewportSize({width,height:820});
        assert(await el('bay-ts').evaluate(e=>document.documentElement.scrollWidth<=innerWidth+1 &&
            e.clientWidth>=e.scrollWidth-1 && e.clientHeight>=e.scrollHeight-1));
    }
    await click('clear');
    assert(await panel.isHidden());
    assert(await el('ts-finding').isHidden());
    assert.deepEqual(requests,[]);
    console.log('PASS SPTS/MPTS selected program, original packet/byte, field clock, missing PTS, navigation and clear.');
});
