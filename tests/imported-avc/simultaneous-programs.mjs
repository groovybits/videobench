// SPDX-License-Identifier: LGPL-2.1-or-later
import assert from 'node:assert/strict';
import {execFileSync} from 'node:child_process';
import {readFileSync} from 'node:fs';
import {runInNewContext} from 'node:vm';
import {setPacketPictureContext} from '../../lab/videobench/packet-finding.js?v=studio023';
import {mountPacketMonitor, transportClock} from '../../lab/videobench/transport.js';
import {selectTransportVideo, verifiedImportedAVCMap} from '../../lab/videobench/transport-picture.js';

const size=188, tracks=[{program:101,pid:256},{program:202,pid:512}];
const shared=process.argv.includes('--shared-pid');
const makeMux=(program,filter='')=>execFileSync('ffmpeg',['-nostdin','-v','error','-f','lavfi','-i',
    'testsrc2=size=320x180:rate=24:duration=1'+filter,'-map','0:v','-map','0:v','-map','0:v',
    '-c:v','libx264','-threads:v','1','-bf','2','-x264-params','b-adapt=0:slices=1',
    '-streamid','0:256','-streamid','1:512','-streamid','2:384','-program','program_num=101:st=0',
    '-program','program_num='+program+':st=1:st=2',
    ...(shared?['-program','program_num=303:st=1:st=2']:[]),'-f','mpegts','pipe:1']);
const probe=mux=>JSON.parse(execFileSync('ffprobe',['-v','error','-select_streams','v:1',
    '-show_packets','-show_programs','-show_entries','packet=pos,pts:program=program_id,pcr_pid','-of','json','pipe:0'],{input:mux}));
const mux=makeMux(202);
const {packets,programs}=probe(mux);
assert.equal(programs.find(p=>p.program_id===202)?.pcr_pid,384);
const pictures=packets.map(({pos,pts})=>({offset:Number(pos),pts:Number(pts)})).sort((a,b)=>a.pts-b.pts);
const section=offset=>Math.floor(offset*96/(mux.length+size));
const sample=pictures.findIndex(({offset},i)=>i>=8 && i<pictures.length-1 &&
    section(offset)===section(offset+size) && !pictures.some(p=>p.offset===offset+size));
assert(sample>=8,'Expected an interior picture and adjacent packet in the same section');
const {offset,pts}=pictures[sample], at=offset+size;
assert.equal(mux.readUInt16BE(offset+1)&8191,tracks[1].pid);
// Adaptation only, with the preceding CC and invalid PCR reserved bits.
// Program 202 takes its PCR from PID 384, leaving the selected clock intact.
const fault=Buffer.alloc(size,255);
fault.set([0x47,2,0,0x20|(mux[offset+3]&15),183,0x10,0,0,0,0,0,0]);
const damaged=Buffer.concat([mux.subarray(0,at),fault,mux.subarray(at)]);
const inputs=[shared?mux:damaged,damaged].map((bytes,i)=>new File([bytes],i?'b.ts':'a.ts',{type:'video/mp2t'}));

const wasm=new WebAssembly.Module(readFileSync(new URL('../../lab/videobench/engine/decoder.wasm',import.meta.url)));
async function prove(input,track) {
    const selected=await selectTransportVideo(input,track.program,track.pid);
    const bytes=new Uint8Array(await selected.arrayBuffer());
    const e=new WebAssembly.Instance(wasm,{env:{read_at(offset,dest,length) {
        const chunk=bytes.subarray(offset,offset+length);
        new Uint8Array(e.memory.buffer,dest,chunk.length).set(chunk);
        return chunk.length;
    }}}).exports;
    e._initialize();
    const decodedTimes=[];
    try {
        assert.equal(e.video_open_ts_preview(bytes.length),0);
        let next;
        while ((next=e.video_next())>0) decodedTimes.push(e.video_time_us());
        assert.equal(next,0);
        assert.equal(decodedTimes.length,24);
    } finally { e.video_close(); }
    const proof=await verifiedImportedAVCMap(input,{...track,decodedTimes});
    assert.equal(proof?.picturePackets.length,decodedTimes.length);
    return proof;
}
const proofs=await Promise.all(tracks.map((track,i)=>prove(inputs[i],track)));
const sequences=proofs.map(proof=>proof.times.map(timeUs=>({timeUs})));
let result={sequences,metadata:sequences.map(samples=>({decoded:samples.length})),
    pairs:sequences[0].map((_,i)=>({reference:i,candidate:i}))};
