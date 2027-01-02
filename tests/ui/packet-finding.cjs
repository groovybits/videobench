// SPDX-License-Identifier: LGPL-2.1-or-later
// Run with node tests/ui/packet-finding.cjs. No external inputs or codecs.
const assert=require('node:assert/strict');
const {createPacketMeter}=require('../../lab/videobench/transport-picture.js');
const {transportClock}=require('../../lab/videobench/transport.js');
const {packetFinding,setPacketPictureContext}=require('../../lab/videobench/packet-finding.js');

function packet(pid,cc,tei=false) {
    const p=Buffer.alloc(188,255);
    p.set([0x47,(pid>>8)|(tei?128:0),pid,16|(cc&15)]);
    return p;
}
function scan(rows,size=213) {
    const raw=Buffer.concat(rows), meter=createPacketMeter(raw.length);
    for(let i=0;i<raw.length;i+=size) meter.push(raw.subarray(i,i+size));
    return meter.finish();
}
const clean=[packet(256,15),packet(256,0),packet(256,0)];
assert.equal(packetFinding('a',{data:scan(clean)}),null);
assert.equal(packetFinding('a',{data:scan(clean)},null,'tail'),null);
assert.equal(packetFinding('a',null),null);
for(const n of [1,2,3,187]) {
    const data=scan([...clean,packet(512,5).subarray(0,n)],2);
    const partial=packetFinding('b',{data,head:17},null,'tail');
    assert.equal(partial.pid,n<3?null:512);
    assert.equal(partial.packet,3);
    assert.equal(partial.byte,3*188+17);
    assert.equal(partial.pair,null);
    assert.equal(partial.bin,null);
}

// The 96 graph bins each contain ten packets. The first weak spot is
// isolated, the next has two different detections. Use the first in the peak.
const rows=Array.from({length:960},(_,i)=>packet(256,i+(i>=45?2:0)));
rows[7][1]|=128;
rows[48][1]|=128;
const data=scan(rows);
const plain=packetFinding('a',{data});
assert.equal(data.cc,1);
assert.equal(data.tei,2);
assert.equal(plain.kind,'cc');
assert.deepEqual([plain.side,plain.packet,plain.byte,plain.pid,plain.bin,plain.pair],
    ['a',45,45*188,256,4,null]);
assert.match(plain.text,/expected 13, saw 15/);
assert.match(plain.text,/Picture comparison unmeasured/);
assert.deepEqual(packetFinding('a',{data:scan(rows,7)}),plain);
const tei=packetFinding('b',{data:scan([packet(0,0,true),...clean])});
assert.equal(tei.kind,'tei');
assert.equal(tei.pid,0);
assert.equal(tei.packet,0);
const invalid=packet(100,0);
invalid[3]=0;
assert.equal(packetFinding('a',{data:scan([...clean,invalid])}).kind,'invalid');
const badPat=packet(0,0);
badPat[1]|=64;
badPat.set([0,0,0xb0,13,0,1,193,0,0,0,1,0xf0,0,0,0,0,0],4);
assert.equal(packetFinding('a',{data:scan([...clean,badPat])}).kind,'crc');
const storm=scan([packet(256,0),...Array(959).fill(packet(257,0,true))]);
assert.equal(storm.tei,959);
assert.equal(storm.firstFaults.filter(Boolean).length,96);
console.log('PASS clean mux, peak CC, TEI, CRC, malformed packets, partial headers and bounded evidence.');

// Native original packet offsets in decode order, samples in display order.
const head=11;
const map=positions=>transportClock({program:202,pid:256,leadingBytes:head,size:head+rows.length*188,
    picturePackets:positions.map((p,i)=>[i*3600,90000+i*3600,head+p*188])});
const job={data,original:true,service:202,videoPID:256,head,clock:map([48,42,44])};
const samples=[{timeUs:0},{timeUs:40000},{timeUs:80000}];
const result={sequences:[[samples[2],samples[0]],samples],metadata:[{decoded:2},{decoded:3}],
    pairs:[{reference:0,candidate:0},{reference:1,candidate:2}]};
const b=packetFinding('b',job,result);
assert.equal(b.pair,1);
const sound={...result,audioTracks:[null,{start:0,duration:.1,sampleRate:1000,binFrames:50,
    channels:[{rms:[0,.5]},{rms:[.5,0]}]}]};
