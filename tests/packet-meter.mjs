// SPDX-License-Identifier: LGPL-2.1-or-later
// Run with node tests/packet-meter.mjs. No media or external dependencies.
import assert from 'node:assert/strict';
import {saveProgram,verifyPrograms,tapeProgram} from '../lab/videobench/result-store.js';
import {createPacketMeter} from '../lab/videobench/transport-picture.js';

function section(table,program,body,version=0xc1,n=0,last=0) {
    const length=9+body.length;
    const a=Buffer.from([table,0xb0|(length>>8),length,program>>8,program,version,n,last,...body]);
    let crc=-1;
    for (const b of a) {
        crc^=b<<24;
        for (let i=0;i<8;i++) crc=crc<0 ? (crc<<1)^0x04c11db7 : crc<<1;
    }
    return Buffer.concat([a,Buffer.from([crc>>>24,crc>>>16,crc>>>8,crc])]);
}
function pkt(pid,cc,data=[],start=false) {
    const a=Buffer.alloc(188,255);
    a.set([0x47,(pid>>8)|(start?64:0),pid,16|cc,...data]);
    return a;
}
function psi(pid,cc,body) {return pkt(pid,cc,[0,...body],true);}
function meter(array,stride=4096) {
    const bytes=Buffer.concat(array), m=createPacketMeter(bytes.length);
    for (let i=0;i<bytes.length;i+=stride) m.push(bytes.subarray(i,i+stride));
    return m.finish();
}
const pat=section(0,1,[0,101,0xf0,0,0,202,0xf0,1]);
const pmtA=section(2,101,[0xe1,0,0xf0,0,
    0x1b,0xe1,0,0xf0,0, 0x0f,0xe1,1,0xf0,0, 0x86,0xe1,2,0xf0,6,5,4,67,85,69,73]);
const pmtB=section(2,202,[0xe2,0,0xf0,0,
    0x24,0xe2,0,0xf0,0, 6,0xe2,1,0xf0,2,0x6a,0, 0x86,0xe2,2,0xf0,0]);
