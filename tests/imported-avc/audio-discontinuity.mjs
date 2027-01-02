// SPDX-License-Identifier: LGPL-2.1-or-later
import assert from 'node:assert/strict';
import {execFileSync} from 'node:child_process';
import {readFileSync} from 'node:fs';
import {createPacketMeter, selectTransportVideo, verifiedImportedAVCMap} from '../../lab/videobench/transport-picture.js';
import {transportClock} from '../../lab/videobench/transport.js';
import {audioDiscontinuityFinding, audioDiscontinuityPicture, setPacketPictureContext} from '../../lab/videobench/packet-finding.js';

const origin=270000;
const points=Array.from({length:4},(_,i)=>({pts:origin+i*3750,packet:[4,12,8,16][i]}));
assert.equal(audioDiscontinuityPicture(origin+7499,points),1);
assert.equal(audioDiscontinuityPicture(origin+7500,points),2);
assert.equal(audioDiscontinuityPicture(points.at(-1).pts,points),3);
for (const pts of [undefined,origin-1,points.at(-1).pts+1])
    assert.equal(audioDiscontinuityPicture(pts,points),null);
for (const map of [[],[points[0],null,points[2]],[points[0],points[0]],[points[1],points[0]]])
    assert.equal(audioDiscontinuityPicture(origin,map),null);

const bytes=execFileSync('ffmpeg',['-nostdin','-v','error','-f','lavfi','-i',
    'testsrc2=size=320x180:rate=24:duration=1,setpts=PTS+3,setparams=range=tv:color_primaries=bt709:color_trc=bt709:colorspace=bt709',
    '-f','lavfi','-i','anullsrc=r=48000:cl=mono:d=1.25',
    '-c:v','libx264','-threads:v','1','-x264-params','slices=1','-c:a','aac',
    '-pes_payload_size','0','-f','mpegts','pipe:1']);
const probe=type=>JSON.parse(execFileSync('ffprobe',['-v','error','-select_streams',type,
    '-show_packets','-show_entries','packet=pts,pos','-of','json','pipe:0'],{input:bytes})).packets;
const ticks=probe('v').map(row=>Number(row.pts)).sort((a,b)=>a-b);
const audioPackets=probe('a').map(({pts,pos})=>({pts:Number(pts),at:Number(pos)}))
    .filter(({at})=>(bytes[at+3]&32) && bytes[at+4]>0);
const audio=audioPackets.find(({pts})=>pts>ticks[6] && pts<ticks[10]);
assert(audio,'Expected an interior audio PES with an adaptation field');

const program=1,pid=256,audioPID=257;
function flaggedSource({at,pts}) {
    const flagged=Buffer.from(bytes);
    flagged[at+5]|=128;
    const file=new File([flagged],'generated.ts');
    const meter=createPacketMeter(file.size);
    meter.push(flagged);
    const data=meter.finish(), byPID=new Map(data.pids.map(row=>[row.pid,row]));
    assert.equal(byPID.get(audioPID).discontinuities,1);
    return {job:{file,data,byPID,program,videoPID:pid},event:{pid:audioPID,packet:at/188,pts}};
}
const {job,event}=flaggedSource(audio);
const {file}=job;
const selected=await selectTransportVideo(file,program,pid);
const video=new Uint8Array(await selected.arrayBuffer());
const decoder=new WebAssembly.Module(readFileSync(new URL('../../lab/videobench/engine/decoder.wasm',import.meta.url)));
const e=new WebAssembly.Instance(decoder,{env:{read_at(offset,dest,size) {
    new Uint8Array(e.memory.buffer,dest,size).set(video.subarray(offset,offset+size));
    return size;
}}}).exports;
e._initialize();
const decodedTimes=[];
try {
    assert.equal(e.video_open_ts_preview(video.length),0);
    let next;
    while ((next=e.video_next())>0) decodedTimes.push(e.video_time_us());
    assert.equal(next,0);
} finally { e.video_close(); }
assert.deepEqual(decodedTimes,ticks.map(pts=>Math.round(pts*100/9)));
const evidence=await verifiedImportedAVCMap(file,{program,pid,decodedTimes});
assert(evidence,'Expected a verified original video PTS map');
assert.deepEqual(evidence.audioDiscontinuity,event);
const clock=transportClock(evidence,{rebaseAbsolutePTS:true});
const samples=evidence.times.map(timeUs=>({timeUs}));
const picture=ticks.findLastIndex(tick=>tick<=event.pts);
for (const side of ['a','b']) {
    const result={sequences:[samples,samples],metadata:[{decoded:samples.length},{decoded:samples.length}],
        pairs:samples.map((_,i)=>({reference:i,candidate:i}))};
    const context={file,clock,audioDiscontinuity:evidence.audioDiscontinuity};
    const finding=(override={})=>audioDiscontinuityFinding(side,{...job,...override},result);
    assert.match(finding().text,/unavailable/i);
    setPacketPictureContext(result,context,side);
    assert.equal(finding().pair,picture);
    assert.equal(finding({program:2}),null);
    assert.equal(finding({videoPID:514}).pair,undefined);
    assert.equal(finding({selectedCopy:true}).pair,undefined);
    assert.equal(finding({file:new File([bytes],file.name)}).pair,undefined);
    result.pairs.push(result.pairs[picture]);
    assert.equal(finding().pair,null);
    result.pairs.pop();
    result.pairs.splice(picture,1);
    assert.equal(finding().pair,null);
    setPacketPictureContext(result,{...context,audioDiscontinuity:{...context.audioDiscontinuity,pts:null}},side);
    assert.match(finding().text,/Audio PTS unavailable/);
}

for (const [boundary,packet] of [
    ['before first picture',audioPackets.findLast(({pts})=>pts<ticks[0])],
    ['after final picture',audioPackets.find(({pts})=>pts>ticks.at(-1))]
]) {
    assert(packet,`Expected an audio PES ${boundary}`);
    const {job,event}=flaggedSource(packet);
    const {file}=job;
    const evidence=await verifiedImportedAVCMap(file,{program,pid,decodedTimes});
    assert(evidence,`Expected a verified video map for audio ${boundary}`);
    assert.deepEqual(evidence.audioDiscontinuity,event);
    const clock=transportClock(evidence,{rebaseAbsolutePTS:true});
    const samples=evidence.times.map(timeUs=>({timeUs}));
    for (const side of ['a','b']) {
        const result={sequences:[samples,samples],metadata:[{decoded:samples.length},{decoded:samples.length}],
            pairs:samples.map((_,i)=>({reference:i,candidate:i}))};
        setPacketPictureContext(result,{file,clock,audioDiscontinuity:evidence.audioDiscontinuity},side);
        const finding=audioDiscontinuityFinding(side,job,result);
        assert.equal(finding.pid,event.pid);
        assert.equal(finding.packet,event.packet);
        assert.ok(finding.text.includes(`PTS ${event.pts} (90 kHz)`));
        assert.match(finding.text,/No verified picture at this audio timestamp/);
        assert.equal(finding.pair,null,`${side}: audio ${boundary} must have no jump`);
    }
}
console.log('PASS generated TS audio discontinuity evidence and navigation bounds on both decks');
