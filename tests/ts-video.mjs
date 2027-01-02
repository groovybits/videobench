// SPDX-License-Identifier: LGPL-2.1-or-later
// Run with node tests/ts-video.mjs. All input bytes are generated locally.
import assert from 'node:assert/strict';
import {execFileSync} from 'node:child_process';
import {readFileSync} from 'node:fs';
import {createPacketMeter, matchesPicturePTS, selectTransportVideo, verifiedImportedAVCMap} from '../lab/videobench/transport-picture.js';
import {transportClock} from '../lab/videobench/transport.js';

const decoder=new WebAssembly.Module(readFileSync(new URL('../lab/videobench/engine/decoder.wasm',import.meta.url)));
function decode(bytes) {
    const e=new WebAssembly.Instance(decoder,{env:{read_at(offset,dest,n) {
        assert(offset>=0 && n>0 && n<=131072 && offset+n<=bytes.length);
        new Uint8Array(e.memory.buffer,dest,n).set(bytes.subarray(offset,offset+n));
        return n;
    }}}).exports;
    e._initialize();
    try {
        const opened=e.video_open(bytes.length,0);
        if (opened<0) return opened;
        const times=[];
        let image;
        while ((image=e.video_next())>0) times.push(e.video_time_us());
        assert.equal(image,0);
        return times;
    } finally { e.video_close(); }
}
function probe(input,options=[]) {
    return JSON.parse(execFileSync('ffprobe',['-v','error','-f','mpegts',...options,'-of','json','pipe:0'],{input}));
}
function frames(bytes, pid) {
    const {frames}=probe(bytes,['-select_streams','i:'+pid,'-show_entries','frame=best_effort_timestamp_time']);
    return frames.map(f=>Math.round(Number(f.best_effort_timestamp_time)*1e6));
}
function packets(bytes,pid) {
    const list=[];
    for (let i=0;i<bytes.length;i+=188) {
        assert.equal(bytes[i],0x47);
        if ((bytes.readUInt16BE(i+1)&8191)===pid) list.push(bytes.subarray(i,i+188));
    }
    return list;
}
const source=execFileSync('ffmpeg',['-nostdin','-v','error','-f','lavfi','-i',
    'testsrc2=size=320x180:rate=25:duration=0.6,setparams=range=tv:color_primaries=bt709:color_trc=bt709:colorspace=bt709',
    '-f','lavfi','-i','sine=frequency=440:duration=0.6','-map','0:v','-map','0:v','-map','0:v','-map','1:a',
    '-c:v','libx264','-preset','ultrafast','-s:v:1','352x192','-aspect:v:1','11:6','-c:v:2','mpeg2video','-c:a','aac',
    '-program','program_num=101:st=0:st=1:st=3','-program','program_num=202:st=2','-f','mpegts','pipe:1']);
const file=bytes=>new File([bytes],'fixture.ts');
const input=file(source);
assert.equal(decode(source),-3,'Unfiltered mux must not score as one video');
for (const [program,pid,pcr] of [[101,256,256],[101,257,256],[202,258,258]]) {
    const selected=await selectTransportVideo(input,program,pid);
    assert(selected instanceof File);
    const output=Buffer.from(await selected.arrayBuffer());
    assert(output.equals(Buffer.from(await (await selectTransportVideo(input,program,pid)).arrayBuffer())));
    assert.deepEqual(packets(output,pid),packets(source,pid),'Every selected video packet is unchanged');
    const meter=createPacketMeter(output.length);
    meter.push(output);
    const data=meter.finish();
    assert.equal(data.errors.reduce((a,b)=>a+b),0);
    assert.equal(data.programs.length,1);
    assert.deepEqual(data.programs[0].streams.map(s=>s.pid),[pid]);
    const {programs,streams}=probe(output,['-show_entries','program=program_id,pcr_pid:stream=id,codec_type']);
    assert.deepEqual(programs.map(p=>[p.program_id,p.pcr_pid]),[[program,pcr]]);
    assert.deepEqual(streams.map(s=>[Number(s.id),s.codec_type]),[[pid,'video']]);
    const expected=frames(source,pid);
    assert.equal(expected.length,15);
    assert.deepEqual(frames(output,pid),expected);
    assert.deepEqual(decode(output),expected);
}
for (const [program,pid] of [[202,256],[101,259],[0,256],[101,8191],[999,257],[101,256.5]])
    await assert.rejects(selectTransportVideo(input,program,pid));
for (const edit of [
    b=>b[0]=0, b=>packets(b,0)[0][14]^=1, b=>packets(b,4096)[0][16]^=1,
    b=>packets(b,256)[0][1]|=128, b=>packets(b,256)[0][3]|=128,
    b=>packets(b,256)[1][3]^=1, b=>packets(b,256)[0][4]=255
]) {
    const damaged=Buffer.from(source);
    edit(damaged);
    await assert.rejects(selectTransportVideo(file(damaged),101,256));
}
// Start in the middle of a packet and a previous, incomplete video PES.
// The final partial null packet can be dropped. A cut video packet cannot.
const fragment=Buffer.from(packets(source,256)[1]);
fragment[3]=(fragment[3]&240)|((packets(source,256)[0][3]-1)&15);
const tail=Buffer.from([71,31,255,16,255,255]);
const partial=Buffer.concat([source.subarray(1,188),fragment,source,tail]);
const recovered=await selectTransportVideo(file(partial),101,256);
assert.deepEqual(recovered.transportTrim,{head:187,tail:6,skippedPackets:1,omittedSEI:0});
assert.deepEqual(decode(Buffer.from(await recovered.arrayBuffer())),frames(source,256));
const torn=Buffer.concat([source,packets(source,256)[0].subarray(0,18)]);
await assert.rejects(selectTransportVideo(file(torn),101,256),/cuts off/);

