// SPDX-License-Identifier: LGPL-2.1-or-later
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { mkdir, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { setTimeout } from 'node:timers/promises';
import test from 'node:test';
import { cuePicture, mountTransport, parseTransport } from '../lab/videobench/transport.js';

const wrap=2**33;
const deck={program:7, frames:[
    [-3600,3,564,wrap-3600,null,'Packet'],
    [0,1,188,0,null,'Packet'],
    [3600,null,null,null,null,'NoPes']
]};
const cue=time=>[0,0,500,'TimeSignal',null,time,0,time,null,null];
assert.equal(cuePicture(deck,cue(wrap-3600)),0);
assert.equal(cuePicture(deck,cue(0)),1);
assert.equal(cuePicture(deck,cue(3600)),null);
assert.equal(cuePicture(deck,cue(1800)),null);
assert.equal(cuePicture(deck,cue(null)),null);
console.log('PASS cue picture requires exact packet-anchored PTS');

test('v1 cue rows lack evidence tying the cue PID to the picture program', ()=>{
    const body=Buffer.alloc(5*188);
    const row=[4,4,...cue(0).slice(2)];
    const reportDeck={...deck,pid:256,bytes:body.length,
        sha256:createHash('sha256').update(body).digest('hex'),
        transport:{pids:[[256,2,0,0,0],[257,2,0,0,0],[500,1,0,0,0]],
            events:[],tables:[],pcr:[],rates:[],window:null,cues:[row]}};
    // The same cue row and measured PTS validate for two different program
    // selections. Multiplex PID totals cannot establish cue ownership.
    const other={...reportDeck,program:9,pid:257,
        frames:deck.frames.map(([pts,packet,,pes,dts,anchor])=>{
            const position=packet===null?null:packet^1;
            return [pts,position,position===null?null:position*188,pes,dts,anchor];
        })};
    const report=parseTransport(JSON.stringify({
        format:'videobench.transport/1',decks:[reportDeck,other],pairs:[]
    }));
    assert.deepEqual(report.decks.map(d=>[d.program,d.pid,d.frames[1][3]]),[[7,256,0],[9,257,0]]);
    assert.deepEqual(report.decks.map(d=>d.transport.cues),[[row],[row]]);
});

// Generated PAT, PMT, timed splice_insert and three AVC access units.
function cueRecording() {
    const hex=s=>Buffer.from(s,'hex');
    function section(body) {
        let crc=-1;
        for (const byte of body) {
            crc^=byte<<24;
            for (let i=0;i<8;i++) crc=(crc<<1)^(crc<0?0x04c11db7:0);
        }
        return Buffer.concat([body,Buffer.from([crc>>>24,crc>>>16,crc>>>8,crc])]);
    }
    function packet(pid,cc,payload,psi=false) {
        const bytes=Buffer.alloc(188,255);
        bytes.set([0x47,0x40|(pid>>8),pid,(psi?0x10:0x30)|cc]);
        if (psi) {
            bytes[4]=0;
            bytes.set(section(payload),5);
        } else {
            bytes[4]=183-payload.length;
            bytes[5]=0;
            bytes.set(payload,188-payload.length);
        }
        return bytes;
    }
    const pictures=[0,3600,7200].map((pts,n)=>packet(256,n,Buffer.concat([
        hex('000001e00000808005'),Buffer.from([0x21,0,(pts>>14)|1,pts>>7,pts*2+1]),
        hex('0000000109f0'),
        hex(n===1?'000001060510000102030405060708090a0b0c0d0e0f80000001419aa9':
            n===2?'000001419aa9':'000000016764000bacd9430fb0110000030001000003003c0f14299600000168ebe3cb22c0000001658884')
    ])));
    return Buffer.concat([
        packet(0,0,hex('00b00d0001c100000007f000'),true),
        packet(4096,0,hex('02b01d0007c10000e100f0001be100f00086e1f4f006050443554549'),true),
        ...pictures,
        packet(500,0,hex('fc302000000000232800fff00f0500001f427fcffffffff8f8000101010000'),true)
    ]);
}

test('cue and SEI jumps stay with their transport report selection', async t=>{
    // Run the real report handlers with in-memory pickers and a minimal DOM.
    const paints=[];
    class Element {
        children=[];
        files=[];
        value='';
        selectedIndex=0;
        style={setProperty(){}};
        classList={toggle(){},add(){}};
        get valueAsNumber() { return Number(this.value); }
        get length() { return this.children.length; }
        stepUp() { this.value=Math.min(this.valueAsNumber+1,this.max); }
        append(...nodes) { this.children.push(...nodes); }
        prepend(...nodes) { this.children.unshift(...nodes); }
        before(...nodes) { this.append(...nodes); }
        replaceChildren() { this.children=[]; this.value=''; }
        add(option) { if (!this.length) this.value=option.value; this.append(option); }
        setAttribute(key,value) { this[key]=value; }
        getAttribute(key) { return this[key]; }
        addEventListener() {}
        querySelector(selector) { return selector==='canvas' ? null : this.heading??=new Element(); }
        querySelectorAll() { return []; }
        getContext() { return {fillRect(){},getImageData(){},putImageData(){},
            drawImage:frame=>paints.push(frame.timestamp)}; }
    }
    const nodes=new Map();
    function el(id) {
        if (!nodes.has(id)) nodes.set(id,new Element());
        return nodes.get(id);
    }
    const previous={document:globalThis.document,Option:globalThis.Option};
    globalThis.document={getElementById:id=>el(id.slice(3)),createElement:()=>new Element(),
        createDocumentFragment:()=>new Element()};
    globalThis.Option=class { constructor(label,value) { this.value=value; } };
    t.after(()=>{
        for (const [key,value] of Object.entries(previous)) {
            if (value===undefined) delete globalThis[key];
            else globalThis[key]=value;
        }
    });

    const candidate=cueRecording();
    const reference=Buffer.from(candidate);
    reference.fill(255,5*188);
    reference.set([0x47,0x1f,0xff,0x10],5*188);
    const bytes=[reference,candidate,Buffer.alloc(6*188,2)];
    const files=bytes.map(body=>new File([body],'recording.ts'));
    const decks=bytes.map(body=>({sha256:createHash('sha256').update(body).digest('hex'),bytes:body.length,
        program:7,pid:256,frames:[0,1,2].map(p=>[p*3600,p+2,(p+2)*188,p*3600,null,'Packet']),
        transport:{pids:[[0,1,0,0,0],[256,3,0,0,0],[500,1,0,0,0],[4096,1,0,0,0]],events:[],tables:[],pcr:[],rates:[],window:null}}));
    decks[0].transport.pids=[[0,1,0,0,0],[256,3,0,0,0],[4096,1,0,0,0],[8191,1,0,0,0]];
    decks[1].transport.cues=[
        [5,5,500,'Out',8002,wrap-1800,9000,7200,null,null],
        [5,5,500,'ImmediateOut',8002,null,0,null,null,null],
        [5,5,500,'Out',8002,7201,0,7201,null,null]
    ];
    decks[1].transport.cue_errors=[[5,5,500,'crc']];
    decks[1].sei=[[1,3,729,3,3600,'Avc',5,16,'Unregistered']];
    const pairs=[[0,0],[1,2]];
    const wrongProgram={...decks[1],program:9};
    // B picture 0 really has PTS 0 and is paired. Only the claimed cue time changes.
    const [scheduled,...otherCues]=decks[1].transport.cues;
    const wrongTime={...decks[1],transport:{...decks[1].transport,cues:[
        [...scheduled.slice(0,5),wrap-9000,9000,0,...scheduled.slice(8)],...otherCues
    ]}};
    const reportJSON=(b,pairs)=>JSON.stringify({format:'videobench.transport/1',decks:[decks[0],b],pairs});
    const mount=mountTransport(()=>{});
    async function read(b,pairs) {
        el('file').files=[new File([reportJSON(b,pairs)],'report.json')];
        el('file').onchange();
        await waitForStatus(/Report only/);
        assert.equal(mount.summary()?.count,2);
    }
    async function waitForStatus(pattern) {
        for (let i=0;i<100 && !pattern.test(el('status').textContent);i++) await setTimeout(10);
        assert.match(el('status').textContent,pattern);
    }
    function find(node,prefix) {
        if (node.textContent?.startsWith(prefix)) return node;
        return node.children.map(child=>find(child,prefix)).find(Boolean);
    }

    async function verify(inputs=files) {
        el('a').files=[inputs[0]];
        el('b').files=[inputs[1]];
        el('b').onchange();
        await waitForStatus(/Both recordings match/);
    }
    await read(decks[1],pairs);
    assert.equal(find(el('counters'),'Cue and picture program evidence unavailable').disabled,true);
    await verify();
    assert.equal(mount.summary()?.verified,true);
    const counters=el('counters');
    assert.ok(find(counters,'1/2 · Event 8002'));
    const go=find(counters,'Go to picture 2 · Program 7 · Exact PTS 7200');
    assert.equal(go.disabled,false);
    const jumpCue=go.onclick;
    const jumpSei=find(el('counters'),'Next picture with SEI').onclick;
    jumpSei();
    assert.equal(el('deck-0').heading.textContent,'A · Unpaired');
    assert.equal(el('label').textContent,'Picture B 1');
    jumpCue();
    assert.equal(el('label').textContent,'Pair 2 of 2');
    assert.equal(el('position').valueAsNumber,1);
    assert.equal(el('deck-1').heading.textContent,'B · Picture 2');

    const nextRecord=find(counters,'Next record');
    nextRecord.onclick();
    assert.equal(go.textContent,'No scheduled cue time');
    assert.equal(go.disabled,true);
    assert.equal(go.onclick,null);
    nextRecord.onclick();
    assert.equal(go.textContent,'No picture with exact cue PTS');
    assert.equal(go.disabled,true);
    assert.equal(go.onclick,null);
    find(counters,'▶').onclick();
    assert.ok(find(counters,'2/2 · Section error'));
    assert.ok(find(counters,'CRC mismatch'));
    const corrupt=find(counters,'Section error · no cue time');
    assert.equal(corrupt.disabled,true);
    assert.equal(corrupt.onclick,null);

    el('mode').onchange();
    el('b').files=[files[2]];
    jumpCue();
    assert.equal(el('label').textContent,'Pair 1 of 2');
    el('b').onchange();
    await waitForStatus(/Recording B does not match/);
    jumpCue();
    assert.equal(el('label').textContent,'Pair 1 of 2');
    jumpSei();
    assert.equal(el('label').textContent,'Pair 1 of 2');

    for (const [control,pts] of [[wrongProgram,7200],[wrongTime,0]]) {
        assert.equal(cuePicture(control,control.transport.cues[0]),pts===0?0:2);
        await read(control,pairs);
        await verify();
        // Start away from either claimed target so a mistaken jump is visible.
        const start=pts===0?1:0;
        el('position').value=String(start);
        el('position').oninput();
        const refused=find(el('counters'),'Cue and picture program evidence unavailable');
        assert.equal(refused.disabled,true);
        assert.equal(refused.onclick,null);
        assert.ok(find(el('counters'),'Out · PTS '+pts));
        assert.equal(el('position').valueAsNumber,start);
        assert.equal(el('label').textContent,'Pair '+(start+1)+' of 2');
    }
    jumpCue();
    assert.equal(el('label').textContent,'Pair 2 of 2');

    await read(decks[2],[[0,0],[2,1]]);
    jumpCue();
    jumpSei();
    assert.equal(el('deck-1').heading.textContent,'B · Picture 0');

    const decodes=[];
    const videoGlobals={VideoDecoder:globalThis.VideoDecoder,EncodedVideoChunk:globalThis.EncodedVideoChunk};
    t.after(()=>{
        for (const [key,value] of Object.entries(videoGlobals)) {
            if (value===undefined) delete globalThis[key];
            else globalThis[key]=value;
        }
    });
    globalThis.EncodedVideoChunk=class { constructor({timestamp}) { this.timestamp=timestamp; } };
    globalThis.VideoDecoder=class {
        chunks=[];
        constructor({output}) { this.output=output; }
        configure(config) { this.config=config; }
        decode(chunk) { this.chunks.push(chunk); }
        flush() {
            return new Promise(resolve=>decodes.push(()=>{
                const {codedWidth:width,codedHeight:height}=this.config;
                for (const {timestamp} of this.chunks) this.output({timestamp,
                    codedWidth:width,codedHeight:height,displayWidth:width,displayHeight:height,
                    visibleRect:{x:0,y:0,width,height},clone(){return this;},close(){}});
                resolve();
            }));
        }
        close() {}
    };
    const captioned=decks.slice(0,2).map(deck=>({...deck,
        captions:{format:'cea608/1',changes:[[0,1,[[0,0,0,'Generated caption']]]],parity_errors:0,unresolved:0}}));
    async function openPair(pair,inputs) {
        const json=JSON.stringify({format:'videobench.transport/1',decks:pair,pairs:[[0,0],[2,2]]});
        el('file').files=[new File([json],'report.json')];
        el('file').onchange();
        await waitForStatus(/Report only/);
        await verify(inputs);
    }
    for (const [index,side] of ['a','b'].entries()) {
        await openPair(captioned,files);
        const captions=el('counters').children.find(node=>node.id==='ts-captions');
        captions.open=true;
        captions.children.find(node=>node.id==='ts-cc-overlay').onclick();
        const oldJump=el('stats-'+index).children.find(node=>
            node['aria-label']===side.toUpperCase()+' · Jump by packet to a located picture').onkeydown;
        const end={key:'End',preventDefault(){}};
        oldJump(end);
        assert.equal(el('label').textContent,'Pair 2 of 2');
        for (let i=0;i<100 && decodes.length<2;i++) await setTimeout(10);
        assert.equal(decodes.length,2,'Both packet pictures must be waiting for decode');

        // Replace the tape through its picker with different bytes under the same name.
        const replacement=Buffer.from(bytes[index]);
        replacement[187]^=1;
        const inputs=files.slice(0,2);
        inputs[index]=new File([replacement],files[index].name);
        el(side).files=[inputs[index]];
        el(side).onchange();
        await waitForStatus(/Recording [AB] does not match/);
        const pair=captioned.slice();
        pair[index]={...pair[index],sha256:createHash('sha256').update(replacement).digest('hex')};
        await openPair(pair,inputs);
        assert.equal(el('label').textContent,'Pair 1 of 2');
        for (const finish of decodes.splice(0)) finish();
        await setTimeout(0);
        assert.equal(el('label').textContent,'Pair 1 of 2');
        assert.deepEqual(paints,[],'Late AVC output must not paint after replacing '+side.toUpperCase());
        oldJump(end);
        assert.equal(el('label').textContent,'Pair 1 of 2');
        assert.equal(el('position').valueAsNumber,0);
    }

    const output=process.env.VIDEOBENCH_CUE_FIXTURES;
    if (output) {
        await mkdir(output);
        for (const [name,body] of [
            ['reference.ts',reference],['candidate.ts',candidate],
            ['cue.json',reportJSON(decks[1],pairs)],
            ['wrong-program.json',reportJSON(wrongProgram,pairs)],
            ['wrong-time.json',reportJSON(wrongTime,pairs)]
        ]) await writeFile(join(output,name),body,{flag:'wx'});
    }
});
