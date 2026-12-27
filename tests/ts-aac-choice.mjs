// SPDX-License-Identifier: LGPL-2.1-or-later
// node tests/ts-aac-choice.mjs
// Generated parser markers only. These short payloads are not decodable.
import assert from 'node:assert/strict';
import {createPacketMeter,readTransportAAC} from '../lab/videobench/transport-picture.js';

const word=n=>[n>>8,n&255];
function packet(pid,data,cc=0) {
    const bytes=Buffer.alloc(188,255);
    bytes.set([0x47,64|(pid>>8),pid,0x30|cc,183-data.length,0]);
    bytes.set(data,188-data.length);
    return bytes;
}
function table(pid,id,program,rows,cc=0,version=0) {
    const section=[id,...word(0xb000+9+rows.length),...word(program),0xc1|(version<<1),0,0,...rows];
    let crc=-1;
    for (const byte of section) {
        crc^=byte<<24;
        for (let i=0;i<8;i++) crc=(crc<<1)^(crc<0?0x04c11db7:0);
    }
    return packet(pid,[0,...section,...word(crc>>>16),...word(crc&65535)],cc);
}
const tag=(...codes)=>[10,4*codes.length,...codes.flatMap(code=>[...Buffer.from(code),0])];
const eng=tag('eng'), spa=tag('spa');
const stream=(pid,info,type=15)=>[type,...word(0xe000|pid),...word(0xf000+info.length),...info];
const pat=table(0,0,1,[0,101,0xf0,0]);
function pmt(first,second,secondType=15,cc=0) {
    return table(4096,2,101,[0xe1,0,0xf0,0,...stream(256,[],27),
        ...stream(257,first),...(second?stream(258,second,secondType):[])],cc);
}
const video=packet(256,[0,0,1,0xe0,0,0,128,0,0]);
const audio=(pid,marker)=>packet(pid,[0,0,1,0xc0,0,18,128,128,5,33,0,1,0,1,
    255,241,76,64,1,95,252,0,marker,224]);
const file=(map,a=11,b=22,...extra)=>new File([pat,map,video,audio(257,a),audio(258,b),...extra],'choice.ts');
const read=(f,choice)=>readTransportAAC(f,101,256,undefined,choice);
const refuse=(f,choice)=>assert.rejects(read(f,choice),{name:'TransportAudioError'});

async function tracks(f) {
    const meter=createPacketMeter(f.size);
    meter.push(new Uint8Array(await f.arrayBuffer()));
    const saved=meter.finish();
    assert.ok(!JSON.stringify(saved).includes('"language"'));
    assert.deepEqual(meter.audioTracks(102),[]);
    const list=meter.audioTracks(101);
    list[0].language='changed';
    return meter.audioTracks(101);
}

for (const reverse of [false,true]) {
    const f=reverse ? file(pmt(spa,eng),22,11) : file(pmt(eng,spa));
    const expected=[{pid:257,codec:'AAC',language:reverse?'spa':'eng'},
        {pid:258,codec:'AAC',language:reverse?'eng':'spa'}];
    assert.deepEqual(await tracks(f),expected);
    await refuse(f);
    for (const {pid,language} of expected) {
        for (const choice of [{language},{pid},{pid,language:language.toUpperCase()}]) {
            const result=await read(f,choice);
            assert.equal(result.pid,pid);
            assert.equal(result.language,language);
            assert.deepEqual(result.bytes,Uint8Array.of(0,language==='eng'?11:22,224));
        }
        await refuse(f,{pid,language:language==='eng'?'spa':'eng'});
    }
    for (const bad of [null,{},7,{pid:256},{pid:259},{pid:'257'},{language:'fra'},
        {pid:257,language:'en'},{pid:257,language:null},{pid:0,language:'spa'}]) await refuse(f,bad);
}