const p=psi(0,0,pat), a=psi(4096,0,pmtA), b=psi(4097,0,pmtB);
const mux=[p,a,b,pkt(256,0),pkt(512,0),pkt(8191,13),pkt(8191,2)];
const result=meter(mux);
assert.deepEqual(result.programs,[
    {program:101,pmt:4096,pcr:256,streams:[{pid:256,kind:'video',codec:'H.264'},
        {pid:257,kind:'audio',codec:'AAC'},{pid:258,kind:'cue',codec:'SCTE-35'}]},
    {program:202,pmt:4097,pcr:512,streams:[{pid:512,kind:'video',codec:'HEVC'},
        {pid:513,kind:'audio',codec:'AC-3'},{pid:514,kind:'data',codec:'Type 0x86'}]}
]);
// Use the existing PAT/PMT fixture. No video encoder, storage or network.
{
    const source=new File(mux,'mux.ts');
    const stream=new File([psi(0,0,section(0,1,[0,202,0xf0,1])),b,pkt(512,0)],'clip.ts');
    const entry=(file,video)=>({file,video,selection:{file,program:202,pid:512},
        options:[{program:101,pid:256},{program:202,pid:512}]});
    const derived=await saveProgram(entry(source,stream),stream);
    const direct=await saveProgram(entry(stream,stream),stream);
    const verify=(p,other={})=>verifyPrograms({originalFiles:true,transport:{b:p},...other},
        {b:stream},createPacketMeter);
    assert.equal(derived.kind,'selected-video');
    assert.equal(direct.kind,'recording');
    assert.notEqual(derived.sourceHash,derived.playedHash);
    assert.equal(derived.playedHash,direct.sourceHash);
    assert.equal(await verify(derived),true);
    assert.equal(await verify(direct),true);
    assert.deepEqual(await saveProgram({...entry(stream,stream),archived:derived},stream),derived);
    await assert.rejects(saveProgram(entry(source,stream),source));
    await assert.rejects(saveProgram({...entry(stream,stream),archived:{...derived,pid:513}},stream));
    for (const change of [{program:101},{pid:513},{pid:8191},{pid:0},{program:0},
        {program:65536},{pts:0},{sourceHash:''},{playedHash:'f'.repeat(64)},
        {playedBytes:stream.size+1},{kind:'recording'},{kind:'live'}])
        assert.equal(await verify({...derived,...change}),false);
    assert.equal(await verify(derived,{vmaf:{}}),false);
    assert.equal(await verify(derived,{run:{}}),false);
    assert.equal(tapeProgram(null),false);
    const swapped=new File([psi(0,0,section(0,1,[0,101,0xf0,0])),a,pkt(256,0)],'clip.ts');
    assert.equal(await verifyPrograms({originalFiles:true,transport:{a:derived}},
        {a:swapped},createPacketMeter),false);
    assert.equal(await verifyPrograms({originalFiles:true,transport:{a:direct,b:derived}},
        {a:stream,b:stream},createPacketMeter),true);
    console.log('PASS selected and direct TS shelf identity, re-save, changed files, PAT/PMT, VMAF and live exclusions.');
}
for (const n of [1,3,37,187,188,189,1024]) assert.deepEqual(meter(mux,n),result);
assert.deepEqual(result.pids.map(x=>x.pid),[0,256,512,4096,4097,8191]);
assert.equal(result.cc,0);
const broken=Buffer.from(b);
broken[16]^=1;
const damaged=meter([p,a,broken]);
assert.equal(damaged.crc,1);
assert.deepEqual(damaged.programs[1].streams,[]);
assert.equal(damaged.errors[64],1);
const shortLoop=section(2,101,[0xe1,0,0xf0,0,0x1b,0xe1,0,0xf0,1,0x05]);
assert.equal(meter([p,psi(4096,0,shortLoop)]).invalid,1);
const part=section(0,1,[0,101,0xf0,0],0xc3,0,1);
const last=section(0,1,[0,202,0xf0,1],0xc3,1,1);
assert.deepEqual(meter([psi(0,0,part)]).programs,[]);
assert.deepEqual(meter([psi(0,0,Buffer.concat([part,last])),a,b]).programs,result.programs);
assert.equal(meter([p,a,b,psi(0,1,section(0,1,[0,101,0xf0,0],0xc3))]).programs.length,1);
assert.deepEqual(meter([p,a,b,psi(0,1,section(0,1,[],0xc2))]).programs,result.programs);
const head=pkt(0,4,[181,...Buffer.alloc(181,255),...part.subarray(0,2)],true);
const rest=pkt(0,5,[part.length-2,...part.subarray(2),...last],true);
assert.deepEqual(meter([head,rest,a,b]).programs,result.programs);
rest[3]++;
assert.deepEqual(meter([head,rest,a,b]).programs,[]);
console.log('PASS multi-program tables, split sections, pointer fields, CRC, descriptors and service updates.');

function clock(cc,base,flags=0,adaptOnly=false) {
    const a=pkt(256,cc);
    a[3]=(adaptOnly?32:48)+cc;
    a.set([adaptOnly?183:7,16|flags,base/2**25,base/2**17,base/2**9,base/2,(base&1)*128+126,0],4);
    return a;
}
const bad=pkt(256,3);
bad[1]|=128;
const short=clock(3,12000);
short[4]=1;
const input=[clock(15,2**33-1800),clock(0,1800),clock(0,1800),clock(0,3600,0,true),
    clock(2,5400),bad,clock(11,7200),clock(1,9000,128),clock(2,10800),short,
    clock(4,12600),clock(5,1000)];
