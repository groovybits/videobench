// SPDX-License-Identifier: LGPL-2.1-or-later
const assert=require('node:assert/strict');
const {execFileSync}=require('node:child_process');

const count=24, packet=188, program=202, earlierProgram=303, pid=512;
const source=(...args)=>execFileSync('ffmpeg',['-nostdin','-v','error',
    '-f','lavfi','-i','testsrc2=size=320x180:rate=24:duration=1,setparams=range=tv:color_primaries=bt709:color_trc=bt709:colorspace=bt709',
    ...args,'-c:v','libx264','-threads:v','1','-bf','2','-x264-params','b-adapt=0:slices=1','-f','mpegts','pipe:1']);

const insert=(bytes,at,value)=>Buffer.concat([bytes.subarray(0,at),value,bytes.subarray(at)]);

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
    const damaged=insert(mux,at,fault);
    const otherPID=700;
    fault.writeUInt16BE(0x8000|otherPID,1); // TEI on an unrelated PID at the same coordinate.
    const unrelated=insert(mux,at,fault);
    const earlier=source('-vf','negate','-streamid','0:512','-mpegts_service_id',String(earlierProgram));
    // Reuse the video PID on a different program and picture source.
    const opening=JSON.parse(execFileSync('ffprobe',['-v','error','-select_streams','v:0','-show_packets',
        '-show_entries','packet=pos','-of','json','pipe:0'],{input:earlier})).packets[0];
    const earlierAt=Number(opening.pos)+packet;
    assert.equal(earlier.readUInt16BE(earlierAt-packet+1)&8191,pid);
    fault.writeUInt16BE(0x8000|pid,1);
    fault[3]=0x20|(earlier[earlierAt-packet+3]&15);
    const earlierB=insert(earlier,earlierAt,fault);
    assert(![reference,damaged,unrelated].some(bytes=>bytes.length===earlierB.length));
    return {reference,damaged,unrelated,earlierB,earlierAt,at,otherPID,sample,pts,time:((pts-pictures[0].pts)/90000).toFixed(3)};
}