const readings={}, seeks=[];
let renderReading;
class Element {
    children=[];
    dataset={};
    style={};
    width=960;
    height=112;
    append(...nodes){this.children.push(...nodes);}
    get firstElementChild(){return this.children[0];}
    replaceChildren(...nodes){
        for (const child of this.children) child.parentNode=null;
        this.children=nodes;
        for (const child of nodes) child.parentNode=this;
    }
    after(node){this.next=node;}
    querySelector(){return new Element();}
    contains(){return false;}
    setAttribute(){}
    getContext(){return {fillRect(){},strokeRect(){},fillText(){}};}
    click(){this.clicked=true;this.onclick?.();}
    focus(){document.activeElement=this;}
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
const monitor=mountPacketMonitor(null,{getResult:()=>result,
    onReading(side,reading){
        readings[side]=reading;
        renderReading?.(side,reading);
    },
    seek(index){seeks.push(index);monitor.update(index);}
});
const contexts=proofs.map((proof,i)=>({file:inputs[i],clock:transportClock(proof,{rebaseAbsolutePTS:true})}));
for (const [i,side] of ['a','b'].entries()) {
    await monitor.scan(side,inputs[i]);
    assert.deepEqual(readings[side].services.map(p=>p.program),shared?[101,202,303]:[101,202]);
    assert.deepEqual([readings[side].cc,readings[side].tei,readings[side].crc,readings[side].invalid],
        [0,0,0,shared && side==='a'?0:1]);
    monitor.follow(side,tracks[i]);
    setPacketPictureContext(result,contexts[i],side);
}
monitor.update(0);

// Exercise the production Report button and transport monitor with the decoded clocks.
const bench=readFileSync(new URL('../../lab/videobench/bench.js',import.meta.url),'utf8');
const handler=(start,end)=>bench.slice(bench.indexOf(start),bench.indexOf(end,bench.indexOf(start)));
const recordings={};
const {renderMuxLine:render,runMeter}=runInNewContext([
    handler('function openFinding(','// Keep a local answer'),
    handler('function reportLine(','// Only aggregate counters'),
    handler('function renderMuxLine(','function reportTransport('),
    handler('function runMeter(','function autoTransport('),'({renderMuxLine,runMeter})'
].join('\n'),{$:element,document,desktop:null,task:null,meter:monitor,muxReadings:readings,
    recordings,receiverSummary:()=>null,refreshGuide(){}});
renderReading=render;
for (const side of ['a','b']) render(side,readings[side]);
const clickReport=side=>element('report-mux-'+side).children[0].click();
const program=element('ts-program'), stream=element('ts-stream'), detail=element('ts-finding');
const map=element('ts-meter-note').next;
const playhead=()=>map.children.find(node=>node.type==='range').value;
assert(map.children.some(node=>node.textContent==='A · Program 101 · Video PID 256 · 24/24 samples located'));
assert(map.children.some(node=>node.textContent==='B · Program 202 · Video PID 512 · 24/24 samples located'));
program.value=shared?'303':'101';
program.onchange();
assert.equal(playhead(),'1');
clickReport('b');
assert.equal(element('tab-ts').clicked,true);
assert.equal(element('ts-tab-pids').clicked,true);
assert.equal(document.activeElement,detail);
assert.equal(element('ts-section').value,String(section(at)));
assert.deepEqual([program.value,stream.value],['202','512']);
assert(detail.textContent.includes('packet '+at/size+' · byte '+at+' · PID 512 · malformed data.'));
assert(detail.textContent.includes('Program 202 · nearest mapped sample '+(sample+1)+' in this interval at packet '+offset/size+' · PTS '+pts));
assert.deepEqual(seeks,[sample]);
assert.equal(playhead(),String(sample+1));
if (shared) {
    assert.equal(monitor.finding('a','mux'),null);
    result={...result,pairs:result.pairs.filter(pair=>pair.candidate!==sample)};
    setPacketPictureContext(result,contexts[0],'a');
    setPacketPictureContext(result,contexts[1],'b');
    monitor.update(0);
    program.value='303';
    program.onchange();
    clickReport('b');
    assert.match(detail.textContent,/Unpaired\. No counterpart in the current comparison/);
    assert.equal(program.value,'303');
    assert.equal(playhead(),'1');
} else {
    // Keep the Report action and the earlier decoded map while playback
    // switches programs on the same original recording.
    const earlierReport=element('report-mux-b').children[0];
    assert.match(earlierReport.textContent,/Picture packet .*Program 202/);
    monitor.follow('b',{file:inputs[1],...tracks[0]});
    earlierReport.click();
    assert.equal(document.activeElement,detail);
    assert.equal(element('ts-section').value,String(section(at)));
    assert(detail.textContent.includes(`packet ${at/size} · byte ${at} · PID 512 · malformed data`));
    assert.match(detail.textContent,/Playback is on program 101\. The verified map is for program 202\./);
    assert.doesNotMatch(detail.textContent,/nearest mapped sample|PTS/);
    assert.deepEqual([program.value,stream.value,playhead()],['101','256',String(sample+1)]);
    assert.deepEqual(seeks,[sample]);
    render('b',readings.b);
    assert.match(element('report-mux-b').children[0].textContent,/Picture jump unavailable .*Playback is on program 101/);

    clickReport('a');
    assert.match(detail.textContent,/^Deck A .*Outside the selected video PID\. Program 202\./);
    assert.deepEqual([program.value,stream.value],['101','256']);
    assert.equal(playhead(),String(sample+1));
}
assert.deepEqual(seeks,[sample]);
console.log(shared ? `PASS shared PID: B packet ${at/size} seeks Program 202 picture at packet ${offset/size}, PTS ${pts}, Pair ${sample+1}; unpaired holds Pair 1` :
    `PASS simultaneous AVC programs: B packet ${at/size} seeks on Program 202 and holds Pair ${sample+1} after switching to Program 101`);

if (shared) {
    const track={program:404,pid:512};
    const alternate=makeMux(track.program,',negate');
    const {packets}=probe(alternate);
    const sorted=packets.map(({pos,pts})=>({offset:Number(pos),pts:Number(pts)})).sort((a,b)=>a.pts-b.pts);
    const bin=offset=>Math.floor(offset*96/(alternate.length+size));
    const aSample=sorted.findIndex(({offset},i)=>i>=sample+3 && i<sorted.length-1 &&
        bin(offset)===bin(offset+size) && !sorted.some(p=>p.offset===offset+size));
    assert(aSample>sample);
    const aPicture=sorted[aSample], aAt=aPicture.offset+size;
    assert.notEqual(aAt,at);
    fault[3]=0x20|(alternate[aPicture.offset+3]&15);
    const aFile=new File([alternate.subarray(0,aAt),fault,alternate.subarray(aAt)],'a.ts',{type:'video/mp2t'});
    const proof=await prove(aFile,track);
    const aSamples=proof.times.map(timeUs=>({timeUs}));
    result={sequences:[aSamples,sequences[1]],metadata:[{decoded:aSamples.length},{decoded:sequences[1].length}],
        pairs:aSamples.map((_,i)=>({reference:i,candidate:i}))};
    setPacketPictureContext(result,{file:aFile,clock:transportClock(proof,{rebaseAbsolutePTS:true})},'a');
    setPacketPictureContext(result,contexts[1],'b');

    // Re-enable the meter with the two playback services already selected.
    monitor.reset('a');
    monitor.reset('b');
    recordings.a={file:aFile,selection:{file:aFile,...track}};
    recordings.b={file:inputs[1],selection:{file:inputs[1],...tracks[1]}};
    await runMeter('a');
    await runMeter('b');
    monitor.follow('a',recordings.b.selection); // A late selection from B cannot redirect A's scan.
    for (const side of ['a','b']) {
        render(side,readings[side]);
        assert.doesNotMatch(element('report-mux-'+side).children[0].textContent,/Picture jump unavailable/);
    }
    for (const [side,service,event,picture,index] of [
        ['a',404,aAt,aPicture,aSample],['b',202,at,{offset,pts},sample]
    ]) {
        clickReport(side);
        assert.equal(document.activeElement,detail);
        assert.match(detail.textContent,new RegExp('^Deck '+side.toUpperCase()+' .*packet '+event/size+' · byte '+event+' · PID 512'));
        assert(detail.textContent.includes('Program '+service+' · nearest mapped sample '+(index+1)+
            ' in this interval at packet '+picture.offset/size+' · PTS '+picture.pts));
        assert.deepEqual([program.value,stream.value,playhead()],[String(service),'512',String(index+1)]);
    }
    assert.deepEqual(seeks,[sample,aSample,sample]);
    console.log(`PASS PID 512 on both decks: A/404 packet ${aAt/size} → Pair ${aSample+1}; B/202 packet ${at/size} → Pair ${sample+1}`);
}
