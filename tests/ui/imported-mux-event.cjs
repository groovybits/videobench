// SPDX-License-Identifier: LGPL-2.1-or-later
const assert=require('node:assert/strict');
const {execFileSync}=require('node:child_process');

const count=24, packet=188, program=202, pid=512;
const source=(...args)=>execFileSync('ffmpeg',['-nostdin','-v','error',
    '-f','lavfi','-i','testsrc2=size=320x180:rate=24:duration=1,setparams=range=tv:color_primaries=bt709:color_trc=bt709:colorspace=bt709',
    ...args,'-c:v','libx264','-threads:v','1','-bf','2','-x264-params','b-adapt=0:slices=1','-f','mpegts','pipe:1']);

function fixture() {
    const reference=source('-mpegts_service_id','101');
    // Put PCR on the other video so the selected PID has no program clock.
    const mux=source('-map','0:v','-map','0:v','-streamid','0:512','-streamid','1:256',
        '-program','program_num=202:st=0:st=1');
    const probe=JSON.parse(execFileSync('ffprobe',['-v','error','-show_programs','-show_packets',
        '-select_streams','v:0','-of','json','pipe:0'],{input:mux}));
    assert.equal(probe.programs[0].program_id,program);
    assert.equal(probe.programs[0].pcr_pid,256);
    const pictures=probe.packets.map(p=>({pts:Number(p.pts),offset:Number(p.pos)})).sort((a,b)=>a.pts-b.pts);
    assert.equal(pictures.length,count);
    // Use a later picture with an event one packet after its PES start, in the same scan bin.
    const bin=offset=>Math.floor(offset*96/(mux.length+packet));
    const sample=pictures.findIndex(({offset},i)=>i>=8 && bin(offset)===bin(offset+packet) &&
        !pictures.some(other=>other.offset===offset+packet));
    assert(sample>=8);
    const {pts,offset}=pictures[sample];
    const at=offset+packet;
    assert.equal(mux.readUInt16BE(offset+1)&8191,pid);
    assert(mux[offset+1]&64);
    const fault=Buffer.alloc(packet,255);
    // Adaptation only, unchanged CC, invalid PCR reserved bits. No PES bytes are changed.
    fault.set([0x47,pid>>8,pid&255,0x20|(mux[offset+3]&15),183,0x10,0,0,0,0,0,0]);
    const insert=p=>Buffer.concat([mux.subarray(0,at),p,mux.subarray(at)]);
    const damaged=insert(fault);
    const otherPID=700;
    fault.writeUInt16BE(0x8000|otherPID,1); // TEI on an unrelated PID at the same coordinate.
    const unrelated=insert(fault);
    return {reference,damaged,unrelated,at,otherPID,sample,pts,time:((pts-pictures[0].pts)/90000).toFixed(3)};
}

async function evidence({reference,damaged,unrelated,at,otherPID,sample,pts}) {
    const {createPacketMeter,selectTransportVideo,verifiedImportedAVCMap}=await import('../../lab/videobench/transport-picture.js');
    const {readFileSync}=require('node:fs');
    const module=new WebAssembly.Module(readFileSync(require.resolve('../../lab/videobench/engine/decoder.wasm')));
    const file=bytes=>new File([bytes],'import.ts',{type:'video/mp2t'});
    async function decode(input) {
        const bytes=new Uint8Array(await input.arrayBuffer());
        const e=new WebAssembly.Instance(module,{env:{read_at(offset,dest,size) {
            new Uint8Array(e.memory.buffer,dest,size).set(bytes.subarray(offset,offset+size));
            return size;
        }}}).exports;
        e._initialize();
        assert.equal(e.video_open_ts_preview(bytes.length),0);
        try {
            const times=[];
            let next;
            while ((next=e.video_next())>0) times.push(e.video_time_us());
            assert.equal(next,0);
            assert.equal(times.length,count);
            return times;
        } finally { e.video_close(); }
    }
    const referenceTimes=await decode(file(reference));
    for (const [bytes,expectedPID,kind] of [[damaged,pid,'invalid'],[unrelated,otherPID,'tei']]) {
        const meter=createPacketMeter(bytes.length);
        meter.push(bytes);
        const scan=meter.finish();
        const events=scan.firstFaults.filter(Boolean);
        assert.equal(scan.errors.reduce((a,b)=>a+b,0),1);
        assert.equal(events.length,1);
        assert.deepEqual([events[0].packet,events[0].pid,events[0].kind],[at/packet,expectedPID,kind]);
        const input=file(bytes);
        const selected=await selectTransportVideo(input,program,pid);
        const {skippedPackets,omittedSEI,tail}=selected.transportTrim;
        assert.deepEqual([skippedPackets,omittedSEI,tail],[0,0,0]);
        const times=await decode(selected);
        assert.deepEqual(times.map(t=>t-times[0]),referenceTimes.map(t=>t-referenceTimes[0]));
        const map=await verifiedImportedAVCMap(input,{program,pid,decodedTimes:times});
        assert.equal(map?.picturePackets.length,count);
        assert.deepEqual(map.picturePackets[sample].slice(1),[pts,at-packet]);
    }
    console.log('PASS generated transport faults, complete AVC decode and selected PID picture clock');
}

