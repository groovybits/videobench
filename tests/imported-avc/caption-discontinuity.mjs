// SPDX-License-Identifier: LGPL-2.1-or-later
// Run with the generated flash-b-512.ts from caption-evidence.md.
import assert from 'node:assert/strict';
import {execFileSync} from 'node:child_process';
import {readFileSync} from 'node:fs';
import {runInNewContext} from 'node:vm';
import {mountPacketMonitor} from '../../lab/videobench/transport.js';
import {mountTapeText} from '../../lab/videobench/tape-text.js';

const path=process.argv[2];
assert(path,'Pass the generated flash-b-512.ts from caption-evidence.md');
const bytes=readFileSync(path), packet=188, pid=512;
const {packets}=JSON.parse(execFileSync('ffprobe',['-v','error','-select_streams','v:0',
    '-show_packets','-show_entries','packet=pts,pos,flags','-of','json','pipe:0'],{input:bytes}));
const firstPTS=Number(packets[0].pts);
const key=packets.findIndex(p=>p.flags.includes('K') && Number(p.pts)-firstPTS===180000);
assert(key>0,'Expected the two-second random-access picture while FIRST FLASH is displayed');
const keyByte=Number(packets[key].pos), nextByte=Number(packets[key+1].pos);
assert.equal(bytes.readUInt16BE(keyByte+1)&8191,pid);
assert.equal(bytes[keyByte+3]&48,48);
assert.equal(bytes[keyByte+5]&192,64,'Random access is signalled without discontinuity');
let last=nextByte-packet;
while ((bytes.readUInt16BE(last+1)&8191)!==pid) last-=packet;
assert(last>keyByte && !(bytes[last+1]&64) && (bytes[last+3]&16));
const at=last+packet, flag=Buffer.alloc(packet,255);
flag.set([71,pid>>8,pid&255,32|(bytes[last+3]&15),183,128]);
const damaged=Buffer.concat([bytes.subarray(0,at),flag,bytes.subarray(at)]);
const file=new File([damaged],'generated.ts',{type:'video/mp2t'});
// Single-program imports play the original file. Decode that same input
// with the player WASM and check every presentation timestamp survived.
const module=new WebAssembly.Module(readFileSync(
    new URL('../../lab/videobench/engine/decoder.wasm',import.meta.url)));
const decoder=new WebAssembly.Instance(module,{env:{read_at(offset,dest,size) {
    const data=damaged.subarray(offset,offset+size);
    new Uint8Array(decoder.memory.buffer,dest,size).set(data);
    return data.length;
}}}).exports;
decoder._initialize();
const absolute=[];
assert.equal(decoder.video_open_ts_preview(damaged.length),0);
try {
    let next;
    while ((next=decoder.video_next())>0) absolute.push(decoder.video_time_us());
    assert.equal(next,0);
} finally { decoder.video_close(); }
const times=packets.map(p=>Number(p.pts)).sort((a,b)=>a-b);
assert.deepEqual(absolute,times.map(pts=>Math.round(pts*100/9)));
const eventPTS=Number(packets[key+1].pts);
const timeUs=pts=>Math.round((pts-firstPTS)*100/9);

class Element {
    children=[];
    dataset={};
    style={};
    attributes={};
    value='';
    width=960;
    clientWidth=960;
    scrollHeight=0;
    clientHeight=0;
    get valueAsNumber(){return Number(this.value);}
    get firstChild(){return this.children[0];}
    get options(){return this.children;}
    get length(){return this.children.length;}
    append(...nodes){this.children.push(...nodes);}
    add(node){this.append(node);}
    replaceChildren(...nodes){this.children=nodes;}
    after(){}
    querySelector(){return new Element();}
    contains(){return false;}
    setAttribute(key,value){this.attributes[key]=value;}
    removeAttribute(key){delete this.attributes[key];}
    toggleAttribute(){}
    getContext(){return {clearRect(){},fillRect(){},strokeRect(){},fillText(){}};}
}
const elements=new Map();
function el(id) {
    if (!elements.has(id)) elements.set(id,new Element());
    return elements.get(id);
}
globalThis.document={getElementById:id=>id==='ts-arrival-file'?null:el(id),
    createElement:()=>new Element(),createTextNode:text=>text,addEventListener(){}};
globalThis.Option=class { constructor(text,value){this.text=text;this.value=value;} };
globalThis.fetch=async url=>{
    const core=new URL('../../lab/videobench/caption-core.wasm',import.meta.url);
    assert.equal(url.origin,core.origin);
    assert.equal(url.pathname,core.pathname);
    return new Response(readFileSync(core));
};
globalThis.self={};
await import('../../lab/videobench/text-worker.js');
const readText=self.onmessage;
let pending;
globalThis.Worker=class {
    postMessage(data) {
        self.postMessage=reply=>{
            assert.equal(reply.error,undefined);
            this.onmessage({data:reply});
        };
        pending=readText({data});
    }
    terminate(){}
};

const meter=mountPacketMonitor(null);
await meter.scan('b',file);
const source=meter.textSource('b');
assert.deepEqual(source.choices.map(c=>[c.program,c.pid,c.type,c.changed]),[[202,pid,27,false]]);
assert.match(el('ts-detail').textContent,/1 signalled discontinuities/);

const bench=readFileSync(new URL('../../lab/videobench/bench.js',import.meta.url),'utf8');
const sequences=[[],absolute.map(us=>({timeUs:us-absolute[0]}))];
const pairs=times.map((_,candidate)=>({candidate}));
let selected, target;
const seek=runInNewContext(bench.slice(bench.indexOf('function seekTime('),
    bench.indexOf('// The monitor owns one copy'))+'\nseekTime',{
    result:{sequences,pairs},player:{stop(){}},visit(index){
        selected=index;
        view.track(null,sequences[1][index].timeUs);
    }
});
const view=mountTapeText({stop(){},seek(side,us){target=[side,us];return seek(side,us);}});
el('tape-text').open=el('text-transcript').open=true;
view.load('b',source,{follow:true});
view.select('b','202:512');
await pending;
assert.match(el('text-issues-b').textContent,/PID 512 · Transport interruption/);
for (const service of ['CC1','S1']) {
    const picker=el('text-service-b');
    assert(picker.options.some(o=>o.value===service),el('text-issues-b').textContent);
    picker.value=service;
    picker.onchange();
    view.track(null,1500000);
    assert.equal(el('text-cue-b').textContent,'FIRST FLASH');
    const row=el('text-lines').children.find(button=>button.children[1]==='Video discontinuity.');
    assert.equal(row?.dataset.side,'b');
    assert.equal(row.children[0].textContent,'B '+(timeUs(eventPTS)/1e6).toFixed(3)+' s');
    row.onclick();
    assert.deepEqual(target,[1,timeUs(eventPTS)]);
    assert.equal(times[selected],eventPTS);
    assert.equal(el('text-cue-b').textContent,'Video discontinuity.');
    assert.equal(row.attributes['aria-current'],'true');
    assert.equal(el('text-link').textContent,'Nearest picture · exact text time');
}
console.log('PASS CC1 and S1 discontinuity at packet '+at/packet+' → B picture '+selected+' · PTS '+eventPTS);
