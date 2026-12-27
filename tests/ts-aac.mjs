// SPDX-License-Identifier: LGPL-2.1-or-later
// node tests/ts-aac.mjs
// In-memory parser vectors only. The tiny marker payloads are not decodable.
import assert from 'node:assert/strict';
import {File} from 'node:buffer';
import {readTransportAAC} from '../lab/videobench/transport-picture.js';
import {programAudioTrack,transportAudioPreview} from '../lab/videobench/quick-encode.js';

const wrap=2**33;
const first={program:7,pmt:0x1000,video:256,audio:257,pts:wrap-1000,hz:48000,channels:2};
const second={program:19,pmt:0x1001,video:512,audio:513,pts:90000,hz:44100,channels:1};
const word=n=>[n>>8,n&255];

function packet(pid,cc,payload,start=true) {
    assert.ok(payload.length<=182);
    const ts=Buffer.alloc(188,255);
    ts.set([0x47,(start?64:0)|(pid>>8),pid&255,0x30|cc,183-payload.length,0]);
    ts.set(payload,188-payload.length);
    return ts;
}

function table(pid,id,number,rows) {
    const section=[id,...word(0xb000+9+rows.length),...word(number),0xc1,0,0,...rows];
    let crc=-1;
    for (const byte of section) {
        crc^=byte<<24;
        for (let i=0;i<8;i++) crc=(crc<<1)^(crc<0?0x04c11db7:0);
    }
    return packet(pid,0,[0,...section,...word(crc>>>16),...word(crc&65535)]);
}
const stream=(type,pid)=>[type,...word(0xe000|pid),0xf0,0];
function pmt(s,audio=stream(15,s.audio)) {
    return table(s.pmt,2,s.program,[...word(0xe000|s.video),0xf0,0,...stream(27,s.video),...audio]);
}

function pes(id,t,body) {
    const clock=[0x21+Math.floor(t/2**30)*2,Math.floor(t/2**22),
        Math.floor(t/2**15)*2+1,Math.floor(t/128),t*2+1];
    return Buffer.from([0,0,1,id,...word(8+body.length),0x80,0x80,5,...clock,...body]);
}

function adts(s,raw) {
    const length=7+raw.length, index=({48000:3,44100:4,32000:5,24000:6})[s.hz];
    assert(Number.isInteger(index));
    return [255,0xf1,0x40|(index<<2),s.channels<<6,length>>3,((length&7)<<5)|31,0xfc,...raw];
}

// Two raw blocks in the first PES, one in the next. Split the first ADTS
// header across a packet-counter wrap. The first service also wraps its PTS.
function payload(s,delta=0) {
    const tag=(s.channels-1)<<5;
    const a=pes(0xc0,s.pts,[...adts(s,[tag,0xe0]),...adts(s,[tag,1,0xe0])]);
    const t=(s.pts+Math.round(2048*90000/s.hz)+delta+wrap)%wrap;
    const b=pes(0xc0,t,adts(s,[tag,2,3,0xe0]));
    return [packet(s.video,0,pes(0xe0,s.pts,[0])),packet(s.audio,15,a.subarray(0,17)),
        packet(s.audio,0,a.subarray(17),false),packet(s.audio,1,b)];
}
function recording({multi=false,audio,delta}={}) {
    const services=multi?[second,first]:[first];
    const pat=table(0,0,1,services.flatMap(s=>[...word(s.program),...word(0xe000|s.pmt)]));
    const data=payload(first,delta);
    if (!multi) return [pat,pmt(first,audio),...data];
    const other=payload(second);
    return [pat,pmt(second),pmt(first,audio),...other.flatMap((p,i)=>[p,data[i]])];
}
function read(packets,s=first,signal) {
    return readTransportAAC(new File(packets,'fixture.ts'),s.program,s.video,signal);
}
async function verify(packets,s) {
    const out=await read(packets,s), tag=(s.channels-1)<<5;
    assert.equal(out.pid,s.audio);
    assert.equal(out.pts,s.pts);
    assert.equal(out.hz,s.hz);
    assert.equal(out.channels,s.channels);
    assert.deepEqual(out.config,s===first?Uint8Array.of(0x11,0x90):Uint8Array.of(0x12,0x08));
    assert.deepEqual(out.sizes,[2,3,4]);
    assert.deepEqual(out.bytes,Uint8Array.of(tag,0xe0,tag,1,0xe0,tag,2,3,0xe0));
}