async function browser(page,{reference,damaged,unrelated,at,otherPID,sample,pts,time}) {
    const q=id=>page.locator('#'+id);
    const load=(side,buffer)=>q(side).setInputFiles({name:side+'.ts',mimeType:'video/mp2t',buffer});
    const ready=(side,title)=>page.waitForFunction(({side,title})=>
        document.querySelector('#ready-'+side).dataset.state==='loaded' &&
        document.querySelector('#name-'+side).title===title,{side,title});
    const report=()=>q('tab-report').click();
    const map=q('ts-picture-map'), finding=q('ts-finding');
    await q('options-open').click();
    for (const id of ['auto-preview','auto-vmaf','auto-audio','auto-ai']) await q(id).uncheck();
    await q('auto-mux').check();
    await q('auto-vmaf').dispatchEvent('change');
    await q('options-close').click();
    await load('a',reference);
    await ready('a','Program 101 · Video PID 256');

    async function openEvent(bytes,counter) {
        if (await q('deck-setup[aria-expanded=false]').isVisible()) await q('deck-setup').click();
        await load('b',bytes);
        await q('ts-video-b').selectOption(program+':'+pid);
        await ready('b','Program '+program+' · Video PID '+pid);
        if (await q('compare').isVisible()) await q('compare').click();
        else {
            await report();
            await q('report-action').filter({hasText:/^Compare clips$/}).click();
        }
        await page.waitForFunction(n=>Number(document.querySelector('#count').textContent)===n &&
            !document.querySelector('#show-tapes').disabled,count,{timeout:30000});
        await q('tab-ts').click();
        await q('ts-tab-overview').click();
        await mappedB.waitFor();
        const scrub=map.getByRole('slider',{name:'Seek matched TS pictures'});
        await scrub.focus();
        await scrub.press('Home');
        assert.equal(await q('timeline').inputValue(),'1');
        await report();
        await q('report-mux-b').getByRole('button',{name:counter}).click();
        await finding.waitFor();
        assert.match(await finding.innerText(),new RegExp('Deck B .*packet '+at/packet+' · byte '+at+' ·'));
    }

    const mappedB=map.getByText(`B · Program ${program} · Video PID ${pid} · ${count}/${count} samples located`,{exact:true});
    await openEvent(damaged,/0 CC · 0 TEI · 0 CRC · 1 malformed/);
    assert.match(await finding.innerText(),new RegExp('PID '+pid+' .*malformed data.*Program '+program+
        ' .*sample '+(sample+1)+' .*packet '+(at/packet-1)+' · PTS '+pts+' .*Pair '+(sample+1)+' gives context'));
    assert.equal(await q('timeline').inputValue(),String(sample+1));
    assert.equal(await q('clock-b').textContent(),`B ${sample+1} · ${time} s`);
    assert.equal((await mappedB.locator('xpath=following-sibling::p[1]').textContent()).trim(),
        `Sample ${sample+1} · PTS ${pts} · Packet ${at/packet-1} · Byte ${at-packet}`);

    await openEvent(unrelated,/0 CC · 1 TEI · 0 CRC · 0 malformed/);
    assert.match(await finding.innerText(),new RegExp('PID '+otherPID+' .*transport error flag set.*Outside the selected video PID'));
    assert.equal(await q('timeline').inputValue(),'1');
    console.log('PASS report error jumps to the verified B picture; unrelated PID leaves the picture in place');
}

(async()=>{
    const generated=fixture();
    await evidence(generated);
    if (!process.argv.includes('--evidence-only')) await require('./local-player.cjs')(page=>browser(page,generated),'empty');
})().catch(error=>{console.error(error);process.exitCode=1;});
