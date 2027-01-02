// SPDX-License-Identifier: LGPL-2.1-or-later
// node tests/transport-picture.mjs [directory saved by transport/prove_captions.py]
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {join} from 'node:path';
import {readPictureWindow,drawTransportPicture,copiedVideoClock,verifiedCopiedVideoMap} from '../lab/videobench/transport-picture.js';
import {transportClock} from '../lab/videobench/transport.js';

const wrap=2**33;
const hex=s=>Buffer.from(s,'hex');
function clock(pts,prefix) {
    return Buffer.from([prefix*16+Math.floor(pts/2**30)*2+1,Math.floor(pts/2**22),
        Math.floor(pts/2**15)*2+1,Math.floor(pts/128),pts*2+1]);
}
// One PES per packet. Generated SPS/PPS for 192x112 and abbreviated slice
// headers exercise the parser. Real decoding is a separate browser check.
function fixture(count=4) {
    const frames=[], packets=[];
    const order=count===4?[0,3,1,2]:Array.from({length:count},(_,i)=>i);
    for (const [n,id] of order.entries()) {
        const pts=(id-1)*3000, raw=(wrap+pts)%wrap, dts=(wrap+(n-3)*3000)%wrap;
        frames[id]=[pts,n,n*188,raw,dts,'Packet'];
        const pes=Buffer.concat([hex('000001e0000080c00a'),clock(raw,3),clock(dts,1),hex('0000000109f0'),
            !n ? hex('000000016764000bacd9430fb0110000030001000003003c0f14299600000168ebe3cb22c0000001658884') :
                hex('000001419aa9')]);
        const ts=Buffer.alloc(188,255);
        ts.set([0x47,0x41,0,0x30|(n&15),183-pes.length,0]);
        ts.set(pes,188-pes.length);
        packets.push(ts);
    }
    const bytes=Buffer.concat(packets);
    return {bytes,file:new Blob([bytes]),deck:{frames,pid:256,bytes:bytes.length}};
}
const {bytes,file,deck}=fixture();
// Synthetic byte-identical AVC samples, including the muxer's inserted SPS/PPS.
{
    const sps=hex('6764000bacd9430f'), pps=hex('68ebe3'), nals=[hex('658884'),hex('419aa9')];
    const config={description:Buffer.concat([hex('0164000bffe1'),Buffer.from([0,sps.length]),sps,
        Buffer.from([1,0,pps.length]),pps])};
    const samples=nals.map(nal=>Buffer.concat([Buffer.from([0,0,0,nal.length]),nal]));
    const movie=new Blob(samples), rows=[{offset:0,size:samples[0].length,key:true,us:0},
        {offset:samples[0].length,size:samples[1].length,key:false,us:33333}];
    const packets=nals.map((nal,i)=>{
        const es=Buffer.concat([hex('0000000109f0'),...(i?[]:[hex('00000001'),sps,hex('00000001'),pps]),
            hex('00000001'),nal]);
        const pes=Buffer.concat([hex('000001e00000808005'),clock(90000+i*3000,2),es]);
        const ts=Buffer.alloc(188,255);
        ts.set([0x47,0x41,0,0x30|i,183-pes.length,0]);
        ts.set(pes,188-pes.length);
        return ts;
    });
    const ts=new Blob(packets), signal=new AbortController().signal;
    const map=await verifiedCopiedVideoMap(ts,movie,{config,rows},signal);
    assert.deepEqual(map.picturePackets,[[0,90000,0],[3000,93000,188]]);
    const mapped=transportClock({program:101,pid:256,size:ts.size,picturePackets:map.picturePackets});
    assert.deepEqual(mapped.locate({timeUs:33333},{decoded:2}),{pts:93000,byte:188,packet:1});
    assert.equal(mapped.locate({timeUs:33333},{decoded:0}),null);
    assert.equal(mapped.locate({timeUs:33334},{decoded:2}),null);
    const shifted=transportClock({program:101,pid:256,size:ts.size,
        picturePackets:[[0,1920,0],[7500,9420,188]]},{rebaseAbsolutePTS:true});
    assert.deepEqual(shifted.locate({timeUs:83334},{decoded:2}),{pts:9420,byte:188,packet:1});
    assert.equal(shifted.locate({timeUs:83333},{decoded:2}),null);
    assert.deepEqual(await copiedVideoClock(ts,movie,{config,rows},signal),[0,33333]);
    const bad=Buffer.from(packets[1]); bad[187]^=1;
    assert.equal(await verifiedCopiedVideoMap(new Blob([packets[0],bad]),movie,{config,rows},signal),null);
    assert.equal(await verifiedCopiedVideoMap(ts,new Blob([samples[1],samples[0]]),{config,rows},signal),null);
    const wrongPID=Buffer.from(packets[1]); wrongPID[2]=1;
    assert.equal(await verifiedCopiedVideoMap(new Blob([packets[0],wrongPID]),movie,{config,rows},signal),null);
    const selected=packets.map(packet=>{
        const other=Buffer.from(packet);
        other[1]=0x42; // PID 512
        return other;
    });
    const multiplex=new Blob([bad,selected[0],packets[1],selected[1]]);
    const selectedMap=await verifiedCopiedVideoMap(multiplex,movie,{config,rows},signal,512);
    assert.deepEqual(selectedMap.picturePackets,[[0,90000,188],[3000,93000,564]]);
    for (const pid of [256,513,8191])
        assert.equal(await verifiedCopiedVideoMap(multiplex,movie,{config,rows},signal,pid),null);
    await assert.rejects(verifiedCopiedVideoMap(ts,movie,{config,rows},AbortSignal.abort()),{name:'AbortError'});
}
const test=await readPictureWindow(file,deck,1);
assert.deepEqual(test.track.config,{codec:'avc1.64000b',codedWidth:192,codedHeight:112});
assert.deepEqual(test.track.rows.map(r=>[r.picture,r.us,r.key]),[[0,0,true],[3,100000,false],[1,33333,false]]);
assert.equal(test.us,33333);
assert.equal(test.source.size,test.track.rows.reduce((n,r)=>n+r.size,0));
assert.equal((await readPictureWindow(file,deck,3)).track.rows.length,2);
assert.equal((await readPictureWindow(file,deck,0)).us,0);
// The final AVC access unit ends at the last complete packet even when
// the original recording continues with the start of another TS header.
{
    const cut=new Blob([bytes,hex('474100')]);
    const partial={...deck,bytes:cut.size,tail_bytes:3};
    const before=await readPictureWindow(file,deck,2);
    const after=await readPictureWindow(cut,partial,2);
    assert.deepEqual(await after.source.arrayBuffer(),await before.source.arrayBuffer());
    assert.deepEqual(after.track,before.track);
    await assert.rejects(readPictureWindow(cut,{...partial,tail_bytes:2},2),/verified/);
    const invalid=structuredClone(partial);
    invalid.frames[2].splice(1,2,4,4*188);
    await assert.rejects(readPictureWindow(cut,invalid,2),/anchors/);
}
for (const [index,value] of [[0,1],[1,0xc1],[2,1],[3,0xb0],[4,184],[5,0x80],[188+3,0x33],
    [188*3+1,1],[188*3+3,0x37]]) {
    const bad=Buffer.from(bytes);
    bad[index]=value;
    await assert.rejects(readPictureWindow(new Blob([bad]),deck,1));
}
const header=5+bytes[4];
for (const [offset,value] of [[2,2],[3,0xc0],[5,1],[7,128],[8,5],[9,0],[13,0],[14,0],[23,70],[30,110]]) {
    const bad=Buffer.from(bytes);
    bad[header+offset]=value;
    await assert.rejects(readPictureWindow(new Blob([bad]),deck,1));
}
for (const [field,value] of [[0,0],[1,0],[2,0],[3,0],[4,null],[5,'Ambiguous']]) {
    const bad=structuredClone(deck);
    bad.frames[2][field]=value;
    await assert.rejects(readPictureWindow(file,bad,2));
}
const long=fixture(121);
await assert.rejects(readPictureWindow(long.file,long.deck,120),/120 pictures/);
await assert.rejects(readPictureWindow(file,deck,5));
await assert.rejects(readPictureWindow(file.slice(0,-1),deck,1));
await assert.rejects(readPictureWindow(file,deck,1,AbortSignal.abort()),{name:'AbortError'});
await assert.rejects(readPictureWindow(file,{...deck,transport:{events:[[1,256,'cc',1]],tables:[]}},1),/discontinuity/);
console.log('PASS transport clocks, reordered pictures, bounded GOP, damaged headers and incomplete anchors.');