await verify(recording(),first);
const mux=recording({multi:true});
await verify(mux,first);
await verify(mux,second);
// Video starts after the 33-bit wrap. Preserve a complete preroll packet
// and a partial packet in the edit without changing the presentation clock.
const audio=await read(mux,first);
const clock={hz:1000000,originUs:Math.round(3200*100/9),ticks:16000};
const cut=programAudioTrack(audio,clock);
assert.deepEqual(cut.sizes,[3,4]);
assert.deepEqual(cut.bytes,audio.bytes.slice(2));
assert.deepEqual(cut.edit,{start:1216,span:16000});
assert.deepEqual(cut.runs,[2,1024]);
assert.equal(cut.duration,2048);
assert.equal(cut.videoSpan,16000);
// The meter borrows an audio-only copy. Keep the source packets intact,
// including preroll, and use the same edit list as a selected-program export.
const source={file:new File(recording(),'source.ts'),program:first.program,pid:first.video};
const info={originUs:clock.originUs,duration:clock.ticks/clock.hz};
const preview=await transportAudioPreview(source,info);
assert.equal(preview.type,'audio/mp4');
const bytes=Buffer.from(await preview.arrayBuffer());
const mdat=bytes.indexOf('mdat'), edit=bytes.indexOf('elst');
assert(mdat>0 && edit>0 && bytes.includes('mp4a') && !bytes.includes('avc1',mdat));
assert(bytes.subarray(mdat+4,mdat+bytes.readUInt32BE(mdat-4)-4).equals(cut.bytes));
assert.equal(bytes.readUInt32BE(edit+12),cut.edit.span);
assert.equal(bytes.readUInt32BE(edit+16),cut.edit.start);
assert.equal(await transportAudioPreview({...source,pid:second.video},info),source.file);
assert.equal(await transportAudioPreview(source,{...info,duration:1}),source.file);
await assert.rejects(transportAudioPreview(source,info,AbortSignal.abort()),{name:'AbortError'});
assert.throws(()=>programAudioTrack(audio,{...clock,originUs:-20000}),RangeError);
assert.throws(()=>programAudioTrack(audio,{...clock,ticks:50000}),RangeError);
assert.throws(()=>programAudioTrack(audio,{...clock,originUs:undefined}),RangeError);
// The built-in second service is 1,200 ticks late at 90 kHz (640 AAC
// samples). Preserve that delay, including when the clocks cross the wrap.
const lateClock={hz:1000000,originUs:0,ticks:60000};
for(const [pts,videoPTS] of [[1200,0],[900,wrap-300]]) {
    const late=programAudioTrack({...audio,pts},{...lateClock,originUs:Math.round(videoPTS*100/9)});
    assert.deepEqual(late.edit,{delay:13333,start:0,span:46667});
    assert.equal(late.span,lateClock.ticks);
    assert.deepEqual(late.bytes,audio.bytes);
}
assert.throws(()=>programAudioTrack({...audio,pts:1921},lateClock),RangeError,'late by more than one AAC block');
assert.throws(()=>programAudioTrack({...audio,pts:1200},{...lateClock,ticks:80000}),RangeError,'missing AAC tail');
// Keep the program, PID and channel count unchanged. Only the sampling
// frequency index and the associated packet clock vary in this control.
const low={...first,hz:32000};
function atRate(hz) {
    return [...recording().slice(0,2),...payload({...low,hz})];
}
const lowPackets=atRate(low.hz);
const selected=pieces=>readTransportAAC(new File(pieces,'rate.ts'),low.program,low.video,undefined,{pid:low.audio});
const lowTrack=await selected(lowPackets);
assert.equal(lowTrack.hz,32000);
assert.deepEqual(lowTrack.config,Uint8Array.of(0x12,0x90));
assert.deepEqual(lowTrack.sizes,[2,3,4]);
const unsafe={name:'TransportAudioError'};
await assert.rejects(read(mux,{...first,video:second.video}),unsafe,'video belongs to another program');
await assert.rejects(read(mux,{...first,program:8}),unsafe,'missing service');
for (const [name,audio] of [
    ['no audio',[]],
    ['LATM',stream(17,first.audio)],
    ['two AAC tracks',[...stream(15,first.audio),...stream(15,258)]],
    ['AAC and AC-3',[...stream(15,first.audio),...stream(0x81,258)]]
]) await assert.rejects(read(recording({audio})),unsafe,name);

// Offsets from the ends of the short payloads, after adaptation stuffing.
const pesStart=188-17, lastHeader=188-11;
const changedRate=atRate(32000);
assert.equal(changedRate[5][lastHeader+2],0x54);
changedRate[5][lastHeader+2]=0x50;
await assert.rejects(selected(changedRate),unsafe,'later 44.1 kHz header on a 32 kHz PID');
await assert.rejects(selected(atRate(24000)),unsafe,'unsupported 24 kHz');
assert.equal((await selected(lowPackets)).hz,32000);
for (const [name,damage] of [
    ['bad PMT CRC',p=>p[1][187]^=1],
    ['audio packet loss',p=>p[4][3]++],
    ['transport error',p=>p[3][1]|=128],
    ['scrambling',p=>p[5][3]|=128],
    ['discontinuity',p=>p[5][5]|=128],
    ['truncated PES',p=>p.splice(-2)],
    ['invalid PTS marker',p=>p[3][pesStart+13]&=254],
    ['bad PES length',p=>p[3][pesStart+5]++],
    ['ADTS sync',p=>p[3][pesStart+14]=0],
    ['changed sampling rate',p=>p[5][lastHeader+2]=0x50],
    ['changed channel count',p=>p[5][lastHeader+3]=64],
    ['ADTS length',p=>p[5][lastHeader+4]++],
    ['multiple raw blocks',p=>p[5][lastHeader+6]|=1],
    ['missing END element',p=>p[5][187]=0]
]) {
    const packets=recording();
    damage(packets);
    await assert.rejects(read(packets),unsafe,name);
}
for (const delta of [-3840,-1920,1920]) {
    await assert.rejects(read(recording({delta})),unsafe,'duplicate, early or late second PES timestamp');
}
// A 44.1 kHz block does not occupy an integer number of 90 kHz ticks.
// Rounding each step to 2090 is initially plausible but eventually drifts.
for (const drift of [false,true]) {
    const packets=mux.slice();
    for (let i=3;i<12;i++) {
        const t=second.pts+(drift?i*2090:Math.round(i*1024*90000/second.hz));
        packets.push(packet(second.audio,i-1,pes(0xc0,t,adts(second,[0,0xe0]))));
    }
    if (drift) await assert.rejects(read(packets,second),unsafe,'cumulative timestamp drift');
    else assert.equal((await read(packets,second)).sizes.length,12);
}
await assert.rejects(read(mux,first,AbortSignal.abort()),{name:'AbortError'});
const controller=new AbortController();
const pending=read(mux,first,controller.signal);
controller.abort();
await assert.rejects(pending,{name:'AbortError'});
console.log('PASS TS AAC program selection, ADTS extraction, 33-bit clocks, damaged tracks and cancellation.');