// A single AAC track remains automatic. The explicit choice carries its
// verified PID and language to the muxer, including on a one-track program.
const only=data=>new File([pat,pmt(eng),video,data],'single.ts');
const mono=only(audio(257,11));
assert.deepEqual(await tracks(mono),[{pid:257,language:'eng',codec:'AAC'}]);
assert.equal((await read(mono)).language,'eng');
assert.deepEqual(await read(mono),await read(mono,{pid:257,language:'eng'}));
// A program may vanish from a PAT and return on a new PMT PID. Losing
// the old service object must not turn the new empty list into permission
// to omit a track. Keep the warning scoped to this recording and program.
const silentMap=(program,pid,cc,version)=>table(pid,2,program,[0xe1,0,0xf0,0,...stream(256,[],27)],cc,version);
const remove=table(0,0,1,[0,102,0xf0,1],1,1);
const restore=table(0,0,1,[0,102,0xf0,1,0,101,0xf0,2],2,2);
function scan(...packets) {
    const bytes=Buffer.concat(packets), meter=createPacketMeter(bytes.length);
    meter.push(bytes);
    const result=meter.finish();
    assert.equal(result.crc+result.invalid+result.cc,0);
    return meter;
}
assert.deepEqual(scan(pat,silentMap(101,4096,0,0)).audioTracks(101),[]);
assert.equal(scan(pat,pmt(eng),silentMap(101,4096,1,1)).audioTracks(101),undefined);
assert.deepEqual(scan(pat,pmt(eng),remove).audioTracks(101),[]);
const restored=scan(pat,pmt(eng),remove,silentMap(102,4097,0,0),restore,silentMap(101,4098,0,0));
assert.equal(restored.audioTracks(101),undefined);
assert.deepEqual(restored.audioTracks(102),[]);
console.log('PASS lost audio stays unverified after PAT removal and return. Other silent programs stay available.');
const surround=audio(257,11);
surround[180]|=1; // ADTS channel_configuration 6 (5.1), high bit.
surround[181]=128;
await assert.rejects(read(only(surround),{pid:257,language:'eng'}),/mono or stereo/);

const opus=file(pmt(eng,[5,4,...Buffer.from('Opus'),...spa],6));
assert.deepEqual((await tracks(opus))[1],{pid:258,codec:'Opus',language:'spa'});
await refuse(opus);
await refuse(opus,{pid:258});
assert.equal((await read(opus,{pid:257})).pid,257);
// Private PES and private types such as 0x82 can carry additional sound.
// An identified metadata stream or registered cue is not an audio choice.
for (const type of [6,0x82,0xff]) {
    const unidentified=file(pmt(eng,spa,type));
    assert.deepEqual((await tracks(unidentified))[1],{pid:258,codec:'Unknown private stream',language:null});
    await refuse(unidentified);
    await refuse(unidentified,{language:'eng'});
    assert.equal((await read(unidentified,{pid:257})).pid,257);
}
for (const [type,info] of [[0x15,[]],[0x86,[5,4,...Buffer.from('CUEI')]]]) {
    const metadata=file(pmt(eng,info,type));
    assert.deepEqual(await tracks(metadata),await tracks(mono));
    assert.equal((await read(metadata)).pid,257);
}
for (const descriptor of [[0x59,8,101,110,103,16,0,1,0,1],[0x56,5,101,110,103,17,0]]) {
    const text=file(pmt(eng,descriptor,6));
    assert.deepEqual(await tracks(text),await tracks(mono));
    assert.equal((await read(text)).pid,257);
}
console.log('PASS single eng AAC, surround refusal, registered Opus, private PES, DVB subtitles and teletext.');

const duplicate=file(pmt(eng,eng));
await refuse(duplicate,{language:'eng'});
assert.equal((await read(duplicate,{pid:258,language:'eng'})).pid,258);
for (const unknown of [[],[10,3,101,110,103],tag('und'),tag('123'),tag('eng','spa'),[...eng,...spa]]) {
    const f=file(pmt(unknown,spa));
    assert.equal((await tracks(f))[0].language,null);
    await refuse(f,{language:'spa'});
    await refuse(f,{pid:257,language:'eng'});
    assert.equal((await read(f,{pid:257})).pid,257);
}
const mixed=file(pmt(eng,eng,0x81));
assert.deepEqual((await tracks(mixed))[1],{pid:258,codec:'AC-3',language:'eng'});
await refuse(mixed,{language:'eng'});
await refuse(mixed,{pid:258});
assert.equal((await read(mixed,{pid:257})).pid,257);
await refuse(file(pmt(eng,spa),11,22,pmt(spa,eng,15,1)),{pid:257});
await refuse(new File([pat,pmt(eng,spa),video,audio(257,11)],'absent.ts'),{language:'spa'});
console.log('PASS TS AAC language and PID choices, reversed tracks, absent, ambiguous and changed maps.');