// Split the first PES over two TS packets, inserting a standalone ancillary
// SEI before the original access unit. All encoded pictures remain identical.
function prependSEI(nal) {
    const first=packets(source,256)[0], at=first.byteOffset-source.byteOffset;
    assert(first[3]&32);
    const offset=5+first[4], header=9+first[offset+8], split=offset+header+6;
    assert.equal(first.readUInt16BE(offset+4),0);
    const prefix=Buffer.concat([first.subarray(offset,offset+header),nal,first.subarray(offset+header,split)]);
    const start=Buffer.alloc(188,255), continuation=Buffer.alloc(188,255);
    first.copy(start,0,0,offset);
    start[3]=(start[3]&240)|((first[3]-1)&15);
    start[4]=183-prefix.length;
    prefix.copy(start,188-prefix.length);
    first.copy(continuation,0,0,4);
    continuation[1]&=~64;
    continuation[4]=split-5;
    continuation[5]=0;
    first.copy(continuation,split,split);
    return Buffer.concat([source.subarray(0,at),start,continuation,source.subarray(at+188)]);
}
const bars=[0,0,1,6,4,9,181,0,49,71,65,57,52,6,15];
const isolated=prependSEI(Buffer.from([...bars,128]));
const video=await selectTransportVideo(file(isolated),101,256);
assert.equal(video.transportTrim.omittedSEI,1);
const filtered=Buffer.from(await video.arrayBuffer());
assert.deepEqual(decode(filtered),frames(source,256));
assert.deepEqual(packets(filtered,256).slice(1),packets(isolated,256).slice(1));
for (const payload of [[...bars,3,1,255,128],[...bars.slice(0,-1),31,128],[...bars.slice(0,-2),3,15,128]]) {
    const original=prependSEI(Buffer.from(payload));
    const kept=await selectTransportVideo(file(original),101,256);
    assert.equal(kept.transportTrim.omittedSEI,0);
    assert.deepEqual(packets(Buffer.from(await kept.arrayBuffer()),256),packets(original,256));
}
// Ask only for selected-stream PES starts, then compare against the original
// interleaved mux. No claim is made about decoded frame numbers or timing.
function starts(bytes,pid,head=0) {
    const result=[];
    for (let i=head;i+188<=bytes.length;i+=188)
        if ((bytes.readUInt16BE(i+1)&8191)===pid && (bytes[i+1]&64)) result.push(i);
    return result;
}
for (const [program,pid] of [[101,256],[101,257],[202,258]]) {
    const selected=await selectTransportVideo(input,program,pid);
    const offsets=starts(Buffer.from(await selected.arrayBuffer()),pid);
    const originals=starts(source,pid);
    assert(offsets.length>2);
    const requested=[offsets[2],offsets[0]];
    const pending=selectTransportVideo(input,program,pid,undefined,requested);
    requested.splice(0,2,0); // Mutating the request during the read cannot replace verified offsets.
    const mapped=await pending;
    assert(Object.isFrozen(mapped.transportPESOffsets));
    assert.deepEqual(mapped.transportPESOffsets,[
        {selected:offsets[2],original:originals[2]},
        {selected:offsets[0],original:originals[0]}]);
    await assert.rejects(selectTransportVideo(input,program,pid,undefined,[0]),/not a retained video PES/);
}
const recoveredOffsets=starts(Buffer.from(await recovered.arrayBuffer()),256);
const mappedPartial=await selectTransportVideo(file(partial),101,256,undefined,[recoveredOffsets[0]]);
assert.equal(mappedPartial.transportPESOffsets[0].original,187+188+starts(source,256)[0]);
for (const offsets of [[-188],[1],[NaN],[188,188],Array(4097).fill(0),[Number.MAX_SAFE_INTEGER]])
    await assert.rejects(selectTransportVideo(input,101,256,undefined,offsets),/Invalid selected PES offsets/);
await assert.rejects(selectTransportVideo(input,202,256,undefined,[0]));
const discontinuous=Buffer.from(source);
const firstVideo=packets(discontinuous,256)[0];
assert(firstVideo[3]&32 && firstVideo[4]);
firstVideo[5]|=128;
await assert.rejects(selectTransportVideo(file(discontinuous),101,256,undefined,[0]),/discontinuous/);
await assert.rejects(selectTransportVideo(input,101,256,AbortSignal.abort()),{name:'AbortError'});
console.log('PASS two programs, three video PIDs, separate PCR, 45 FFprobe and WASM clocks, partial capture, isolated empty bar data, mixed SEI preservation, faults and cancellation');