assert.match(packetFinding('b',{...job,audioPID:257},sound).text,/Audio PID 257 · rendered RMS at 0.080 s · -6.0 dBFS \/ silent/);
assert.doesNotMatch(packetFinding('b',job,sound).text,/rendered RMS/);
assert.doesNotMatch(packetFinding('b',{...job,audioPID:257},result).text,/rendered RMS/);
assert.equal(b.byte,head+45*188);
assert.match(b.text,/Program 202 .*sample 3 .*packet 44 .*PTS 97200/);
// A monitor program change after the observation must not redirect the
// original's verified picture map. A trimmed copy has its own byte origin.
assert.equal(packetFinding('b',{...job,program:101,pid:512},result).pair,1);
const copy=packetFinding('b',{data,selectedCopy:true},result);
assert.equal(copy.byte,45*188);
assert.equal(copy.pair,null);
assert.match(copy.text,/Byte offset is relative to the selected video copy/);
assert.doesNotMatch(b.text,/relative to the selected video copy/);
const copyTail=packetFinding('b',{data:scan([...clean,packet(512,5).subarray(0,3)]),selectedCopy:true},result,'tail');
assert.match(copyTail.text,/Byte offset is relative to the selected video copy/);
assert.equal(packetFinding('a',job,result).pair,0);
assert.equal(packetFinding('b',{...job,clock:map([44,46,48])},result).pair,null);
assert.equal(packetFinding('b',{...job,clock:map([39,50,51])},result).pair,null);
// The same selected PID and graph bin can contain packets beyond the
// mapped PES starts. Only a bracketed event or an exact endpoint can link.
const boundaryCases=[
    [[46,42,43],0,46],
    [[48,42,44],1,44],
    [[48,47,46],null],
    [[43,42,44],null],
    [[48,47,45],1,45],
    [[45,42,44],0,45],
];
const boundaryFindings=boundaryCases.map(([positions,,picture])=>{
    const finding=packetFinding('b',{...job,clock:map(positions)},result);
    assert.equal(finding.packet,45);
    if(picture!=null) assert.match(finding.text,new RegExp(`at packet ${picture} · PTS`));
    else assert.match(finding.text,/Outside the verified picture range/);
    return finding.pair;
});
assert.deepEqual(boundaryFindings,boundaryCases.map(([,pair])=>pair),'Pairs within the verified PES range');
for(const changes of [{original:false},{videoPID:512},{service:101},{head:0},{clock:null}])
    assert.equal(packetFinding('b',{...job,...changes},result).pair,null);
assert.equal(packetFinding('b',job,{...result,metadata:[{}, {decoded:3,seek:true}]}).pair,null);
const unpaired=packetFinding('b',{...job,clock:map([48,44,42])},result);
assert.equal(unpaired.pair,null);
assert.match(unpaired.text,/Unpaired/);
const fields={...result,sequences:[[],['top','bottom'].map(field=>({origin:{field,sourcePts:7200}}))],
    metadata:[{}, {decoded:2,scan:{timeBase:'1/90000'}}]};
assert.equal(packetFinding('b',job,fields).pair,null);
const audio=rows.slice();
audio[45]=packet(257,0,true);
const other=packetFinding('b',{...job,data:scan(audio)},result);
assert.equal(other.pid,257);
assert.equal(other.pair,null);
assert.match(other.text,/Outside the selected video PID/);
const videoTEI=packetFinding('b',{...job,clock:map([8,5,9])},result,'mux',0);
assert.deepEqual([videoTEI.kind,videoTEI.pid,videoTEI.packet,videoTEI.byte,videoTEI.pair,videoTEI.picture],
    ['tei',256,7,head+7*188,null,undefined]);
assert.match(videoTEI.text,/transport error flag set\. Reliable picture PTS unavailable/);
console.log('PASS original packet offsets and PTS, both decks, B order, ties, unpaired samples and PID boundaries.');

// Browser maps are tied to the scanned File and its verified program.
const file={}, browserData={...data,programs:[{program:202,streams:[{kind:'video',pid:256}]}]};
const browserJob={file,data:browserData,head};
setPacketPictureContext(result,{file,clock:job.clock});
assert.equal(packetFinding('b',browserJob,result).pair,1);
assert.equal(packetFinding('a',browserJob,result).pair,null);
assert.equal(packetFinding('b',{...browserJob,program:101},result).pair,null);
assert.equal(packetFinding('b',{...browserJob,videoPID:512},result).pair,null);
assert.equal(packetFinding('b',{...browserJob,file:{}},result).pair,null);
assert.equal(packetFinding('b',{...browserJob,selectedCopy:true},result).pair,null);
assert.equal(packetFinding('b',{...browserJob,data:{...browserData,programs:[]}},result).pair,null);
setPacketPictureContext(result,null);
assert.equal(packetFinding('b',browserJob,result).pair,null);
console.log('PASS browser packet map identity, program and invalidation.');
