// SPDX-License-Identifier: LGPL-2.1-or-later
import assert from 'node:assert/strict';
import {execFileSync} from 'node:child_process';
import {readFileSync} from 'node:fs';
import {runInNewContext} from 'node:vm';
import {mountPacketMonitor, transportClock} from '../../lab/videobench/transport.js';
import {selectTransportVideo, verifiedImportedAVCMap} from '../../lab/videobench/transport-picture.js';
import {setPacketPictureContext} from '../../lab/videobench/packet-finding.js?v=studio023';

const packetSize=188, program=202, pid=512;
const clean=execFileSync('ffmpeg',['-nostdin','-v','error','-f','lavfi','-i',
    'testsrc2=size=320x180:rate=12:duration=1,fps=24,setparams=range=tv:color_primaries=bt709:color_trc=bt709:colorspace=bt709',
    '-c:v','libx264','-g','1',
    '-qp','18','-threads:v','1','-bf','0','-x264-params','slices=1',
    // Carry PCR on the alternate video so the inserted fault cannot replace a clock sample.
    '-map','0:v','-map','0:v','-streamid','0:512','-streamid','1:256',
    '-program','program_num=202:st=0:st=1','-f','mpegts','pipe:1']);
const {packets}=JSON.parse(execFileSync('ffprobe',['-v','error','-select_streams','v:0',
    '-show_packets','-show_entries','packet=pos,pts','-of','json','pipe:0'],{input:clean}));
const pictureBytes=packets.map(({pos})=>Number(pos));
const section=byte=>Math.floor(byte*96/(clean.length+packetSize));
const sample=pictureBytes.findIndex((byte,i)=>i>=3 && i%2===1 && i<pictureBytes.length-1 &&
    section(byte)===section(byte+packetSize) && pictureBytes[i+1]>byte+packetSize);
assert(sample>=3,'Need a fault in the same scan bin as the second copy of a picture');
const byte=pictureBytes[sample], faultByte=byte+packetSize, pts=Number(packets[sample].pts);
assert.equal(clean.readUInt16BE(byte+1)&8191,pid);
// Invalid PCR bits in an adaptation-only packet preserve both video pictures.
const fault=Buffer.alloc(packetSize,255);
fault.set([0x47,pid>>8,pid&255,0x20|(clean[byte+3]&15),183,0x10,0,0,0,0,0,0]);
const damaged=Buffer.concat([clean.subarray(0,faultByte),fault,clean.subarray(faultByte)]);

const wasm=new WebAssembly.Module(readFileSync(new URL('../../lab/videobench/engine/decoder.wasm',import.meta.url)));
async function verify(bytes,name) {
    const file=new File([bytes],name,{type:'video/mp2t'});
    const selected=await selectTransportVideo(file,program,pid);
    const video=new Uint8Array(await selected.arrayBuffer());
    const e=new WebAssembly.Instance(wasm,{env:{read_at(offset,dest,size) {
        new Uint8Array(e.memory.buffer,dest,size).set(video.subarray(offset,offset+size));
        return size;
    }}}).exports;
    e._initialize();
    const decodedTimes=[], pixels=[];
    try {
        assert.equal(e.video_open_ts_preview(video.length),0);
        const frameSize=e.video_width()*e.video_height()*3/2;
        assert.equal(frameSize,320*180*3/2);
        let next;
        while ((next=e.video_next())>0) {
            decodedTimes.push(e.video_time_us());
            pixels.push(Buffer.from(new Uint8Array(e.memory.buffer,next,frameSize)));
        }
        assert.equal(next,0);
    } finally { e.video_close(); }
    assert.deepEqual(decodedTimes,packets.map(({pts})=>Math.round(Number(pts)*100/9)));
    assert.equal(decodedTimes.length,24);
    assert(pixels[sample].equals(pixels[sample-1]),'The two decoded pictures must be identical');
    assert(!pixels[sample].equals(pixels[sample+1]),'The following decoded picture must differ');
    const proof=await verifiedImportedAVCMap(file,{program,pid,decodedTimes});
    assert(proof);
    assert.deepEqual(proof.picturePackets.map(([,pts,offset])=>[pts,offset]),
        packets.map(({pts},i)=>[Number(pts),pictureBytes[i]+(bytes===damaged && i>sample?packetSize:0)]));
    const metadata={decoded:decodedTimes.length};
    const clock=transportClock(proof,{rebaseAbsolutePTS:true});
    assert(clock);
    return {file,clock,metadata,samples:proof.times.map(timeUs=>({timeUs}))};
}
const [a,b]=await Promise.all([verify(clean,'reference.ts'),verify(damaged,'repeated.ts')]);
const result={sequences:[a.samples,b.samples],metadata:[a.metadata,b.metadata],
    pairs:a.samples.map((_,i)=>({reference:i,candidate:i}))};