// Match the decoder's complete clock for the explicitly selected AVC PID,
// including a separate PCR carrier and original interleaved packet offsets.
const isolatedAVC=await selectTransportVideo(input,101,257);
const decodedTimes=decode(Buffer.from(await isolatedAVC.arrayBuffer()));
const evidence={program:101,pid:257,decodedTimes};
const originalBytes=Buffer.concat([Buffer.alloc(19),source]);
const original=file(originalBytes);
const pendingMap=verifiedImportedAVCMap(original,evidence);
const firstTime=decodedTimes[0];
decodedTimes[0]++;
const map=await pendingMap;
decodedTimes[0]=firstTime;
assert.equal(map.leadingBytes,19);
assert.deepEqual(map.picturePackets.map(row=>row[2]),starts(originalBytes,257,19));
const clock=transportClock(map,{rebaseAbsolutePTS:true});
for (const [i,timeUs] of map.times.entries()) {
    const [,pts,byte]=map.picturePackets[i];
    assert.equal(timeUs,decodedTimes[i]-firstTime);
    assert.deepEqual(clock.locate({timeUs},{decoded:decodedTimes.length}),{pts,byte,packet:(byte-19)/188});
}

const reordered=execFileSync('ffmpeg',['-nostdin','-v','error','-f','lavfi','-i',
    'testsrc2=size=320x180:rate=24:duration=0.5,setparams=range=tv:color_primaries=bt709:color_trc=bt709:colorspace=bt709',
    '-c:v','libx264','-bf','2','-x264-params','b-adapt=0',
    '-mpegts_service_id','101','-f','mpegts','pipe:1']);
const reorderedTimes=decode(reordered), reorderedInput=file(reordered);
assert.equal(reorderedTimes.length,12,`Decoded clock: ${reorderedTimes}`);
const reorderedEvidence={program:101,pid:256,decodedTimes:reorderedTimes};
const reorderedMap=await verifiedImportedAVCMap(reorderedInput,reorderedEvidence);
assert.equal(reorderedMap.picturePackets.length,12);
assert(reorderedMap.picturePackets.some((row,i,rows)=>i && row[2]<rows[i-1][2]));
assert.deepEqual(reorderedMap.picturePackets.map(row=>row[2]).sort((a,b)=>a-b),starts(reordered,256));
assert(reorderedMap.times.some((us,i)=>us!==Math.round(reorderedMap.picturePackets[i][0]*100/9)));
const reorderedClock=transportClock(reorderedMap,{rebaseAbsolutePTS:true});
for (const [i,timeUs] of reorderedMap.times.entries())
    assert.equal(reorderedClock.locate({timeUs},{decoded:12}).byte,reorderedMap.picturePackets[i][2]);
const pesByByte=new Map(probe(reordered,['-show_entries','packet=pts,dts,pos']).packets.map(row=>[Number(row.pos),row]));
for (const [,pts,offset] of reorderedMap.picturePackets) {
    const pes=pesByByte.get(offset);
    assert.equal(pes.pts,pts);
    // Equal PTS/DTS may be represented by a PTS-only PES.
    const start=offset+(reordered[offset+3]&32?5+reordered[offset+4]:4);
    const dts=reordered[start+7]&64?pes.dts:null;
    const frame=[pts,offset/188,offset,pts,dts,'Packet'];
    assert.equal(matchesPicturePTS(reordered,256,frame),true);
    frame[3]++;
    assert.equal(matchesPicturePTS(reordered,256,frame),false);
}

for (const [candidate,selection] of [[input,{...evidence,program:202}],
    [input,{...evidence,pid:258}], [input,{...evidence,program:202,pid:258}],
    [file(originalBytes.subarray(0,-1)),evidence], [file(discontinuous),{...evidence,pid:256}],
    [reorderedInput,{...reorderedEvidence,decodedTimes:reorderedTimes.slice(1)}],
    [reorderedInput,{...reorderedEvidence,decodedTimes:reorderedTimes.map((us,i)=>us+Number(i===2))}]])
    assert.equal(await verifiedImportedAVCMap(candidate,selection),null);
for (const damage of [a=>a[3]^=1, a=>a.set([0,0,1,9,0xf0,0,0,1,0x41,0x80],178)]) {
    const changed=Buffer.from(reordered);
    damage(packets(changed,256).at(-1));
    assert.equal(await verifiedImportedAVCMap(file(changed),reorderedEvidence),null);
}
const resetPCR=Buffer.from(reordered);
const clocks=packets(resetPCR,256).filter(a=>(a[3]&32) && a[4]>=7 && (a[5]&16));
assert(clocks.length>1);
clocks.at(-1).set([0,0,0,0,0x7e,0],6);
assert.equal(await verifiedImportedAVCMap(file(resetPCR),reorderedEvidence),null);
await assert.rejects(verifiedImportedAVCMap(original,evidence,AbortSignal.abort()),{name:'AbortError'});
console.log('PASS imported AVC evidence for original multiplex offsets, separate PCR, reordered 24 fps clocks and refusals');