// Exercise decoder ownership without a browser. The mock flushes B pictures
// in presentation order. A late error after the requested picture must still
// close all frames and leave the visible canvas untouched.
let outstanding=0, opened=0, fail=false;
class Frame {
    constructor(timestamp) {
        this.timestamp=timestamp;
        this.displayWidth=this.codedWidth=192;
        this.displayHeight=this.codedHeight=112;
        this.visibleRect={x:0,y:0,width:192,height:112};
        outstanding++;
    }
    clone() {return new Frame(this.timestamp);}
    close() {assert.ok(!this.closed);this.closed=true;outstanding--;}
}
globalThis.EncodedVideoChunk=class {constructor(init) {Object.assign(this,init);}};
globalThis.VideoDecoder=class {
    constructor({output}) {this.output=output;this.chunks=[];opened++;}
    configure(config) {assert.equal(config.codec,'avc1.64000b');}
    decode(chunk) {this.chunks.push(chunk);}
    async flush() {
        for (const c of this.chunks.sort((a,b)=>a.timestamp-b.timestamp)) this.output(new Frame(c.timestamp));
        if (fail) throw Error('decoder rejected sample');
    }
    close() {opened--;}
};
const painted=[];
const canvas={getContext:()=>({drawImage:frame=>painted.push(frame.timestamp)})};
assert.equal(await drawTransportPicture(file,deck,1,canvas),true);
assert.deepEqual(painted,[33333]);
assert.equal(canvas.width,192);
fail=true;
await assert.rejects(drawTransportPicture(file,deck,2,canvas),/decoder rejected/);
fail=false;
const stale=drawTransportPicture(file,deck,3,canvas);
const current=drawTransportPicture(file,deck,2,canvas);
await assert.rejects(stale,{name:'AbortError'});
await current;
const controller=new AbortController();
const cancelled=drawTransportPicture(file,deck,0,canvas,controller.signal);
controller.abort();
await assert.rejects(cancelled,{name:'AbortError'});
assert.deepEqual(painted,[33333,66667]);
assert.equal(outstanding,0);
assert.equal(opened,0);
console.log('PASS decoder ownership, requested-only paint, late failure, stale request and cancellation.');

if (process.argv[2]) {
    const read=name=>readFileSync(join(process.argv[2],name));
    let pictures=0;
    for (const codec of ['avc','hevc']) {
        const {decks}=JSON.parse(read(codec+'.json'));
        for (const [s,d] of decks.entries()) {
            const source=new Blob([read(codec+'-'+'ab'[s]+'.ts')]);
            if (codec==='hevc') {
                await assert.rejects(readPictureWindow(source,d,6),/AVC/);
                continue;
            }
            for (const [i,row] of d.frames.entries()) {
                const {track,us}=await readPictureWindow(source,d,i);
                assert.equal(track.rows.at(-1).picture,i);
                assert.equal(us,Math.round((row[0]-d.frames[0][0])*100/9));
                assert.equal(track.rows.at(-1).raw,row[3]);
                assert.equal(track.rows.at(-1).dts,row[4]);
                assert.deepEqual([track.config.codedWidth,track.config.codedHeight],[192,112]);
                pictures++;
            }
        }
    }
    assert.equal(pictures,60);
    console.log('PASS 60 generated AVC windows and HEVC declined on both decks.');
}
