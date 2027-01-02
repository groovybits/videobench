// SPDX-License-Identifier: LGPL-2.1-or-later
// Run with node tests/imported-avc/continuity-playhead.mjs (FFmpeg/ffprobe with libx264).
import assert from 'node:assert/strict';
import {execFileSync} from 'node:child_process';
import {setPacketPictureContext} from '../../lab/videobench/packet-finding.js?v=studio023';
import {createPacketMeter, verifiedImportedAVCMap} from '../../lab/videobench/transport-picture.js';
import {mountPacketMonitor, transportClock} from '../../lab/videobench/transport.js';

const packet=188, pid=512, firstProgram=202, nextProgram=303;
const generate=(program,version,offset)=>execFileSync('ffmpeg',['-nostdin','-v','error',
    '-f','lavfi','-i','testsrc2=size=320x180:rate=25:duration=1',
    '-c:v','libx264','-threads:v','1','-bf','0','-x264-params','slices=1',
    '-streamid','0:'+pid,'-mpegts_service_id',String(program),'-tables_version',String(version),
    '-output_ts_offset',String(offset),'-f','mpegts','pipe:1']);
const file=bytes=>new File([bytes],'generated.ts',{type:'video/mp2t'});
const scan=bytes=>{
    const meter=createPacketMeter(bytes.length);
    meter.push(bytes);
    return meter.finish();
};
const first=generate(firstProgram,0,0), next=generate(nextProgram,1,4);
const nextFile=file(next);
async function verify(bytes,input,program) {
    const {frames}=JSON.parse(execFileSync('ffprobe',['-v','error','-select_streams','v:0',
        '-show_frames','-show_entries','frame=best_effort_timestamp','-of','json','pipe:0'],{input:bytes}));
    const decodedTimes=frames.map(row=>Math.round(Number(row.best_effort_timestamp)*100/9));
    assert.equal(decodedTimes.length,25);
    const map=await verifiedImportedAVCMap(input,{program,pid,decodedTimes});
    assert(map,'Expected verified decoded pictures and original packet positions');
    return {map,decodedTimes};
}
const {map:firstMap}=await verify(first,file(first),firstProgram);
const {map,decodedTimes}=await verify(next,nextFile,nextProgram);
const faultSample=8, [,nextPTS,faultByte]=map.picturePackets[faultSample];
assert.deepEqual(firstMap.picturePackets[faultSample].slice(1),[nextPTS-360000,faultByte]);

// Keep a single CC gap on the first program's PES. Continue the counters
// through the PAT change so the splice adds no other fault to the finding.
const joined=Buffer.concat([first,next]), counters=new Map();
for (let byte=0;byte<joined.length;byte+=packet) {
    const id=joined.readUInt16BE(byte+1)&8191, flags=joined[byte+3];
    const prior=counters.get(id);
    const cc=prior===undefined ? flags&15 : (prior+Number(!!(flags&16))+Number(byte===faultByte))&15;
    joined[byte+3]=(flags&240)|cc;
    counters.set(id,cc);
}
const joinedFile=file(joined);
const report=scan(joined);
assert.deepEqual(report.programs.map(p=>[p.program,p.streams[0].pid]),[[nextProgram,pid]]);
assert.equal(report.cc,1);
assert.equal(await verifiedImportedAVCMap(joinedFile,{program:nextProgram,pid,decodedTimes}),null);

// Minimal DOM for the production monitor. Observe the same seek callback
// the player uses, with known pairs and a verified map for the later clip.
class Element {
    children=[];
    dataset={};
    style={};
    width=960;
    clientWidth=960;
    height=112;
    get valueAsNumber(){return Number(this.value);}
    append(...nodes){this.children.push(...nodes);}
    replaceChildren(...nodes){this.children=nodes;}
    after(node){this.next=node;}
    querySelector(){return new Element();}
    contains(){return false;}
    setAttribute(){}
    getContext(){return {fillRect(){},strokeRect(){},fillText(){}};}
}
const elements=new Map();
function element(id) {
    if (!elements.has(id)) elements.set(id,new Element());
    return elements.get(id);
}
globalThis.document={createElement:()=>new Element(),addEventListener(){},
    getElementById:id=>id==='ts-arrival-file'?null:element(id)};
globalThis.Option=Element;

const samples=map.times.map(timeUs=>({timeUs}));
const result={sequences:[samples,samples],metadata:[{decoded:25},{decoded:25}],
    pairs:samples.map((_,i)=>({reference:i,candidate:i}))};
const clock=transportClock(map,{rebaseAbsolutePTS:true});
assert.deepEqual(clock.locate(samples[faultSample],result.metadata[1]),
    {pts:nextPTS,byte:faultByte,packet:faultByte/packet});
setPacketPictureContext(result,{file:nextFile,clock});
const seeks=[];
const monitor=mountPacketMonitor(null,{getResult:()=>result,seek:index=>seeks.push(index)});
await monitor.scan('b',nextFile);
const mapView=element('ts-meter-note').next;
assert(mapView.children.some(node=>node.textContent==='B · Program 303 · Video PID 512 · 25/25 samples located'));
const scrub=mapView.children.find(node=>node.type==='range');
scrub.value='4';
scrub.oninput();
assert.deepEqual(seeks,[3]);
monitor.update(3);

await monitor.scan('b',joinedFile);
assert.equal(element('ts-program').value,String(nextProgram));
assert.equal(element('ts-stream').value,String(pid));
const finding=monitor.finding('b','mux');
assert.deepEqual([finding.kind,finding.packet,finding.byte,finding.pid,finding.pair],
    ['cc',faultByte/packet,faultByte,pid,null]);
assert.match(monitor.inspect('b','mux').textContent,/continuity counter expected .*No verified picture map/);
assert.deepEqual(seeks,[3],'Inspecting the earlier event must leave the playhead at Pair 4');
console.log('PASS direct CC event cannot seek to the later program on the reused video PID');