const stats=meter(input,5), pid=stats.pids[0];
assert.deepEqual([stats.cc,stats.duplicates,stats.tei,stats.discontinuities,stats.invalid],[1,1,1,1,1]);
assert.deepEqual(pid.pcr.filter(x=>x!==null),[40,20,20]);
assert.equal(stats.errors.reduce((a,b)=>a+b),3);
assert.equal(meter([pkt(42,4),pkt(42,4,[3])]).cc,1);
assert.equal(meter([pkt(42,4),pkt(42,4),pkt(42,4)]).cc,1);
const refreshed=meter([clock(5,900),clock(5,2700),clock(6,6300)]);
assert.equal(refreshed.duplicates,1);
assert.equal(refreshed.cc,0);
assert.deepEqual(refreshed.pids[0].pcr.filter(v=>v!==null),[20,40]);
const many=meter(Array.from({length:192},(_,i)=>pkt(i%2+33,(i>>1)%16)));
assert.deepEqual(many.bins,Array(96).fill(2));
for (const row of many.pids) assert.deepEqual(row.bins,Array(96).fill(1));
console.log('PASS PCR wrap and reset, continuity gaps, duplicate, TEI, discontinuity and per-PID bins.');

// Two clocks with different sampling periods must use their own packet spans.
// Count the packets after the first PCR through and including the last one.
function rateMeter(array) {
    const bytes=Buffer.concat([p,a,b,...array]), m=createPacketMeter(bytes.length);
    m.push(bytes.subarray(0,101));
    m.push(bytes.subarray(101));
    m.finish();
    return m;
}
function other(cc,time) {
    const r=clock(cc,time);
    r[1]=2;
    return r;
}
const periods=rateMeter([clock(1,2**33-1800),other(2,0),pkt(257,0),clock(2,0),
    other(3,3600),pkt(257,1),clock(3,1800),other(4,7200),pkt(257,2)]);
const alpha=periods.rates(101), beta=periods.rates(202);
assert.deepEqual([alpha.first,alpha.last,alpha.ticks,alpha.samples],[3,9,1080000,3]);
assert.deepEqual([beta.first,beta.last,beta.ticks,beta.samples],[4,10,2160000,3]);
assert.equal(alpha.counts[256],2);
assert.equal(alpha.counts[257],2);
assert.equal(alpha.counts.reduce((a,b)=>a+b),6);
assert.equal(alpha.bps(257),75200);
assert.equal(beta.bps(257),37600);
assert.equal(periods.rates(303),null);
const span=[clock(0,0),clock(1,1800),clock(2,3600)];
for (const tail of [[clock(3,3600)], [clock(3,100)], [clock(3,18000)], [clock(3,7000,128)],
    [bad], [short], [pkt(257,0),pkt(257,2)], [clock(4,5400)], [psi(4096,1,section(2,101,
        [0xe1,0,0xf0,0,0x1b,0xe1,0,0xf0,0],0xc3))]]) {
    assert.equal(rateMeter([...span,...tail]).rates(101),null);
}
assert.equal(rateMeter(span.slice(1)).rates(101),null);
assert.equal(rateMeter([...span,bad,...span]).rates(101).first,7);
assert.equal(rateMeter([span[0],psi(4096,1,pmtA),...span.slice(1)]).rates(101).first,3);
console.log('PASS independent MPTS PCR rate windows, short wrap, discontinuities, table changes and recovery.');

for (const n of [1,2,3,36,187]) {
    const cut=meter([...mux,a.subarray(0,n)],2);
    assert.deepEqual(cut,{...result,tail_bytes:n,tailPID:n>=3?4096:null});
}
assert.throws(()=>meter([a,Buffer.from([0x01])]),/sync/);
assert.throws(()=>meter([a,Buffer.alloc(188)]),/aligned/);
assert.throws(()=>meter([Buffer.from([0x47,...Buffer.alloc(187)])]),/readable/);
for (const n of [0,187,256*1024*1024+1,999.5]) assert.throws(()=>createPacketMeter(n));
const shortInput=createPacketMeter(189);
shortInput.push(p);
assert.throws(()=>shortInput.finish(),/incomplete/);
assert.throws(()=>shortInput.push(p),/size/);
assert.throws(()=>shortInput.push('abc'),/Unexpected/);
console.log('PASS incomplete final packets, alignment checks and length bounds.');