async function evidence({reference,damaged,unrelated,earlierB,earlierAt,at,otherPID,sample,pts}) {
    const {createPacketMeter,selectTransportVideo,verifiedImportedAVCMap}=await import('../../lab/videobench/transport-picture.js');
    const {packetFinding}=await import('../../lab/videobench/packet-finding.js');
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
    function faultAt(bytes,offset,expectedPID,kind) {
        const meter=createPacketMeter(bytes.length);
        meter.push(bytes);
        const scan=meter.finish();
        const events=scan.firstFaults.filter(Boolean);
        assert.equal(scan.errors.reduce((a,b)=>a+b,0),1);
        assert.equal(events.length,1);
        assert.deepEqual([events[0].packet,events[0].pid,events[0].kind],[offset/packet,expectedPID,kind]);
        return scan;
    }
    const earlierScan=faultAt(earlierB,earlierAt,pid,'tei');
    assert.deepEqual(earlierScan.programs.map(p=>p.program),[earlierProgram]);
    assert(earlierScan.programs[0].streams.some(s=>s.kind==='video' && s.pid===pid));
    await decode(file(earlierB));
    const referenceTimes=await decode(file(reference));
    for (const [bytes,expectedPID,kind] of [[damaged,pid,'invalid'],[unrelated,otherPID,'tei']]) {
        const data=faultAt(bytes,at,expectedPID,kind);
        const finding=packetFinding('b',{data},null);
        assert.equal(finding.pair,null);
        assert.match(finding.text,new RegExp(`packet ${at/packet} · byte ${at} · PID ${expectedPID} · .*Compare the selected video`));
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

async function browser(page,{reference,damaged,unrelated,earlierB,earlierAt,at,otherPID,sample,pts,time}) {
    await page.setViewportSize({width:390,height:844});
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

    const openDecks=async()=>{
        if (await q('deck-setup[aria-expanded=false]').isVisible()) await q('deck-setup').click();
    };
    async function compareB(bytes,counter,whileLoading) {
        await openDecks();
        await load('b',bytes);
        await whileLoading?.();
        await q('ts-video-b').selectOption(program+':'+pid);
        await ready('b','Program '+program+' · Video PID '+pid);
        await page.waitForFunction(pattern=>new RegExp(pattern).test(
            document.querySelector('#report-mux-b').textContent),counter.source);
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
    }
    async function openEvent(counter,key) {
        await report();
        const button=q('report-mux-b').getByRole('button',{name:counter});
        assert.equal(await button.evaluate(el=>el.tabIndex),0);
        await button.focus();
        await page.keyboard.press(key);
        await finding.waitFor();
        assert(await finding.evaluate(el=>el===document.activeElement));
        assert.match(await finding.innerText(),new RegExp('Deck B .*packet '+at/packet+' · byte '+at+' ·'));
    }
    async function checkPhoneFinding() {
        assert(await finding.evaluate(el=>{
            const {left,right,top,bottom}=el.getBoundingClientRect();
            return el===document.activeElement && left>=0 && right<=innerWidth &&
                top>=0 && bottom<=innerHeight && el.scrollWidth<=el.clientWidth;
        }), 'The focused event details should fit in the phone viewport');
    }

    const mappedB=map.getByText(`B · Program ${program} · Video PID ${pid} · ${count}/${count} samples located`,{exact:true});
    const earlierCounter=/0 CC · 1 TEI · 0 CRC · 0 malformed/;
    const activeCounter=/0 CC · 0 TEI · 0 CRC · 1 malformed/;
    const muxB=q('report-mux-b');
    await openDecks();
    await load('b',earlierB);
    await ready('b',`Program ${earlierProgram} · Video PID ${pid}`);
    await report();
    const earlierRow=muxB.getByRole('button',{name:earlierCounter});
    await earlierRow.evaluate(button=>{ window.openEarlierRow=button.onclick; });
    await earlierRow.click();
    await finding.waitFor();
    assert.match(await finding.innerText(),new RegExp(`packet ${earlierAt/packet} · byte ${earlierAt} · PID ${pid} · transport error flag set.*Program ${earlierProgram}`));

    // Hold both scans before publication so the stale action can run during the replacement.
    await page.evaluate(({earlierSize,replacementSize})=>{
        const digest=crypto.subtle.digest;
        crypto.subtle.digest=async function(algorithm,bytes) {
            const hash=await digest.call(this,algorithm,bytes);
            if (bytes.byteLength===earlierSize)
                await new Promise(resolve=>{window.releaseEarlierScan=resolve;});
            if (bytes.byteLength===replacementSize) {
                crypto.subtle.digest=digest;
                await new Promise(resolve=>{window.releaseReplacementScan=resolve;});
            }
            return hash;
        };
    },{earlierSize:earlierB.length,replacementSize:damaged.length});
    await q('auto-mux').dispatchEvent('change');
    await page.waitForFunction(()=>typeof window.releaseEarlierScan==='function');
    await compareB(damaged,activeCounter,async()=>{
        await page.waitForFunction(()=>typeof window.releaseReplacementScan==='function');
        await page.evaluate(()=>window.openEarlierRow());
        assert.match(await muxB.textContent(),/Reading packets/);
        assert.equal(await finding.textContent(),'');
        assert.equal(await q('play-b').getAttribute('aria-pressed'),'false');
        await page.evaluate(()=>window.releaseReplacementScan());
    });
    const openingClock=await q('clock-b').textContent();
    await page.evaluate(async()=>{
        window.releaseEarlierScan();
        delete window.releaseEarlierScan;
        // The scan can publish synchronously after its digest continuation.
        await new Promise(resolve=>setTimeout(resolve,0));
    });
    assert.equal(await finding.textContent(),'');
    assert.equal(await q('timeline').inputValue(),'1');
    assert.equal(await q('clock-b').textContent(),openingClock);
    await mappedB.waitFor();
    await report();
    await page.evaluate(()=>window.openEarlierRow());
    assert.equal(await q('tab-report').getAttribute('aria-selected'),'true');
    assert.equal(await finding.textContent(),'');
    assert.equal(await q('timeline').inputValue(),'1');
    assert.equal(await q('play-b').getAttribute('aria-pressed'),'false');
    assert.match(await muxB.innerText(),activeCounter);
    assert.doesNotMatch(await muxB.innerText(),/Picture jump unavailable/);
    await openEvent(activeCounter,'Enter');
    await checkPhoneFinding();
    assert.match(await finding.innerText(),new RegExp('PID '+pid+' .*malformed data.*Program '+program+
        ' .*sample '+(sample+1)+' .*packet '+(at/packet-1)+' · PTS '+pts+' .*Pair '+(sample+1)+' gives context'));
    assert.equal(await q('timeline').inputValue(),String(sample+1));
    assert.equal(await q('clock-b').textContent(),`B ${sample+1} · ${time} s`);
    await q('ts-tab-overview').click();
    const picture = mappedB.locator('xpath=following-sibling::p[1]');
    await picture.waitFor();
    assert.equal((await picture.textContent()).trim(),
        `Sample ${sample+1} · PTS ${pts} · Packet ${at/packet-1} · Byte ${at-packet}`);

    await q('ts-tab-tr290').click();
    const detection=q('ts-scan-tr290').getByRole('button',{
        name:`Packet ${at/packet} · PID ${pid} · Malformed`,exact:true
    });
    const previousAction=await detection.elementHandle();
    assert(previousAction);
    await previousAction.evaluate(button=>{ window.openPreviousDetection=button.onclick; });
    await detection.click();
    await checkPhoneFinding();
    assert.equal(await q('timeline').inputValue(),String(sample+1));

    await compareB(unrelated,earlierCounter);
    const replacementClock=await q('clock-b').textContent();
    await page.evaluate(()=>{
        window.openPreviousDetection();
        delete window.openPreviousDetection;
    });
    assert.equal(await previousAction.evaluate(button=>button.isConnected),false);
    assert.equal(await finding.textContent(),'');
    assert.equal(await q('timeline').inputValue(),'1');
    assert.equal(await q('clock-b').textContent(),replacementClock);
    await mappedB.waitFor();
    const monitorScope=await Promise.all([q('ts-program').inputValue(),q('ts-stream').inputValue()]);
    await report();
    assert.match(await muxB.innerText(),new RegExp('Picture jump unavailable \\(PID '+otherPID+'\\) · Outside the selected video PID'));
    await openEvent(earlierCounter,'Space');
    await checkPhoneFinding();
    assert.match(await finding.innerText(),new RegExp('PID '+otherPID+' .*transport error flag set.*Outside the selected video PID'));
    assert.equal(await q('timeline').inputValue(),'1');
    assert.deepEqual(await Promise.all([q('ts-program').inputValue(),q('ts-stream').inputValue()]),monitorScope);
    console.log('PASS phone-width findings, verified picture jump and stale detection invalidation on replacement');
}

(async()=>{
    const generated=fixture();
    await evidence(generated);
    if (!process.argv.includes('--evidence-only')) await require('./local-player.cjs')(page=>browser(page,generated),'empty');
})().catch(error=>{console.error(error);process.exitCode=1;});
