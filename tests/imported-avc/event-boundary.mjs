// SPDX-License-Identifier: LGPL-2.1-or-later
// node tests/imported-avc/event-boundary.mjs (FFmpeg/ffprobe with libx264)
import assert from 'node:assert/strict';
import {execFileSync} from 'node:child_process';
import {readFileSync} from 'node:fs';
import {runInNewContext} from 'node:vm';
import {setPacketPictureContext} from '../../lab/videobench/packet-finding.js?v=studio023';
import {mountPacketMonitor, transportClock} from '../../lab/videobench/transport.js';
import {verifiedImportedAVCMap} from '../../lab/videobench/transport-picture.js';
import {measuredTapeSettings, saveProgram} from '../../lab/videobench/result-store.js';

const size=188, program=202, pid=512;
const mux=execFileSync('ffmpeg',['-nostdin','-v','error','-f','lavfi','-i',
    'testsrc2=size=64x64:rate=4:duration=1','-map','0:v','-map','0:v',
    '-c:v','libx264','-threads:v','1','-bf','0','-x264-params','slices=1',
    '-streamid','0:512','-streamid','1:256','-program','program_num=202:st=0:st=1','-f','mpegts','pipe:1']);
const {packets}=JSON.parse(execFileSync('ffprobe',['-v','error','-select_streams','v:0',
    '-show_packets','-show_entries','packet=pts,pos','-of','json','pipe:0'],{input:mux}));
assert.equal(packets.length,4);
const lastPicture=Number(packets.at(-1).pos)/size;
const muxPackets=mux.length/size;

// Keep the final fault and last PES start in the same graph section.
const stuffing=Buffer.alloc(size,255);
stuffing.set([0x47,0x1f,0xff,0x10]);
const padding=Buffer.alloc((muxPackets-lastPicture+1)*96*size,stuffing);
let lastVideo=mux.length-size;
while ((mux.readUInt16BE(lastVideo+1)&8191)!==pid) lastVideo-=size;
// Keep the selected PID continuous. Its PCR comes from the alternate PID.
const fault=Buffer.alloc(size,255);
fault.set([0x47,pid>>8,pid&255,0x20|(mux[lastVideo+3]&15),183,0x10,0,0,0,0,0,0]);
const bytes=Buffer.concat([padding,mux,fault]);
const last=bytes.length/size-1;
const input=new File([bytes],'final-event.ts',{type:'video/mp2t'});
const proof=await verifiedImportedAVCMap(input,{program,pid,
    decodedTimes:packets.map(({pts})=>Math.round(Number(pts)*100/9))});
assert(proof,'Expected verified original AVC packet map');
const clock=transportClock(proof,{rebaseAbsolutePTS:true});
const samples=proof.times.map(timeUs=>({timeUs}));
const metadata={decoded:samples.length};
const located=clock.locate(samples.at(-1),metadata);
assert.equal(located.packet,padding.length/size+lastPicture);
assert(located.packet<last);
assert.equal(Math.floor(located.packet*96/(last+1)),95);