setPacketPictureContext(result,a,'a');
setPacketPictureContext(result,b,'b');

// Exercise the real Report button and monitor with a small DOM stand-in.
// The fixture has known one-to-one pairs, including both repeat positions.
class Element {
    children=[];
    dataset={};
    style={};
    width=960;
    clientWidth=960;
    height=112;
    clicks=0;
    append(...nodes){this.children.push(...nodes);}
    get firstElementChild(){return this.children[0]??null;}
    replaceChildren(...nodes){
        for(const old of this.children) if(typeof old==='object') old.parentNode=null;
        this.children=nodes;
        for(const child of nodes) if(typeof child==='object') child.parentNode=this;
    }
    after(node){this.next=node;}
    querySelector(){return new Element();}
    contains(){return false;}
    setAttribute(){}
    getContext(){return {fillRect(){},strokeRect(){},fillText(){}};}
    click(){this.clicks++;this.onclick?.();}
    focus(){this.focused=true;}
    scrollIntoView(){}
}
const elements=new Map();
function element(id) {
    if (!elements.has(id)) elements.set(id,new Element());
    return elements.get(id);
}
globalThis.document={createElement:()=>new Element(),addEventListener(){},
    getElementById:id=>id==='ts-arrival-file'?null:element(id)};
globalThis.Option=Element;
const seeks=[], muxReadings={};
const monitor=mountPacketMonitor(null,{
    getResult:()=>result,
    onReading(side,reading){muxReadings[side]=reading;},
    seek(index){seeks.push(index);monitor.update(index);}
});
await monitor.scan('a',a.file);
await monitor.scan('b',b.file);
monitor.follow('b',{program,pid});
assert.deepEqual([muxReadings.b.cc,muxReadings.b.tei,muxReadings.b.crc,muxReadings.b.invalid],[0,0,0,1]);

const bench=readFileSync(new URL('../../lab/videobench/bench.js',import.meta.url),'utf8');
const sectionOf=(start,end)=>bench.slice(bench.indexOf(start),bench.indexOf(end,bench.indexOf(start)));
const muxRow=runInNewContext([
    sectionOf('function openFinding(','// Keep a local answer'),
    sectionOf('function reportLine(','// Only aggregate counters'),
    sectionOf('function renderMuxLine(','function reportTransport('),
    'renderMuxLine'
].join('\n'),{$:element,document,desktop:null,task:null,meter:monitor,muxReadings,
    receiverSummary:()=>null,refreshGuide(){}});
muxRow('b',muxReadings.b);
assert(element('report-mux-b').children[0].textContent.includes(
    `Detection at packet ${faultByte/packetSize} · Picture packet ${byte/packetSize} · PTS ${pts} (90 kHz)`));

const map=element('ts-meter-note').next;
const scrub=map.children.find(node=>node.type==='range');
const detail=element('ts-finding');
const location=(i,offset)=>`Sample ${i+1} · PTS ${packets[i].pts} · Packet ${offset/packetSize} · Byte ${offset}`;
monitor.update(sample-1);
assert.equal(scrub.value,String(sample));
assert(map.children.some(node=>node.textContent?.trim()===location(sample-1,pictureBytes[sample-1])));

element('report-mux-b').children[0].click();
assert.deepEqual(seeks,[sample]);
assert.equal(scrub.value,String(sample+1));
assert.equal(element('tab-ts').clicks,1);
assert.equal(element('ts-tab-pids').clicks,1);
assert.equal(detail.focused,true);
assert(detail.textContent.includes(`packet ${faultByte/packetSize} · byte ${faultByte} · PID ${pid}`));
assert(detail.textContent.includes(`nearest mapped sample ${sample+1} in this interval at packet ${byte/packetSize} · PTS ${pts}`));
assert(map.children.some(node=>node.textContent?.trim()===location(sample,byte)));
assert.deepEqual(monitor.selectionEvidence(result,[sample,sample]).b,{
    program,pid,picture:{packet:byte/packetSize,pts},
    finding:{pid,packet:faultByte/packetSize,resolved:true}
});
console.log(`PASS Report → MPEG-TS · Program ${program} · PID ${pid} · fault packet ${faultByte/packetSize} → Pair ${sample+1} · picture packet ${byte/packetSize} · byte ${byte} · PTS ${pts}`);
