// SPDX-License-Identifier: LGPL-2.1-or-later
import assert from 'node:assert/strict';
import {execFileSync} from 'node:child_process';
import {readFileSync} from 'node:fs';
import {runInNewContext} from 'node:vm';
import {mountPacketMonitor} from '../../lab/videobench/transport.js';

const pid=512, program=202, packetSize=188;
const bytes=execFileSync('ffmpeg',['-nostdin','-v','error','-f','lavfi',
    '-i','testsrc2=size=128x72:rate=25:duration=0.24','-c:v','vc2','-threads:v','1',
    '-streamid','0:'+pid,'-mpegts_service_id',String(program),'-f','mpegts','pipe:1']);
const {streams}=JSON.parse(execFileSync('ffprobe',['-v','error','-show_streams',
    '-show_entries','stream=codec_name,id','-of','json','pipe:0'],{input:bytes}));
assert.deepEqual(streams.map(s=>[s.codec_name,Number(s.id)]),[['dirac',pid]]);
assert.equal(bytes.length%packetSize,0);
const packets=bytes.length/packetSize;
const fault=Array.from({length:packets},(_,i)=>i).find(i=>{
    const at=i*packetSize;
    return i>=packets/2 && (bytes.readUInt16BE(at+1)&8191)===pid &&
        !(bytes[at+1]&64) && (bytes[at+3]&48)===16;
});
assert(Number.isInteger(fault),'Expected a VC-2 continuation packet');
bytes[fault*packetSize+1]|=128;
const file=new File([bytes],'unsupported-vc2.ts',{type:'video/mp2t'});

class Element {
    children=[];
    dataset={};
    style={};
    classList={add(){},toggle(){}};
    clientWidth=960;
    constructor(text,value){this.textContent=text;this.value=value;}
    get firstElementChild(){return this.children[0];}
    append(...nodes){this.children.push(...nodes);}
    add(node){this.append(node);}
    replaceChildren(...nodes){this.children=nodes;}
    after(node){this.next=node;}
    click(){this.onclick?.();}
    focus(){focused=this;}
    scrollIntoView(){}
    querySelector(){return new Element();}
    contains(){return false;}
    setAttribute(){}
    addEventListener(){}
    getContext(){return {fillRect(){},strokeRect(){},fillText(){}};}
}
let focused, scan;
const elements=new Map();
function element(id) {
    if (!elements.has(id)) elements.set(id,new Element());
    return elements.get(id);
}
globalThis.document={createElement:()=>new Element(),addEventListener(){},
    getElementById:id=>id==='ts-arrival-file'?null:element(id)};
globalThis.Option=Element;

// Run the production deck scan and Report action with a minimal DOM.
// Browser lifecycle and unrelated analyzers are outside this harness.
const bench=readFileSync(new URL('../../lab/videobench/bench.js',import.meta.url),'utf8');
function section(start,end) {
    const from=bench.indexOf(start), to=bench.indexOf(end,from);
    assert(from>=0 && to>from,start);
    return bench.slice(from,to);
}
const recordings={}, muxReadings={}, files={};
const meter=mountPacketMonitor(null,{
    onReading(side,reading){actions.reportTransport(side,reading);},
    seek(){assert.fail('A packet-only finding must never seek a matched picture');}
});
const actions=runInNewContext([
    section('function openFinding(', '// Keep a local answer'),
    section('function reportLine(', '// Only aggregate counters'),
    section('function renderMuxLine(', '// The choice changes presentation'),
    section('function programNote(', '// The packet scan may finish'),
    section('function scanRecording(', 'for (const side of sides)'),
    '({scanRecording,reportTransport})'
].join('\n'),{
    $:element, document, Option, meter, recordings, muxReadings, files, desktop:null, task:null,
    deckId:{}, selectionId:0, packetOnly:{}, EQUALITY_BYTES:256*1024*1024,
    pageDemos:new WeakMap(), tapeText:{load(){}}, deliveryEditor:null, result:null,
    clearVariants(){}, choose(side,value){files[side]=value;}, reset(){}, sync(){}, status(){},
    display(id,value){element(id).textContent=value;}, show(id,visible){element(id).hidden=!visible;},
    explainMux(){}, refreshGuide(){}, receiverSummary(){},
    runMeter(side){scan=meter.scan(side,recordings[side].file);},
    loadProgram(){assert.fail('Unsupported video must stay in the packet monitor');}
});
actions.scanRecording('b',file,{manual:true});
assert(scan,'Deck import must start a packet scan');
await scan;
const reading=muxReadings.b;
assert.equal(reading.packets,packets);
assert.deepEqual([reading.cc,reading.tei,reading.crc,reading.invalid],[0,1,0,0]);
assert.deepEqual(reading.videos,[]);
assert.equal(files.b,null);
assert.equal(element('ts-video-b').children[0].textContent,'No video found');

const report=element('report-mux-b').firstElementChild;
assert.match(report.textContent,/^B · TS · Original · 1 program.*0 CC · 1 TEI · 0 CRC · 0 malformed/);
assert.match(report.textContent,new RegExp('Picture jump unavailable \\(PID '+pid+'\\) · .*scan found no supported video'));
let pidTab=false;
element('ts-tab-pids').onclick=()=>{pidTab=true;};
report.click();
const detail=element('ts-finding');
assert.equal(focused,detail);
assert(pidTab);
assert.equal(detail.hidden,false);
assert(detail.textContent.includes('packet '+fault+' · byte '+fault*packetSize+' · PID '+pid));
assert.match(detail.textContent,/transport error flag set.*No verified picture map.*Program 202/);
assert.equal(meter.finding('b','mux').pair,null);
assert.equal(element('ts-meter-note').next.hidden,true);
console.log(`PASS generated VC-2: ${packets} packets, TEI packet ${fault} (byte ${fault*packetSize}), PID ${pid}, packet evidence only`);
