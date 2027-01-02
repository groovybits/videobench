// SPDX-License-Identifier: LGPL-2.1-or-later
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { mkdir, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { setTimeout } from 'node:timers/promises';
import test from 'node:test';
import { cuePicture, mountPacketMonitor, mountTransport, parseTransport, transportClock } from '../lab/videobench/transport.js';
import { createPacketMeter, scanMetadata, selectTransportVideo, verifiedImportedAVCMap } from '../lab/videobench/transport-picture.js';
import { setPacketPictureContext } from '../lab/videobench/packet-finding.js?v=studio023';
import { originalProgramSource, saveProgram } from '../lab/videobench/result-store.js';

const wrap=2**33;
const deck={program:7, frames:[
    [-3600,3,564,wrap-3600,null,'Packet'],
    [0,1,188,0,null,'Packet'],
    [3600,null,null,null,null,'NoPes']
]};
const cue=time=>[0,0,500,'TimeSignal',null,time,0,time,null,null];
assert.equal(cuePicture(deck,cue(wrap-3600)),0);
assert.equal(cuePicture(deck,cue(0)),1);
assert.equal(cuePicture(deck,cue(3600)),null);
assert.equal(cuePicture(deck,cue(1800)),null);
assert.equal(cuePicture(deck,cue(null)),null);
console.log('PASS cue picture requires exact packet-anchored PTS');

test('v1 cue rows lack evidence tying the cue PID to the picture program', ()=>{
    const body=Buffer.alloc(5*188);
    const row=[4,4,...cue(0).slice(2)];
    const reportDeck={...deck,pid:256,bytes:body.length,
        sha256:createHash('sha256').update(body).digest('hex'),
        transport:{pids:[[256,2,0,0,0],[257,2,0,0,0],[500,1,0,0,0]],
            events:[],tables:[],pcr:[],rates:[],window:null,cues:[row]}};
    // The same cue row and measured PTS validate for two different program
    // selections. Multiplex PID totals cannot establish cue ownership.
    const other={...reportDeck,program:9,pid:257,
        frames:deck.frames.map(([pts,packet,,pes,dts,anchor])=>{
            const position=packet===null?null:packet^1;
            return [pts,position,position===null?null:position*188,pes,dts,anchor];
        })};
    const report=parseTransport(JSON.stringify({
        format:'videobench.transport/1',decks:[reportDeck,other],pairs:[]
    }));
    assert.deepEqual(report.decks.map(d=>[d.program,d.pid,d.frames[1][3]]),[[7,256,0],[9,257,0]]);
    assert.deepEqual(report.decks.map(d=>d.transport.cues),[[row],[row]]);
});

// Generated PAT, PMT, splice_insert records and three AVC access units.
function cueRecording(cancelled=false, rollover=false, seiPicture=1, program=7, caption=false, audio=false, step=3600, adjustment=9000, origin=0) {
    const hex=s=>Buffer.from(s,'hex');
    function section(body) {
        let crc=-1;
        for (const byte of body) {
            crc^=byte<<24;
            for (let i=0;i<8;i++) crc=(crc<<1)^(crc<0?0x04c11db7:0);
        }
        return Buffer.concat([body,Buffer.from([crc>>>24,crc>>>16,crc>>>8,crc])]);
    }
    function packet(pid,cc,payload,psi=false,start=true) {
        const bytes=Buffer.alloc(188,255);
        bytes.set([0x47,(start?0x40:0)|(pid>>8),pid,(psi?0x10:0x30)|cc]);
        if (psi) {
            bytes[4]=0;
            bytes.set(section(payload),5);
        } else {
            bytes[4]=183-payload.length;
            bytes[5]=0;
            bytes.set(payload,188-payload.length);
        }
        return bytes;
    }
    const timestamp=(pts,prefix)=>Buffer.from([prefix|(Math.floor(pts/2**30)<<1),pts>>>22,
        ((pts>>>14)&0xfe)|1,pts>>>7,pts*2+1]);
    const presentation=caption?[7200,14400,10800]:rollover?[wrap-3600,0,3600]:[origin,origin+step,origin+2*step];
    const marker=caption?'00000106040eb50031474139340341fffc942cff80':'000001060510000102030405060708090a0b0c0d0e0f80';
    const pictures=presentation.map((pts,n)=>packet(256,n,Buffer.concat([
        hex(caption?'000001e0000080c00a':'000001e00000808005'),timestamp(pts,caption?0x31:0x21),
        caption?timestamp(n*3600,0x11):hex(''),
        hex('0000000109f0'),
        hex(n===seiPicture?marker:''),
        hex(n?'000001419aa9':'000000016764000bacd9430fb0110000030001000003003c0f14299600000168ebe3cb22c0000001658884')
    ])));
    const pat=hex('00b00d0001c100000007f000');
    const pmt=hex('02b01d0007c10000e100f0001be100f00086e1f4f006050443554549');
    pat.writeUInt16BE(program,8);
    pmt.writeUInt16BE(program,3);
    const packets=[
        packet(0,0,pat,true),
        packet(4096,0,pmt,true),
        ...pictures
    ];
    const splice=hex('fc302000000000232800fff00f0500001f427fcffffffff8f8000101010000');
    splice.writeUIntBE(rollover?5400:adjustment,4,5);
    if (rollover) {
        const data=section(splice);
        packets.push(packet(500,0,Buffer.concat([Buffer.of(0),data.subarray(0,12)])),
            packet(500,1,data.subarray(12),false,false));
    } else packets.push(packet(500,0,splice,true));
    if (audio) {
        packets[0]=packet(0,0,hex('00b0110001c100000007f0000009f001'),true);
        packets[1]=packet(4096,0,hex('02b01c0007c10000e100f0001be100f0000fe101f0000fe102f000'),true);
        packets.push(packet(4097,0,hex('02b0120009c10000e200f0000fe200f000'),true));
        for (const pid of [257,258,512]) {
            packets.splice(4,0,packet(pid,0,hex('000001c00003800000')),packet(pid,2,hex('000001c00003800000')));
        }
    }
    if (cancelled) {
        packets.push(packet(500,1,hex('fc301600000000000000fff0050500001f42ff0000'),true));
    }
    return Buffer.concat(packets);
}

test('a cue after PTS rollover requires its measured packet interval', ()=>{
    const bytes=cueRecording(false,true);
    const timed=[5,6,500,'Out',8002,wrap-1800,5400,3600,null,null];
    const wrongStart=[6,...timed.slice(1)], wrongEnd=[5,5,...timed.slice(2)];
    const between=[5,6,500,'Out',8002,wrap-1800,3600,1800,null,null];
    const report={...deck,pid:256,
        frames:[-3600,0,3600].map((pts,i)=>[pts,i+2,(i+2)*188,(pts+wrap)%wrap,null,'Packet']),
        transport:{cues:[timed,wrongStart,wrongEnd,between]}};
    function verified(input) {
        const meter=createPacketMeter(input.length);
        meter.push(input);
        return scanMetadata(input,meter.finish(),report)?.cuePictures;
    }
    assert.deepEqual(verified(bytes),new Set([timed]));
    assert.equal(cuePicture(report,timed),2);
    assert.equal(cuePicture(report,between),null);
    const discontinuous=Buffer.from(bytes);
    discontinuous[3*188+5]|=128;
    assert.equal(verified(discontinuous),undefined);
    const meter=createPacketMeter(discontinuous.length);
    meter.push(discontinuous);
    assert.deepEqual(scanMetadata(discontinuous,meter.finish(),report)?.discontinuousCues,new Set([timed]));
});

function mountDOM(t) {
    class Element {
        children=[];
        dataset={};
        style={};
        files=[];
        value='';
        selectedIndex=0;
        get valueAsNumber() { return Number(this.value); }
        get length() { return this.children.length; }
        stepUp() { this.value=Math.min(this.valueAsNumber+1,this.max); }
        append(...nodes) { this.children.push(...nodes); }
        before(...nodes) { this.append(...nodes); }
        after(node) { this.next=node; }
        replaceChildren(...nodes) { this.children=nodes; this.value=''; }
        add(option) { if (!this.length) this.value=option.value; this.append(option); }
        click() { this.onclick?.(); }
        showModal() { this.open=true; }
        close() { this.open=false; this.onclose?.(); }
        focus() {}
        scrollIntoView() {}
        setAttribute() {}
        addEventListener(type, listener) { this['on'+type]=listener; }
        contains() { return false; }
        querySelector() { return this.heading??=new Element(); }
        querySelectorAll() { return []; }
        getContext() { return {fillRect(){},getImageData(){},putImageData(){},strokeRect(){},fillText(){}}; }
    }
    const nodes=new Map();
    function el(id) {
        if (!nodes.has(id)) nodes.set(id,new Element());
        return nodes.get(id);
    }
    const previous={document:globalThis.document,Option:globalThis.Option};
    globalThis.document={getElementById:id=>id==='ts-arrival-file'?null:el(id.slice(3)),
        createElement:()=>new Element(),createDocumentFragment:()=>new Element(),addEventListener(){}};
    globalThis.Option=class { constructor(label,value) { this.value=value; } };
    t.after(()=>{
        for (const [key,value] of Object.entries(previous)) {
            if (value===undefined) delete globalThis[key];
            else globalThis[key]=value;
        }
    });
    return el;
}

test('the verified report jumps across a 33-bit PTS wrap and blocks a flagged clock reset', async t=>{
    const el=mountDOM(t);
    const source=cueRecording(false,true);
    // Complete the splice section before its target picture.
    const wrapped=Buffer.concat([source.subarray(0,4*188),source.subarray(5*188),source.subarray(4*188,5*188)]);
    const reset=Buffer.from(wrapped);
    const pes=3*188+5+reset[3*188+4];
    reset.set(Buffer.from('2100013841','hex'),pes+9); // PTS 7200, followed by PTS 3600.
    reset[6*188+5]|=128;
    function reportDeck(bytes, middlePTS=0) {
        return {sha256:createHash('sha256').update(bytes).digest('hex'),bytes:bytes.length,program:7,pid:256,
            frames:[-3600,middlePTS,3600].map((pts,i)=>{
                const packet=[2,3,6][i];
                return [pts,packet,packet*188,(pts+wrap)%wrap,null,'Packet'];
            }),
            transport:{pids:[[0,1,0,0,0],[256,3,0,0,0],[500,2,0,0,0],[4096,1,0,0,0]],
                events:[],tables:[],pcr:[],rates:[],window:null,
                cues:[[4,5,500,'Out',8002,wrap-1800,5400,3600,null,null]]}};
    }
    mountTransport(()=>{});
    function cueButton(node,text) {
        if (node.type==='button' && node.textContent===text) return node;
        return node.children.map(child=>cueButton(child,text)).find(Boolean);
    }
    async function status(pattern) {
        for (let i=0;i<100 && !pattern.test(el('status').textContent);i++) await setTimeout(10);
        assert.match(el('status').textContent,pattern);
    }
    const reference=reportDeck(wrapped);
    reference.transport.cues=[];
    for (const input of [wrapped,reset]) {
        const report={format:'videobench.transport/1',decks:[reference,reportDeck(input,input===reset?7200:0)],
            pairs:[[0,0],[1,1],[2,2]]};
        el('file').files=[new File([JSON.stringify(report)],'generated.json')];
        el('file').onchange();
        await status(/Report only/);
        assert.equal(cueButton(el('counters'),'Cue and picture program evidence unavailable')?.disabled,true);
        el('a').files=[new File([wrapped],'a.ts')];
        el('b').files=[new File([input],'b.ts')];
        el('b').onchange();
        await status(/Both recordings match/);
        assert.equal(el('label').textContent,'Pair 1 of 3');
        const action=input===reset?'Cue picture blocked · Transport clock discontinuity':
            'Go to picture 2 · Program 7 · Exact PTS 3600';
        assert.equal(cueButton(el('counters'),'Cue and picture program evidence unavailable'),undefined);
        const button=cueButton(el('counters'),action);
        assert.ok(button,action);
        assert.equal(button.disabled,input===reset);
        if (input===reset) assert.equal(button.onclick,null);
        button.click();
        assert.equal(el('label').textContent,input===reset?'Pair 1 of 3':'Pair 3 of 3');
        assert.equal(el('deck-1').heading.textContent,input===reset?'B · Picture 0':'B · Picture 2');
    }
});

test('mixed-rate original reports show a verified cue offset without an exact picture pair', async t=>{
    const el=mountDOM(t);
    const steps=[3600,3000], adjustments=[9000,12000];
    const bytes=steps.map((step,i)=>cueRecording(false,false,1,7,false,false,step,adjustments[i]));
    const decks=bytes.map((body,i)=>{
        const time=adjustments[i]-1800;
        return {sha256:createHash('sha256').update(body).digest('hex'),bytes:body.length,program:7,pid:256,
            frames:[0,1,2].map(n=>[n*steps[i],n+2,(n+2)*188,n*steps[i],null,'Packet']),
            transport:{pids:[[0,1,0,0,0],[256,3,0,0,0],[500,1,0,0,0],[4096,1,0,0,0]],
                events:[],tables:[],pcr:[],rates:[],window:null,
                cues:[[5,5,500,'Out',8002,wrap-1800,adjustments[i],time,null,null]]}};
    });
    const report={format:'videobench.transport/1',decks,pairs:[[0,0],[1,1],[2,2]]};
    mountTransport(()=>{});
    async function wait(pattern) {
        for (let i=0;i<100 && !pattern.test(el('status').textContent);i++) await setTimeout(10);
        assert.match(el('status').textContent,pattern);
    }
    function find(node,matches) {
        return matches(node)?node:node.children.map(child=>find(child,matches)).find(Boolean);
    }
    const cueStatus=()=>find(el('counters'),node=>node.id==='ts-cue-status').textContent;
    const unavailable='No consistent picture offset · Δ PTS unavailable';
    async function open() {
        el('file').files=[new File([JSON.stringify(report)],'generated.json')];
        el('file').onchange();
        await wait(/Report only/);
        assert.equal(cueStatus(),unavailable);
        el('a').files=[new File([bytes[0]],'reference.ts')];
        el('b').files=[new File([bytes[1]],'encode.ts')];
        el('b').onchange();
        await wait(/Both recordings match/);
    }
    await open();
    assert.match(cueStatus(),/Verified cue PTS B − A · \+33\.333 ms \(\+3000 ticks\)/);
    const jump=find(el('counters'),node=>node.type==='button' &&
        node.textContent==='No picture with exact cue PTS');
    assert.equal(jump.disabled,true);
    assert.equal(jump.onclick,null);
    assert.equal(el('label').textContent,'Pair 1 of 3');

    el('b').files=[new File([bytes[0]],'encode.ts')];
    el('b').onchange();
    await wait(/Recording B does not match/);
    assert.equal(cueStatus(),unavailable);

    // A matching file digest cannot verify a forged scheduled time in the report.
    decks[1].transport.cues[0][6]++;
    decks[1].transport.cues[0][7]++;
    await open();
    assert.equal(cueStatus(),unavailable);
});

test('the original packet monitor can inspect a wrapped cue when a clock flag blocks the jump', async t=>{
    const el=mountDOM(t);
    const source=cueRecording(false,true);
    const bytes=Buffer.concat([source.subarray(0,4*188),source.subarray(5*188),source.subarray(4*188,5*188)]);
    const result={sequences:[[],[0,40000,80000].map(timeUs=>({timeUs}))],metadata:[null,{decoded:3}],
        pairs:[{reference:null,candidate:0},{reference:null,candidate:2}]};
    const clock=transportClock({program:7,pid:256,size:bytes.length,
        picturePackets:[2,3,6].map((packet,i)=>[i*3600,wrap+(i-1)*3600,packet*188])});
    assert.ok(clock);
    const seeks=[];
    const monitor=mountPacketMonitor(null,{getResult:()=>result,seek:index=>seeks.push(index)});
    for (const flagged of [false,true]) {
        // Keep the same PTS and transport counters. Only the clock flag changes.
        if (flagged) bytes[6*188+5]|=128;
        const file=new File([bytes],'generated.ts');
        setPacketPictureContext(result,{file,clock});
        await monitor.scan('b',file);
        monitor.update(0);
        const rows=el('scan-scte35').children;
        assert.ok(rows.some(node=>node.textContent.includes('Event 8002 · Adjusted PTS 3600 (90 kHz) · CRC valid')),
            rows.map(node=>node.textContent).join('\n'));
        const button=rows.find(node=>node.type==='button');
        assert.equal(button?.textContent,flagged?'Inspect cue packet 5 · Transport clock discontinuity':
            'Go to picture 2 · Program 7 · Exact PTS 3600');
        button.click();
        assert.deepEqual(seeks,[1]);
        if (flagged) {
            assert.match(el('finding').textContent,
                /Event 8002 · cue packet 5 · byte 940 · Program 7 · Adjusted PTS 3600 .*Transport clock discontinuity/);
            assert.match(el('bin').textContent,/Packets 5–5/);
        }
    }
});

test('original stream cue 8002 seeks only a unique confirmed picture on the active source', async t=>{
    const el=mountDOM(t);
    function recording(cancelled=false, program=7) {
        const bytes=cueRecording(cancelled,false,1,program);
        // Add a zero PCR to the first video packet's adaptation field.
        bytes.set([16,0,0,0,0,126,0],2*188+5);
        // Place the cue between two video PES starts, before its exact target.
        return new File([bytes.subarray(0,4*188),bytes.subarray(5*188,6*188),
            bytes.subarray(4*188,5*188),bytes.subarray(6*188)],'generated.ts');
    }
    const file=recording();
    const decodedTimes=[0,40000,80000];
    const map=await verifiedImportedAVCMap(file,{program:7,pid:256,decodedTimes});
    assert(map);
    const clock=transportClock(map,{rebaseAbsolutePTS:true});
    const samples=map.times.map(timeUs=>({timeUs}));
    const pairs=[{reference:0,candidate:0},{reference:2,candidate:2}];
    const result={sequences:[samples,samples],metadata:[{decoded:3},{decoded:3}],pairs};
    let current=result, source=file;
    let position=0, seeks=0;
    const monitor=mountPacketMonitor(null,{getResult:()=>current,seek:index=>{position=index; seeks++;},
        isCueSource:(side,input)=>side==='b' && input===source});
    const children=()=>el('scan-scte35').children;
    const button=()=>children().find(node=>node.type==='button');
    await monitor.scan('a',recording(false,9));
    await monitor.scan('b',file);
    assert(children().some(node=>node.textContent.includes('Event 8002')));
    assert.equal(button().textContent,'Inspect cue packet 4 · Exact cue picture unavailable');
    setPacketPictureContext(result,{file,clock});
    monitor.update(0);
    assert.equal(button().textContent,'Go to picture 2 · Program 7 · Exact PTS 7200');
    const jump=button().onclick;
    jump();
    assert.equal(position,1);
    assert.equal(el('finding').hidden,false);
    assert.match(el('finding').textContent,
        /Deck B .*Event 8002.*packet 4 · byte 752.*Program 7.*picture 2.*packet 5.*PTS 7200 \(90 kHz\)/);
    assert.match(el('bin').textContent,/Packets 4–4/);
    position=0;
    monitor.update(position);

    // Keep the event list displayed while switching to another program.
    el('side-a').click();
    assert.equal(el('finding').hidden,true);
    assert.equal(el('scan-scte35').hidden,false);
    assert.equal(children()[0].textContent,'Deck A · Program 9');
    assert(children().some(node=>node.textContent.includes('Event 8002')));
    assert.equal(button().textContent,'Inspect cue packet 4 · Exact cue picture unavailable');
    jump();
    assert.equal(position,0);

    el('side-b').click();
    assert.equal(children()[0].textContent,'Deck B · Program 7');
    assert.equal(button().disabled,false);
    jump();
    assert.equal(position,0);
    button().click();
    assert.equal(position,1);
    position=0;
    monitor.update(position);

    const currentJump=button().onclick;
    source=recording();
    currentJump();
    assert.equal(position,0);
    source=file;
    current={...result,sequences:[samples,[...samples,samples[2]]]};
    setPacketPictureContext(current,{file,clock});
    monitor.update(position);
    assert.equal(button().textContent,'Inspect cue packet 4 · Exact cue picture unavailable');
    currentJump();
    assert.equal(position,0);

    current={...result,pairs:[pairs[0],{reference:1,candidate:1}]};
    setPacketPictureContext(current,{file,clock});
    monitor.update(position);
    assert.equal(button().textContent,'Inspect cue packet 4 · Exact cue picture unavailable');
    button().click();
    assert.match(el('finding').textContent,/Exact cue picture unavailable/);
    currentJump();
    assert.equal(position,0);

    current=result;
    await monitor.scan('b',recording(true));
    assert.equal(button().textContent,'Inspect cue packet 4 · Exact cue picture unavailable');
    button().click();
    assert.match(el('finding').textContent,/Exact cue picture unavailable/);
    currentJump();
    assert.equal(position,0);

    const corrupt=new Uint8Array(await file.arrayBuffer());
    const section=4*188+5;
    corrupt[section+2+corrupt[section+2]]^=1; // Flip the last CRC byte only.
    source=new File([corrupt],'invalid-crc.ts');
    assert.deepEqual(await verifiedImportedAVCMap(source,{program:7,pid:256,decodedTimes}),map);
    setPacketPictureContext(result,{file:source,clock});
    await monitor.scan('b',source);
    assert(children().some(node=>node.textContent==='Packet 4 · CRC mismatch'));
    assert.equal(children().filter(node=>node.type==='button').length,1);
    assert.equal(button()?.textContent,'Inspect cue packet 4 · CRC mismatch');
    assert.equal(button().disabled,false);
    const previousSeeks=seeks;
    button().click();
    assert.match(el('finding').textContent,
        /Deck B .*Cue packet 4 · byte 752 · Program 7 · CRC mismatch\. Cue picture link unavailable\./);
    assert.match(el('bin').textContent,/Packets 4–4/);
    jump();
    assert.equal(seeks,previousSeeks);
    assert.equal(position,0);
    const inspect=button().onclick;
    el('side-a').click();
    inspect();
    assert.equal(el('finding').hidden,true);
});

test('original cue uses a nonzero presentation origin and retains absolute source bytes', async t=>{
    const el=mountDOM(t);
    const origin=90005, step=3750, pts=origin+2*step, leadingBytes=17;
    const body=cueRecording(false,false,1,7,false,false,step,pts+1800,origin);
    // PCR base in the same 90 kHz domain as the source PES timestamps.
    body.set([16,origin>>>25,origin>>>17,origin>>>9,origin>>>1,((origin&1)<<7)|126,0],2*188+5);
    const sourceBytes=Buffer.concat([Buffer.alloc(leadingBytes),body]);
    const source=new File([sourceBytes],'original.ts');
    const decodedTimes=[0,1,2].map(i=>Math.round((origin+i*step)*100/9));
    const proof=await verifiedImportedAVCMap(source,{program:7,pid:256,decodedTimes});
    assert.ok(proof);
    assert.deepEqual(proof.picturePackets[2],[2*step,pts,leadingBytes+4*188]);
    const samples=[0,1,2].map(i=>({timeUs:Math.round(i*step*100/9)}));
    const result={sequences:[[],samples],metadata:[null,{decoded:3}],
        pairs:[{reference:null,candidate:0},{reference:null,candidate:2}]};
    const playback=new File(['playback copy'],'playback.mp4'), selection=Promise.resolve(true);
    const grant={...proof,grant:'generated',data:sourceBytes.toString('base64')};
    const seeks=[];
    const monitor=mountPacketMonitor({postMessage:async ({op,side,offset})=>{
        assert.deepEqual([op,side,offset],['transportChunk','b',0]);
        return grant;
    }},{getResult:()=>result,seek:index=>seeks.push(index),
        isCueSource:(side,file,pick)=>side==='b' && file===playback && pick===selection});
    await monitor.scan('b',playback,selection);
    const action=el('scan-scte35').children.find(node=>node.type==='button');
    assert.equal(action?.textContent,'Go to picture 2 · Program 7 · Exact PTS '+pts);
    action.click();
    assert.deepEqual(seeks,[1]);
    assert.match(el('finding').textContent,/cue packet 5 · byte 957 · Program 7 · picture 2 at packet 4 · Exact PTS 97505/);

    // An identical PTS at an unverified byte cannot authorize the jump.
    grant.picturePackets=proof.picturePackets.map(([movie,raw,byte])=>[movie,raw,raw===pts?byte+188:byte]);
    await monitor.scan('b',playback,selection);
    const inspect=el('scan-scte35').children.find(node=>node.type==='button');
    assert.equal(inspect?.textContent,'Inspect cue packet 5 · Exact cue picture unavailable');
    inspect.click();
    assert.deepEqual(seeks,[1]);
    assert.match(el('finding').textContent,/cue packet 5 · byte 957 .*Exact cue picture unavailable/);
});

test('imported AVC cue navigation distinguishes a CRC mismatch from unavailable CRC', async t=>{
    const el=mountDOM(t);
    const corrupt=cueRecording(true);
    corrupt.set([16,0,0,0,0,126,0],2*188+5); // Initial PCR for the original AVC map.
    const lastPacket=6*188, section=lastPacket+5;
    const end=section+3+(corrupt.readUInt16BE(section+1)&4095);
    corrupt[end-1]^=1;

    // Keep the last TS packet whole but end its payload before the cue CRC.
    const incomplete=Buffer.from(corrupt);
    const payload=corrupt.subarray(section-1,end-4);
    const start=lastPacket+188-payload.length;
    incomplete[lastPacket+3]|=32;
    incomplete[lastPacket+4]=start-lastPacket-5;
    incomplete[lastPacket+5]=0;
    incomplete.fill(255,lastPacket+6,start);
    payload.copy(incomplete,start);

    const decodedTimes=[0,40000,80000];
    const samples=decodedTimes.map(timeUs=>({timeUs}));
    const result={sequences:[[],samples],metadata:[null,{decoded:3}],
        pairs:[{reference:null,candidate:0},{reference:null,candidate:2}]};
    const seeks=[];
    const monitor=mountPacketMonitor(null,{getResult:()=>result,seek:index=>seeks.push(index)});
    const scrub=()=>el('meter-note').next.children.find(node=>node.type==='range');
    for (const [name,bytes,mismatch] of [['mismatch',corrupt,true],['unavailable',incomplete,false]]) {
        const file=new File([bytes],name+'.ts');
        const options={program:7,pid:256};
        const map=await verifiedImportedAVCMap(file,{...options,decodedTimes});
        assert.ok(map,name+' keeps the AVC picture map');
        setPacketPictureContext(result,{file,clock:transportClock(map,{rebaseAbsolutePTS:true})});
        await monitor.scan('b',file);
        monitor.follow('b',options);
        monitor.update(0);
        const rows=el('scan-scte35').children, lines=rows.map(node=>node.textContent);
        assert(lines.includes('Deck B · Program 7'));
        assert(lines.some(line=>line.includes('SCTE-35 · PID 500')));
        assert.equal(lines.includes('Packet 6 · CRC mismatch'),mismatch);
        assert.equal(lines.some(line=>line.startsWith('Cue events and section CRC unavailable')), !mismatch);
        const button=rows.find(node=>node.type==='button');
        if (mismatch) {
            assert.equal(button?.textContent,'Inspect cue packet 5 · Exact cue picture unavailable');
            button.click();
            assert.match(el('finding').textContent,/Exact cue picture unavailable/);
        } else assert.equal(button,undefined);
        assert.equal(scrub().value,'1');
    }
    assert.deepEqual(seeks,[]);
});

test('the original stream caption marker jumps by PES packet and PTS after reordering', async t=>{
    const el=mountDOM(t);
    const bytes=cueRecording(false,false,1,7,true);
    bytes.set([16,0,0,0,0,126,0],2*188+5);
    const file=new File([bytes],'generated-caption.ts');
    const map=await verifiedImportedAVCMap(file,{program:7,pid:256,decodedTimes:[80000,120000,160000]});
    assert.deepEqual(map?.picturePackets,[[0,7200,376],[3600,10800,752],[7200,14400,564]]);
    const result={sequences:[[],map.times.map(timeUs=>({timeUs}))],metadata:[null,{decoded:3}],
        pairs:[{candidate:0},{candidate:2}]};
    const seeks=[];
    let source=file;
    const monitor=mountPacketMonitor(null,{getResult:()=>result,seek:index=>seeks.push(index),
        isCueSource:(side,input)=>side==='b' && input===source});
    await monitor.scan('b',file);
    const button=()=>el('scan-sei').children.find(node=>node.type==='button');
    assert.equal(button()?.disabled,true);

    const clock=transportClock(map,{rebaseAbsolutePTS:true});
    for (const picturePackets of [
        [[0,7200,376],[3600,10800,564],[7200,14400,752]],
        map.picturePackets.map(([time,pts,byte])=>[time,pts+3600,byte])
    ]) {
        const wrongClock=transportClock({...map,picturePackets},{rebaseAbsolutePTS:true});
        assert.ok(wrongClock);
        setPacketPictureContext(result,{file,clock:wrongClock});
        monitor.update(0);
        assert.equal(button().disabled,true);
    }
    setPacketPictureContext(result,{file,clock});
    monitor.update(0);
    assert.equal(button().textContent,'Go to picture 2 · Program 7 · Exact PTS 14400');
    const jump=button().onclick;
    jump();
    assert.deepEqual(seeks,[1]);
    assert.match(el('finding').textContent,/Caption SEI marker · Program 7 · PID 256 · picture 2 · PES packet 3 · byte 564 · Exact PTS 14400/);
    assert.match(el('bin').textContent,/Packets 3–3/);
    source=new File([bytes],file.name);
    jump();
    assert.deepEqual(seeks,[1]);
});

test('packet jumps across PCR and PTS wrap require a verified pair', async t=>{
    const el=mountDOM(t);
    const bytes=cueRecording(false,true);
    const clocks=[wrap-3600,wrap,wrap+3600];
    for (const [index,pts] of clocks.entries()) {
        const base=pts%wrap, offset=(index+2)*188+5;
        bytes[offset]=0x10;
        bytes.writeUInt32BE(Math.floor(base/2),offset+1);
        bytes[offset+5]=((base%2)<<7)|0x7e;
        bytes[offset+6]=0;
    }
    const file=new File([bytes],'wrap.ts');
    assert.equal(await verifiedImportedAVCMap(file,{program:7,pid:256,
        decodedTimes:clocks.map(pts=>Math.round(pts*100/9))}),null);

    const result={sequences:[[],[0,40000,80000].map(timeUs=>({timeUs}))],metadata:[null,{decoded:3}],
        pairs:[{reference:null,candidate:0},{reference:null,candidate:1}]};
    const seeks=[];
    const monitor=mountPacketMonitor(null,{getResult:()=>result,seek:index=>seeks.push(index)});
    await monitor.scan('b',file);
    const spacing=el('clock-chart');
    spacing.clientWidth=bytes.length;
    spacing.onpointermove({offsetX:3*188});
    assert.match(spacing.title,/40\.00 ms/);
    const traffic=el('traffic');
    traffic.clientWidth=bytes.length;
    const clickPacket=packet=>traffic.onclick({offsetX:packet*188});
    clickPacket(3);
    assert.deepEqual(seeks,[]);

    // Model a verified original-source map using the fixture's known offsets and unwrapped PTS.
    const clock=transportClock({program:7,pid:256,size:bytes.length,
        picturePackets:clocks.map((pts,i)=>[pts-clocks[0],pts,(i+2)*188])});
    assert.ok(clock);
    setPacketPictureContext(result,{file,clock});
    monitor.update(0);
    for (const packet of [2,3,4]) clickPacket(packet);
    assert.deepEqual(seeks,[0,1]);

    // Replace B while a rescan of the previous B is waiting for packet bytes.
    const staleClick=traffic.onclick, staleHover=traffic.onpointermove;
    const staleSection=el('section').oninput;
    const previousRead=Promise.withResolvers(), replacementRead=Promise.withResolvers();
    const hold=(input,read)=>{
        const slice=input.slice.bind(input);
        input.slice=(...args)=>({arrayBuffer:async()=>{
            await read.promise;
            return slice(...args).arrayBuffer();
        }});
    };
    hold(file,previousRead);
    const previous=monitor.scan('b',file);
    const replacement=new File([bytes],file.name);
    hold(replacement,replacementRead);
    const pending=monitor.scan('b',replacement);
    const event={offsetX:3*188};
    previousRead.resolve();
    await previous;
    staleHover(event);
    staleClick(event);
    staleSection();
    assert.equal(traffic.title,'');
    assert.equal(el('bin').textContent,'');
    assert.equal(el('finding').textContent,'');
    assert.equal(el('readings').hidden,true);
    assert.deepEqual(seeks,[0,1]);

    setPacketPictureContext(result,{file:replacement,clock});
    replacementRead.resolve();
    await pending;
    staleHover(event);
    staleClick(event);
    assert.equal(traffic.title,'');
    assert.deepEqual(seeks,[0,1]);
    clickPacket(3);
    assert.deepEqual(seeks,[0,1,1]);
});

test('the restored original graph seeks within the verified picture packet range', async t=>{
    const el=mountDOM(t);
    const bytes=cueRecording();
    bytes.set([16,0,0,0,0,126,0],2*188+5); // PCR zero on the first video PES.
    // Three packets per graph bin. The PMT and cue share bins with the first
    // and last video PES respectively, but lie outside the verified range.
    const filler=Buffer.alloc(188,255);
    filler.set([0x47,0x1f,0xff,0x10]);
    const padded=Buffer.alloc(288*188);
    padded.fill(filler);
    bytes.copy(padded);
    const original=new File([padded],'generated.ts');
    const pick={file:original,program:7,pid:256};
    const video=await selectTransportVideo(original,pick.program,pick.pid);
    const saved=await saveProgram({file:original,video,selection:pick,options:[pick]},video);
    assert.equal(saved.kind,'selected-video');
    assert.equal(await originalProgramSource(video,saved),false);
    const restored=new File([padded],original.name);
    assert.equal(await originalProgramSource(restored,saved),true);
    const map=await verifiedImportedAVCMap(restored,{program:pick.program,pid:pick.pid,decodedTimes:[0,40000,80000]});
    assert.ok(map);
    const clock=transportClock(map,{rebaseAbsolutePTS:true});
    const samples=map.times.map(timeUs=>({timeUs}));
    const result={sequences:[samples,samples],metadata:[{decoded:3},{decoded:3}],
        pairs:[{reference:0,candidate:0},{reference:2,candidate:2}]};
    const seeks=[];
    const monitor=mountPacketMonitor(null,{getResult:()=>result,seek:index=>seeks.push(index)});
    const graph=el('traffic');
    function jump(packet) {
        const event={offsetX:packet*10+5};
        graph.onpointermove(event);
        graph.onclick(event);
        return graph.title;
    }
    await monitor.scan('b',video,null,true);
    graph.clientWidth=video.size/188*10;
    assert.match(el('meter-note').textContent,/Selected video copy/);
    assert.doesNotMatch(jump(4),/Seek pair/);
    assert.deepEqual(seeks,[]);

    setPacketPictureContext(result,{file:restored,clock});
    const pending=monitor.scan('b',restored);
    monitor.follow('b',{...pick,file:restored});
    await pending;
    graph.clientWidth=restored.size/188*10;
    assert.match(el('meter-note').textContent,/Original TS/);
    assert.match(jump(4),/Seek pair 2/);
    assert.doesNotMatch(jump(5),/Seek pair/);
    assert.doesNotMatch(jump(1),/Seek pair/);
    assert.match(jump(2),/Seek pair 1/);
    assert.deepEqual(seeks,[1,0]);
});

test('the report links a measured PCR to a nearby picture inside the verified clock span', async t=>{
    const el=mountDOM(t);
    const original=cueRecording();
    const finalPCR=Buffer.alloc(188,255);
    finalPCR.set([0x47,1,0,0x22,183]);
    const bytes=Buffer.concat([original,finalPCR]);
    const clocks=[[2,256,0],[4,256,1079550],[6,256,3240000]];
    for (const [packet,,ticks] of clocks) {
        const base=Math.floor(ticks/300), ext=ticks%300, offset=packet*188+5;
        bytes[offset]=16;
        bytes.writeUInt32BE(Math.floor(base/2),offset+1);
        bytes[offset+5]=(base%2)*128+126+(ext>>8);
        bytes[offset+6]=ext&255;
    }
    function reportDeck(input) {
        return {sha256:createHash('sha256').update(input).digest('hex'),bytes:input.length,
            program:7,pid:256,frames:[0,1,2].map(i=>[i*3600,i+2,(i+2)*188,i*3600,null,'Packet']),
            transport:{pids:[[0,1,0,0,0],[256,4,0,3,0],[500,1,0,0,0],[4096,1,0,0,0]],
                events:[],tables:[[1,'Initial',7,4096,256,0,0]],pcr:structuredClone(clocks),
                rates:[[256,3,37600],[500,1,12533]],window:[256,2,6,3240000]}};
    }
    mountTransport(()=>{});
    const card=(side=1)=>el('stats-'+side).children;
    const jump=(side=1)=>card(side).find(node=>node.className==='console-key ts-pcr-jump');
    async function status(pattern) {
        for (let i=0;i<100 && !pattern.test(el('status').textContent);i++) await setTimeout(10);
        assert.match(el('status').textContent,pattern);
    }
    let stale;
    for (const variant of ['clean','forged PCR','forged PTS','unresolved','discontinuous']) {
        const input=Buffer.from(bytes);
        if (variant==='discontinuous') input[3*188+5]|=128;
        const b=reportDeck(input);
        if (variant==='forged PCR') b.transport.pcr[1][2]++;
        if (variant==='forged PTS') b.frames[1][0]=b.frames[1][3]=3601;
        if (variant==='unresolved') b.frames[1]=[3600,null,null,null,null,'NoPes'];
        const report={format:'videobench.transport/1',decks:[reportDeck(bytes),b],pairs:[[0,0],[1,1],[2,2]]};
        el('file').files=[new File([JSON.stringify(report)],'generated.json')];
        el('file').onchange();
        await status(/Report only/);
        assert.equal(jump().hidden,true);
        el('a').files=[new File([bytes],'a.ts')];
        el('b').files=[new File([input],'b.ts')];
        el('b').onchange();
        await status(/Both recordings match/);
        el('position').value=2;
        el('position').oninput();
        assert.match(card().find(node=>node.textContent?.includes('Prior PCR')).textContent,/107955[01] at packet 4/);
        assert.equal(jump().hidden,variant!=='clean',variant);
        if (variant==='clean') {
            assert.equal(jump().textContent,'Go to picture 1 · PTS − PCR +0.017 ms (+450 ticks at 27 MHz)');
            stale=jump();
            stale.click();
            assert.equal(el('label').textContent,'Pair 2 of 3');
            assert.match(jump().textContent,/Go to picture 0/);
            jump().click();
            assert.equal(el('label').textContent,'Pair 1 of 3');

            el('position').value=2;
            el('position').oninput();
            const verifiedB=el('b').files[0], oldJump=jump().onclick;
            const replacement=Buffer.from(bytes);
            replacement[replacement.length-1]^=1;
            el('b').files=[new File([replacement],verifiedB.name)];
            el('b').onchange();
            await status(/Recording A matches the report digest/);
            assert.equal(jump().hidden,true);
            assert.equal(jump().onclick,null);
            oldJump();
            assert.equal(el('label').textContent,'Pair 3 of 3');
            assert.equal(jump(0).hidden,false);
            jump(0).click();
            assert.equal(el('label').textContent,'Pair 2 of 3');

            el('b').files=[verifiedB];
            el('b').onchange();
            await status(/Both recordings match/);
            jump().click();
            assert.equal(el('label').textContent,'Pair 1 of 3');
        } else {
            stale.click();
            assert.equal(el('label').textContent,'Pair 3 of 3');
        }
    }
});

test('an unannounced clock reset at a splice keeps the cue packet visible without a picture jump', async t=>{
    const el=mountDOM(t);
    const original=cueRecording();
    // Put the cue immediately before the picture at its scheduled PTS of 7200.
    const bytes=Buffer.concat([original.subarray(0,4*188),original.subarray(5*188),
        original.subarray(4*188,5*188)]);
    bytes.set([16,0,0,0,0,126,0],2*188+5); // Initial PCR.
    let source=new File([bytes],'generated.ts');
    const decodedTimes=[0,40000,80000];
    const map=await verifiedImportedAVCMap(source,{program:7,pid:256,decodedTimes});
    assert.ok(map);
    const samples=decodedTimes.map(timeUs=>({timeUs}));
    const result={sequences:[[],samples],metadata:[null,{decoded:3}],
        pairs:[{reference:null,candidate:0},{reference:null,candidate:2}]};
    const seeks=[];
    const monitor=mountPacketMonitor(null,{getResult:()=>result,seek:index=>seeks.push(index),
        isCueSource:(side,file)=>side==='b' && file===source});
    setPacketPictureContext(result,{file:source,clock:transportClock(map,{rebaseAbsolutePTS:true})});
    await monitor.scan('b',source);
    monitor.update(0);
    const cueRows=()=>el('scan-scte35').children;
    const jump=cueRows().find(node=>node.type==='button');
    assert.equal(jump?.disabled,false);
    jump.click();
    assert.deepEqual(seeks,[1]);

    // Advance the pre-splice PES to 10800 so the next PES resets to 7200.
    // Leave the continuity counters and discontinuity flags untouched.
    const pes=3*188+5+bytes[3*188+4];
    bytes.set(Buffer.from('2100015461','hex'),pes+9);
    source=new File([bytes],'generated.ts');
    assert.equal(await verifiedImportedAVCMap(source,{program:7,pid:256,decodedTimes}),null);
    await monitor.scan('b',source);
    monitor.update(0);
    assert.ok(cueRows().some(node=>node.textContent.startsWith('Packet 4 · splice_insert · Out · Event 8002')));
    const inspect=cueRows().find(node=>node.type==='button');
    assert.equal(inspect?.textContent,'Inspect cue packet 4 · Exact cue picture unavailable');
    inspect.click();
    assert.match(el('finding').textContent,/cue packet 4 .*Exact cue picture unavailable/);
    jump.click();
    assert.deepEqual(seeks,[1]);
});

test('a verified continuity error selects its packet when the next video PES is incomplete', async t=>{
    const el=mountDOM(t);
    const clean=cueRecording();
    const continuation=Buffer.alloc(188,255);
    continuation.set([0x47,1,0,0x13]); // PID 256, CC 3 after CC 1.
    const damaged=Buffer.concat([clean.subarray(0,4*188),continuation,clean.subarray(4*188)]);
    const next=5*188, start=next+5+damaged[next+4];
    damaged[next+3]=0x34;
    damaged.writeUInt16BE(64,start+4);
    const present=6*188-start-6;

    function deck(bytes,broken) {
        const meter=createPacketMeter(bytes.length);
        meter.push(bytes);
        const scan=meter.finish();
        const events=scan.firstFaults.filter(Boolean).map(({packet,pid,kind})=>[packet,pid,kind,1]);
        assert.deepEqual(events,broken?[[4,256,'cc',1]]:[]);
        return {sha256:createHash('sha256').update(bytes).digest('hex'),bytes:bytes.length,
            program:7,pid:256,frames:[0,1,2].map(i=>broken && i===2?[7200,null,null,null,null,'NoPes']:
                [i*3600,i+2,(i+2)*188,i*3600,null,'Packet']),
            transport:{pids:scan.pids.map(row=>[row.pid,row.packets,row.cc,0,row.tei]).sort((a,b)=>a[0]-b[0]),
                events,tables:[],pcr:[],rates:[],window:null}};
    }
    mountTransport(()=>{});
    const report={format:'videobench.transport/1',decks:[deck(clean,false),deck(damaged,true)],pairs:[[0,0],[1,1]]};
    el('file').files=[new File([JSON.stringify(report)],'generated.json')];
    el('file').onchange();
    async function status(pattern) {
        for (let i=0;i<100 && !pattern.test(el('status').textContent);i++) await setTimeout(10);
        assert.match(el('status').textContent,pattern);
    }
    const card=()=>el('stats-1').children;
    await status(/Report only/);
    assert.equal(card().some(node=>node.textContent?.includes('is incomplete')),false);
    el('a').files=[new File([clean],'a.ts')];
    el('b').files=[new File([damaged],'b.ts')];
    el('b').onchange();
    await status(/Both recordings match/);
    const event=card().find(node=>node.type==='range');
    const messages=new Map();
    card().find(node=>node.getContext && node.tabIndex===0).setAttribute=(key,value)=>messages.set(key,value);
    event.oninput();
    assert.equal(messages.get('aria-valuetext'),'Event packet 4');
    const detail=card().find(node=>node.textContent?.startsWith('Event 1/1'));
    assert.match(detail.textContent,/Packet 4 · Continuity count 1 · PID 256 · Byte 752 · CC expected 2, saw 3/);
    assert.ok(detail.textContent.endsWith('Next video PES at packet 5 is incomplete ('+present+' of 64 declared bytes)'));
    const jump=card().find(node=>node.className==='console-key ts-event-jump');
    assert.equal(jump.textContent,'No reliable frame at this continuity error');
    assert.equal(jump.disabled,true);
    assert.equal(jump.onclick,null);
    assert.equal(el('label').textContent,'Pair 1 of 2');

    const replacement=Buffer.from(damaged);
    replacement.writeUInt16BE(present,start+4);
    el('b').files=[new File([replacement],'b.ts')];
    el('b').onchange();
    await status(/Recording B does not match/);
    assert.equal(card().some(node=>node.textContent?.includes('is incomplete')),false);

    report.decks[1]=deck(replacement,true);
    el('file').files=[new File([JSON.stringify(report)],'complete.json')];
    el('file').onchange();
    await status(/Report only/);
    el('a').files=[new File([clean],'a.ts')];
    el('b').files=[new File([replacement],'b.ts')];
    el('b').onchange();
    await status(/Both recordings match/);
    assert.equal(card().some(node=>node.textContent?.includes('is incomplete')),false);
});

test('a restored report links audio events only within the verified picture service', async t=>{
    const el=mountDOM(t);
    const bytes=cueRecording(false,false,1,7,false,true);
    const meter=createPacketMeter(bytes.length);
    meter.push(bytes);
    const scan=meter.finish();
    assert.deepEqual(scan.programs.map(p=>[p.program,p.streams.map(s=>s.pid)]),[[7,[256,257,258]],[9,[512]]]);
    const events=scan.firstFaults.filter(Boolean).map(row=>[row.packet,row.pid,row.kind,1]);
    assert.deepEqual(events,[[5,512,'cc',1],[7,258,'cc',1],[9,257,'cc',1]]);
    const deck={sha256:createHash('sha256').update(bytes).digest('hex'),bytes:bytes.length,
        program:7,pid:256,frames:[2,3,10].map((packet,i)=>[i*3600,packet,packet*188,i*3600,null,'Packet']),
        transport:{pids:scan.pids.map(row=>[row.pid,row.packets,row.cc,0,row.tei]).sort((a,b)=>a[0]-b[0]),
            events,tables:[[1,'Initial',7,4096,256,0,0]],pcr:[],rates:[],window:null}};
    mountTransport(()=>{});
    const report={format:'videobench.transport/1',decks:[deck,deck],pairs:[[0,0],[1,1],[2,2]]};
    const recording=new File([bytes],'generated.ts');
    el('file').files=[new File([JSON.stringify(report)],'generated.json')];
    el('file').onchange();
    async function status(pattern) {
        for (let i=0;i<100 && !pattern.test(el('status').textContent);i++) await setTimeout(10);
        assert.match(el('status').textContent,pattern);
    }
    const card=()=>el('stats-1').children;
    const action=()=>card().find(node=>node.className==='console-key ts-event-jump');
    const selectEvent=i=>{
        const event=card().find(node=>node.type==='range');
        event.value=i;
        event.oninput();
    };
    await status(/Report only/);
    selectEvent(2);
    assert.equal(action().disabled,true,'Report rows alone cannot identify audio service membership');
    el('a').files=[recording];
    el('b').files=[recording];
    el('b').onchange();
    await status(/Both recordings match/);
    selectEvent(1);
    assert.equal(action().disabled,true,'Program 9 audio cannot jump to a Program 7 picture');
    assert.match(card().find(node=>node.textContent?.startsWith('Event 2/')).textContent,/Packet 5.*PID 512/);
    for (const [event,pid] of [[2,258],[3,257]]) {
        selectEvent(event);
        assert.match(card().find(node=>node.textContent?.startsWith('Event '+(event+1)+'/')).textContent,
            new RegExp('PID '+pid));
        assert.equal(action().disabled,false);
        action().click();
        assert.equal(el('label').textContent,'Pair 3 of 3');
        el('position').value=0;
        el('position').oninput();
    }
    const stale=action().onclick;
    const replacement=Buffer.from(bytes);
    replacement[5*188+187]^=1;
    el('b').files=[new File([replacement],recording.name)];
    el('b').onchange();
    await status(/Recording A matches the report digest/);
    selectEvent(2);
    assert.equal(action().disabled,true);
    stale();
    assert.equal(el('label').textContent,'Pair 1 of 3');
});

test('a video TEI flag selects the original packet without a reliable picture PTS', async t=>{
    const el=mountDOM(t);
    const clean=cueRecording();
    const damaged=Buffer.from(clean);
    const packet=3, byte=packet*188, pid=256;
    damaged[byte+1]|=0x80;
    // The flagged PES carries no usable presentation timestamp.
    damaged[byte+5+damaged[byte+4]+9]=0;
    const source=new File([damaged],'generated-tei.ts');
    assert.equal(await verifiedImportedAVCMap(source,{program:7,pid,decodedTimes:[0,40000,80000]}),null);

    const seeks=[];
    const result={sequences:[[],[{timeUs:0},{timeUs:80000}]],metadata:[null,{decoded:2}],
        pairs:[{reference:null,candidate:0},{reference:null,candidate:1}]};
    const monitor=mountPacketMonitor(null,{getResult:()=>result,seek:index=>seeks.push(index)});
    await monitor.scan('b',source);
    const fault=monitor.finding('b','mux');
    assert.deepEqual([fault.kind,fault.packet,fault.byte,fault.pid,fault.pair],['tei',packet,byte,pid,null]);
    assert.match(monitor.inspect('b','mux').textContent,
        /packet 3 · byte 564 · PID 256 · transport error flag set\. Reliable picture PTS unavailable/);
    assert.deepEqual(seeks,[]);

    function deck(bytes) {
        const meter=createPacketMeter(bytes.length);
        meter.push(bytes);
        const scan=meter.finish();
        return {sha256:createHash('sha256').update(bytes).digest('hex'),bytes:bytes.length,program:7,pid,
            frames:(bytes===damaged?[0,2]:[0,1,2]).map(i=>[i*3600,i+2,(i+2)*188,i*3600,null,'Packet']),
            transport:{pids:scan.pids.map(row=>[row.pid,row.packets,row.cc,0,row.tei]).sort((a,b)=>a[0]-b[0]),
                events:scan.firstFaults.filter(Boolean).map(row=>[row.packet,row.pid,row.kind,1]),
                tables:[],pcr:[],rates:[],window:null}};
    }
    mountTransport(()=>{});
    const report={format:'videobench.transport/1',decks:[deck(clean),deck(damaged)],pairs:[[0,0],[2,1]]};
    el('file').files=[new File([JSON.stringify(report)],'generated-tei.json')];
    el('file').onchange();
    for (let i=0;i<100 && !/Report only/.test(el('status').textContent);i++) await setTimeout(10);
    assert.match(el('status').textContent,/Report only/);
    el('a').files=[new File([clean],'generated-clean.ts')];
    el('b').files=[source];
    el('b').onchange();
    for (let i=0;i<100 && !/Both recordings match/.test(el('status').textContent);i++) await setTimeout(10);
    assert.match(el('status').textContent,/Both recordings match/);
    const card=el('stats-1').children;
    const markers=new Map();
    card.find(node=>node.getContext && node.tabIndex===0).setAttribute=(key,value)=>markers.set(key,value);
    const event=card.find(node=>node.type==='range');
    event.oninput();
    assert.equal(markers.get('aria-valuetext'),'Event packet 3');
    assert.match(card.find(node=>node.textContent?.startsWith('Event 1/1')).textContent,
        /Packet 3 · Transport error count 1 · PID 256 · Byte 564/);
    const jump=card.find(node=>node.className==='console-key ts-event-jump');
    assert.equal(jump.textContent,'Reliable picture PTS unavailable at this TEI flag');
    assert.equal(jump.disabled,true);
    assert.equal(jump.onclick,null);
    assert.equal(el('label').textContent,'Pair 1 of 2');
});

test('older AVC report keeps unknown observations and cue navigation after a file mismatch', async t=>{
    const el=mountDOM(t);
    const bytes=cueRecording();
    const original=new File([bytes],'original.ts');
    const replacement=Buffer.from(bytes);
    replacement[5*188+5]^=1;
    const deck={sha256:createHash('sha256').update(bytes).digest('hex'),bytes:bytes.length,
        program:7,pid:256,frames:[0,1,2].map(i=>[i*3600,i+2,(i+2)*188,i*3600,null,'Packet']),
        transport:{pids:[[0,1,0,0,0],[256,3,0,0,0],[500,1,0,0,0],[4096,1,0,0,0]],
            events:[],tables:[],pcr:[],rates:[],window:null}};
    const candidate={...deck,transport:{...deck.transport,
        cues:[[5,5,500,'Out',8002,wrap-1800,9000,7200,null,null]]}};
    const json=JSON.stringify({format:'videobench.transport/1',decks:[deck,candidate],pairs:[[0,0],[2,2]]});
    const mount=mountTransport(()=>{});
    async function status(pattern) {
        for (let i=0;i<100 && !pattern.test(el('status').textContent);i++) await setTimeout(10);
        assert.match(el('status').textContent,pattern);
    }
    const lines=id=>el(id).children.map(node=>node.textContent);
    const cues=el('counters').children.find(node=>node.id==='ts-cues');
    const cueAction=prefix=>cues.children.flatMap(node=>node.children)
        .flatMap(node=>node.children).find(node=>node.textContent?.startsWith(prefix));
    el('file').files=[new File([json],'older.json')];
    el('file').onchange();
    await status(/Report only/);
    el('open-scte35').click();
    el('a').files=[original];
    el('b').files=[new File([replacement],original.name)];
    el('b').onchange();
    await status(/Recording B does not match/);
    assert.equal(mount.summary()?.verified,false);
    assert(lines('report-scte35').includes('Cues unreported · Section errors unreported'));
    assert(lines('report-scte35').includes('Cues 1 · Section errors unreported'));
    assert(lines('report-sei').includes('SEI unreported'));
    assert.equal(cueAction('Cue and picture program evidence unavailable')?.disabled,true);
    assert.equal(el('label').textContent,'Pair 1 of 2');

    el('b').files=[original];
    el('b').onchange();
    await status(/Both recordings match/);
    assert(lines('report-scte35').includes('Cues 1 · Section errors unreported'));
    const jump=cueAction('Go to picture 2 · Program 7 · Exact PTS 7200');
    assert.equal(jump?.disabled,false);
    jump.click();
    assert.equal(el('label').textContent,'Pair 2 of 2');
});

test('combined AVC evidence stays reviewable when the operator closes during verification', async t=>{
    const el=mountDOM(t);
    const bytes=cueRecording();
    const original=new File([bytes],'original.ts');
    const seiByte=bytes.indexOf(Buffer.from('000001060510','hex'))+3;
    const deck={sha256:createHash('sha256').update(bytes).digest('hex'),bytes:bytes.length,
        program:7,pid:256,frames:[0,1,2].map(i=>[i*3600,i+2,(i+2)*188,i*3600,null,'Packet']),
        sei:[[1,3,seiByte,3,3600,'Avc',5,16,'Unregistered']],
        transport:{pids:[[0,1,0,0,0],[256,3,0,0,0],[500,1,0,0,0],[4096,1,0,0,0]],
            events:[],tables:[],pcr:[],rates:[],window:null,
            cues:[[5,5,500,'Out',8002,wrap-1800,9000,7200,null,null]]}};
    const json=JSON.stringify({format:'videobench.transport/1',decks:[deck,deck],pairs:[[0,0],[2,2]]});
    const review=mountTransport(()=>{});
    async function status(pattern) {
        for (let i=0;i<100 && !pattern.test(el('status').textContent);i++) await setTimeout(10);
        assert.match(el('status').textContent,pattern);
    }
    el('open-scte35').click();
    el('file').files=[new File([json],'combined.json')];
    el('file').onchange();
    await status(/Report only/);
    el('a').files=[original];
    el('b').files=[original];
    el('b').onchange();
    await status(/Both recordings match/);

    const wrong=Buffer.from(bytes);
    wrong[5*188+9]^=1;
    const replacement=new File([wrong],original.name);
    const started=Promise.withResolvers(), contents=Promise.withResolvers();
    replacement.arrayBuffer=()=>{started.resolve();return contents.promise;};
    el('b').files=[replacement];
    el('b').onchange();
    await started.promise;
    el('close').click();
    assert.equal(el('view').open,false);
    contents.resolve(wrong.buffer.slice(wrong.byteOffset,wrong.byteOffset+wrong.byteLength));
    await status(/Recording B does not match.*Recording A matches/);
    assert.equal(review.summary()?.verified,false);

    assert.equal(el('open-scte35').textContent,'Review separate report');
    el('open-scte35').click();
    const cues=el('counters').children.find(node=>node.id==='ts-cues');
    assert.equal(el('view').open,true);
    assert.equal(cues.open,true);
    const cards=cues.children.find(node=>node.className==='ts-decks').children;
    const [cueA,cueB]=cards.map(card=>card.children.find(node=>node.type==='button'));
    assert.match(cueA.textContent,/Go to picture 2 · Program 7 · Exact PTS 7200/);
    assert.equal(cueB.disabled,true);
    cueA.click();
    assert.equal(el('label').textContent,'Pair 2 of 2');
    el('close').click();
    const links=el('report-sei').children.filter(node=>node.type==='button');
    assert.deepEqual(links.map(node=>node.textContent),
        ['Go to A picture 1 · Packet 3 · Byte '+seiByte+' · Exact PTS 3600']);
    links[0].click();
    assert.equal(el('view').open,true);
    assert.equal(el('label').textContent,'Picture A 1');
});

test('cue and SEI jumps stay with their transport report selection', async t=>{
    const el=mountDOM(t);
    const candidate=cueRecording();
    const reference=Buffer.from(candidate);
    reference.fill(255,5*188);
    reference.set([0x47,0x1f,0xff,0x10],5*188);
    const bytes=[reference,candidate,Buffer.alloc(6*188,2)];
    const files=bytes.map(body=>new File([body],'recording.ts'));
    const decks=bytes.map(body=>({sha256:createHash('sha256').update(body).digest('hex'),bytes:body.length,
        program:7,pid:256,frames:[0,1,2].map(p=>[p*3600,p+2,(p+2)*188,p*3600,null,'Packet']),
        transport:{pids:[[0,1,0,0,0],[256,3,0,0,0],[500,1,0,0,0],[4096,1,0,0,0]],events:[],tables:[],pcr:[],rates:[],window:null}}));
    decks[0].transport.pids=[[0,1,0,0,0],[256,3,0,0,0],[4096,1,0,0,0],[8191,1,0,0,0]];
    decks[1].transport.cues=[
        [5,5,500,'Out',8002,wrap-1800,9000,7200,null,null],
        [5,5,500,'ImmediateOut',8002,null,0,null,null,null],
        [5,5,500,'Out',8002,7201,0,7201,null,null]
    ];
    decks[1].transport.cue_errors=[[5,5,500,'crc']];
    const seiByte=candidate.indexOf(Buffer.from('000001060510','hex'))+3;
    const sei=[1,3,seiByte,3,3600,'Avc',5,16,'Unregistered'];
    decks[1].sei=[sei];
    const pairs=[[0,0],[1,2]];
    const wrongProgram={...decks[1],program:9};
    // B picture 0 really has PTS 0 and is paired. Only the claimed cue time changes.
    const [scheduled,...otherCues]=decks[1].transport.cues;
    const wrongTime={...decks[1],transport:{...decks[1].transport,cues:[
        [...scheduled.slice(0,5),wrap-9000,9000,0,...scheduled.slice(8)],...otherCues
    ]}};
    const reportJSON=(b,pairs)=>JSON.stringify({format:'videobench.transport/1',decks:[decks[0],b],pairs});
    const mount=mountTransport(()=>{});
    async function read(b,pairs) {
        el('file').files=[new File([reportJSON(b,pairs)],'report.json')];
        el('file').onchange();
        await waitForStatus(/Report only/);
        assert.equal(mount.summary()?.count,2);
    }
    async function waitForStatus(pattern) {
        for (let i=0;i<100 && !pattern.test(el('status').textContent);i++) await setTimeout(10);
        assert.match(el('status').textContent,pattern);
    }
    function find(node,prefix) {
        if (node.textContent?.startsWith(prefix)) return node;
        return node.children.map(child=>find(child,prefix)).find(Boolean);
    }

    async function verify(candidateFile=files[1]) {
        el('a').files=[files[0]];
        el('b').files=[candidateFile];
        el('b').onchange();
        await waitForStatus(/Both recordings match/);
    }
    await read(decks[1],pairs);
    const unverified=find(el('counters'),'Cue and picture program evidence unavailable');
    assert.equal(unverified.disabled,true);
    assert.equal(unverified.onclick,null);
    assert.equal(el('label').textContent,'Pair 1 of 2');
    await verify();
    assert.equal(mount.summary()?.verified,true);
    const counters=el('counters');
    assert.ok(find(counters,'1/2 · Event 8002'));
    const go=find(counters,'Go to picture 2 · Program 7 · Exact PTS 7200');
    assert.equal(go.disabled,false);
    const jumpCue=go.onclick;
    const jumpSei=find(el('counters'),'Next picture with SEI').onclick;
    jumpSei();
    assert.equal(el('deck-0').heading.textContent,'A · Unpaired');
    assert.equal(el('label').textContent,'Picture B 1');
    jumpCue();
    assert.equal(el('label').textContent,'Pair 2 of 2');
    assert.equal(el('position').valueAsNumber,1);
    assert.equal(el('deck-1').heading.textContent,'B · Picture 2');

    const nextRecord=find(counters,'Next record');
    nextRecord.onclick();
    assert.equal(go.textContent,'No scheduled cue time');
    assert.equal(go.disabled,true);
    assert.equal(go.onclick,null);
    nextRecord.onclick();
    assert.equal(go.textContent,'No picture with exact cue PTS');
    assert.equal(go.disabled,true);
    assert.equal(go.onclick,null);
    find(counters,'▶').onclick();
    assert.ok(find(counters,'2/2 · Section error'));
    assert.ok(find(counters,'CRC mismatch'));
    const corrupt=find(counters,'Section error · no cue time');
    assert.equal(corrupt.disabled,true);
    assert.equal(corrupt.onclick,null);

    el('mode').onchange();
    el('b').files=[files[2]];
    jumpCue();
    assert.equal(el('label').textContent,'Pair 1 of 2');
    el('b').onchange();
    await waitForStatus(/Recording B does not match/);
    jumpCue();
    assert.equal(el('label').textContent,'Pair 1 of 2');
    jumpSei();
    assert.equal(el('label').textContent,'Pair 1 of 2');

    for (const [control,pts] of [[wrongProgram,7200],[wrongTime,0]]) {
        assert.equal(cuePicture(control,control.transport.cues[0]),pts===0?0:2);
        await read(control,pairs);
        await verify();
        // Start away from either claimed target so a mistaken jump is visible.
        const start=pts===0?1:0;
        el('position').value=String(start);
        el('position').oninput();
        const refused=find(el('counters'),'Cue and picture program evidence unavailable');
        assert.equal(refused.disabled,true);
        assert.equal(refused.onclick,null);
        assert.ok(find(el('counters'),'Out · PTS '+pts));
        assert.equal(el('position').valueAsNumber,start);
        assert.equal(el('label').textContent,'Pair '+(start+1)+' of 2');
    }
    jumpCue();
    assert.equal(el('label').textContent,'Pair 2 of 2');

    const cancelledBytes=cueRecording(true);
    const cancelled={...decks[1],bytes:cancelledBytes.length,
        sha256:createHash('sha256').update(cancelledBytes).digest('hex'),
        transport:{...decks[1].transport,
            pids:decks[1].transport.pids.map(row=>row[0]===500?[500,2,0,0,0]:row),
            cues:[scheduled,[6,6,500,'Cancel',8002,null,0,null,null,null]]}};
    await read(cancelled,pairs);
    await verify(new File([cancelledBytes],'cancelled.ts'));
    assert.equal(mount.summary()?.verified,true);
    assert.ok(find(counters,'Cancelled · Δ PTS unavailable'));
    const cancelledAction=find(counters,'Cue and picture program evidence unavailable');
    assert.equal(cancelledAction?.disabled,true,'The cancelled timed record must lose its jump');
    assert.equal(cancelledAction.onclick,null);
    find(counters,'Next record').onclick();
    assert.equal(cancelledAction.textContent,'No scheduled cue time');
    assert.equal(cancelledAction.disabled,true);
    assert.equal(cancelledAction.onclick,null);
    assert.equal(el('label').textContent,'Pair 1 of 2');

    await read(decks[2],[[0,0],[2,1]]);
    jumpCue();
    jumpSei();
    assert.equal(el('deck-1').heading.textContent,'B · Picture 0');

    await t.test('transport evidence links only the verified AVC report picture',async ()=>{
        const {cues,cue_errors,...transport}=decks[1].transport;
        const seiOnly={...decks[1],transport};
        const panel=el('report-sei'), link=()=>find(panel,'Go to B picture');
        await read(seiOnly,pairs);
        assert.equal(link(),undefined);
        el('position').value='1';
        el('position').oninput();
        await verify();
        assert.equal(el('label').textContent,'Pair 2 of 2');
        assert.equal(link()?.textContent,'Go to B picture 1 · Packet 3 · Byte '+seiByte+' · Exact PTS 3600');
        const jumpVerified=link().onclick;
        const seiPanel=el('counters').children.find(node=>node.id==='ts-sei');
        seiPanel.hidden=true;
        el('view').open=false;
        jumpVerified();
        assert.equal(el('view').open,false);
        assert.equal(el('label').textContent,'Pair 2 of 2');
        seiPanel.hidden=false;
        jumpVerified();
        assert.equal(el('label').textContent,'Picture B 1');
        assert.equal(el('deck-1').heading.textContent,'B · Picture 1');
        assert.equal(el('view').open,true);
        el('unverify').onclick();
        assert.equal(link(),undefined);
        assert.equal(el('label').textContent,'Picture B 1');

        for (const control of [
            {...seiOnly,program:9},
            {...seiOnly,sei:[sei.map((value,i)=>i===2?seiByte+1:value)]},
            {...seiOnly,sei:[sei,sei]},
            {...seiOnly,frames:seiOnly.frames.map((frame,i)=>i===1?[...frame.slice(0,4),3500,'Packet']:frame)}
        ]) {
            await read(control,pairs);
            await verify();
            assert.equal(link(),undefined);
            jumpVerified();
            assert.equal(el('label').textContent,'Pair 1 of 2');
        }
    });

    await t.test('a same-name, same-size replacement discards earlier SEI actions', {timeout:3000}, async ()=>{
        const original=files[1];
        const body=cueRecording(false,false,2);
        const replacement=new File([body],original.name);
        const digest=createHash('sha256').update(body).digest('hex');
        assert.equal(replacement.name,original.name);
        assert.equal(replacement.size,original.size);
        assert.notEqual(digest,decks[1].sha256);
        const byte=body.indexOf(Buffer.from('000001060510','hex'))+3;
        const replacementDeck={...decks[1],sha256:digest,
            sei:[[2,4,byte,4,7200,...sei.slice(5)]]};
        const link=()=>find(el('report-sei'),'Go to B picture');

        await read(decks[1],pairs);
        await verify();
        const oldLink=link().onclick;
        const oldNext=find(counters,'Next picture with SEI').onclick;
        const started=Promise.withResolvers(), contents=Promise.withResolvers();
        const delayed=new File([candidate],original.name);
        delayed.arrayBuffer=()=>{started.resolve();return contents.promise;};
        el('b').files=[delayed];
        el('b').onchange();
        await started.promise;

        el('b').files=[replacement];
        el('b').onchange();
        await waitForStatus(/Recording B does not match/);
        assert.equal(link(),undefined);

        await read(replacementDeck,pairs);
        await verify(replacement);
        const newLink=link();
        assert.equal(newLink?.textContent,'Go to B picture 2 · Packet 4 · Byte '+byte+' · Exact PTS 7200');
        contents.resolve(await original.arrayBuffer());
        await setTimeout(0);
        assert.equal(mount.summary()?.verified,true);
        assert.equal(link(),newLink);
        assert.match(el('status').textContent,/Both recordings match/);
        oldLink();
        oldNext();
        assert.equal(el('label').textContent,'Pair 1 of 2');
        assert.equal(el('position').valueAsNumber,0);
        assert.equal(el('deck-1').heading.textContent,'B · Picture 0');
        newLink.onclick();
        assert.equal(el('label').textContent,'Pair 2 of 2');
        assert.equal(el('deck-1').heading.textContent,'B · Picture 2');
    });

    const output=process.env.VIDEOBENCH_CUE_FIXTURES;
    if (output) {
        await mkdir(output);
        for (const [name,body] of [
            ['reference.ts',reference],['candidate.ts',candidate],
            ['cue.json',reportJSON(decks[1],pairs)],
            ['wrong-program.json',reportJSON(wrongProgram,pairs)],
            ['wrong-time.json',reportJSON(wrongTime,pairs)]
        ]) await writeFile(join(output,name),body,{flag:'wx'});
    }
});