class Element {
    children=[];
    dataset={};
    style={};
    width=960;
    height=112;
    get valueAsNumber(){return Number(this.value);}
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

const result={sequences:[samples,samples],metadata:[metadata,metadata],
    pairs:samples.map((_,i)=>({reference:i,candidate:i,distance:0,mse:0}))};
setPacketPictureContext(result,{file:input,clock},'b');
const muxReadings={}, seeks=[];
const monitor=mountPacketMonitor(null,{getResult:()=>result,
    onReading(side,reading){muxReadings[side]=reading;},
    seek(index){seeks.push(index);monitor.update(index);}
});
await monitor.scan('b',input);
monitor.follow('b',{program,pid});
assert.deepEqual([muxReadings.b.packets,muxReadings.b.cc,muxReadings.b.tei,muxReadings.b.crc,muxReadings.b.invalid],
    [last+1,0,0,0,1]);

// Run the production Report handler and transport monitor without a browser.
const bench=readFileSync(new URL('../../lab/videobench/bench.js',import.meta.url),'utf8');
const section=(start,end)=>bench.slice(bench.indexOf(start),bench.indexOf(end,bench.indexOf(start)));
const render=runInNewContext([
    section('function openFinding(','// Keep a local answer'),
    section('function reportLine(','// Only aggregate counters'),
    section('function renderMuxLine(','function reportTransport('),
    'renderMuxLine'
].join('\n'),{$:element,document,desktop:null,task:null,meter:monitor,muxReadings,
    receiverSummary:()=>null,refreshGuide(){}});
render('b',muxReadings.b);

const map=element('ts-meter-note').next;
const scrub=map.children.find(node=>node.type==='range');
monitor.update(1);
assert.equal(scrub.value,'2');
element('report-mux-b').children[0].click();
const detail=element('ts-finding');
assert.equal(document.activeElement,detail);
assert.equal(element('tab-ts').clicked,true);
assert.equal(element('ts-tab-pids').clicked,true);
assert.equal(element('ts-section').value,'95');
assert.match(detail.textContent,new RegExp('Deck B · Section 96 of 96 · .*packet '+last+
    ' · byte '+last*size+' · PID '+pid+' · malformed data\\. Outside the verified picture range\\.'));
assert.deepEqual(seeks,[]);
assert.equal(scrub.value,'2');

const pick={program,pid,file:input};
const receipt=await saveProgram({file:input,video:input,selection:pick,options:[pick]},input);
let gap;
const {tapeView,showSavedPair}=runInNewContext([
    section('function tapeView(','// Never turn a stored pair'),
    section('function showSavedPair(','function showFileMeasurement('),
    '({tapeView,showSavedPair})'
].join('\n'),{document,desktop:null,meter:monitor,sides:['a','b'],
    comparisonSnapshot:()=>({result,position:1,ratings:[]}),signals:{pictureEvidence(){}},
    viewer:{pictureChoice(){}},gapCursor:()=>gap,get gapStep(){return {indices:[1,1]};},
    reviewCopy:{snapshot(){}},desk:{audioEvidence(){}},
    savedGap(){},savedPair:null,savedPreview(){}});
const view=JSON.parse(JSON.stringify(tapeView()));
const settings={...view,sides:['a','b'],startMs:[0,0],lengthMs:null,
    preview:{timesUs:[proof.times,proof.times],pairs:result.pairs.map(p=>[p.reference,p.candidate]),
        skipped:[false,false],partial:[false,false],truncated:[false,false],seek:false}};
const evidence=settings.selection.transport.b;
assert.deepEqual(evidence,{program,pid,picture:{packet:padding.length/size+Number(packets[1].pos)/size,
    pts:Number(packets[1].pts)},finding:{pid,packet:last,resolved:false}});
assert(measuredTapeSettings(settings,undefined,false,{b:receipt}));
assert(!measuredTapeSettings(settings));
for (const change of [row=>row.picture.packet=last+1,row=>row.picture.pts=null,row=>row.pid=256,
    row=>row.finding.resolved='true']) {
    const invalid=structuredClone(settings);
    change(invalid.selection.transport.b);
    assert(!measuredTapeSettings(invalid,undefined,false,{b:receipt}));
}
gap=1;
result.pairs.splice(1,1);
const gapView=JSON.parse(JSON.stringify(tapeView()));
const gapSettings={...settings,...gapView,preview:{...settings.preview,pairs:[[0,0],[2,2],[3,3]]}};
assert.equal(gapView.selection.gapStep,1);
assert.deepEqual(gapView.selection.transport.b,evidence);
assert(measuredTapeSettings(gapSettings,undefined,false,{b:receipt}));
monitor.reset('b');
const reopened=new Element();
showSavedPair(reopened,settings);
assert.equal(reopened.children[0].textContent,'Saved B · Program '+program+' · Video PID '+pid+
    ' · Picture packet '+evidence.picture.packet+' · PTS '+evidence.picture.pts+' (90 kHz)'+
    ' · Detection at packet '+last+' · PID '+pid+' · Picture jump unresolved at save');
assert.deepEqual(seeks,[]);
console.log('PASS final fault stays unresolved on reopen · Pair 2 · picture packet '+evidence.picture.packet+
    ' · PTS '+evidence.picture.pts+' · detection packet '+last);
