// SPDX-License-Identifier: LGPL-2.1-or-later
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { setTimeout } from 'node:timers/promises';
import test from 'node:test';
import { cuePicture, mountTransport } from '../lab/videobench/transport.js';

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

test('cue and SEI jumps stay with their transport report selection', async t=>{
    // Run the real report handlers with in-memory pickers and a minimal DOM.
    class Element {
        children=[];
        files=[];
        value='';
        selectedIndex=0;
        get valueAsNumber() { return Number(this.value); }
        get length() { return this.children.length; }
        append(...nodes) { this.children.push(...nodes); }
        before(...nodes) { this.append(...nodes); }
        replaceChildren() { this.children=[]; this.value=''; }
        add(option) { if (!this.length) this.value=option.value; this.append(option); }
        setAttribute() {}
        addEventListener() {}
        querySelector() { return this.heading??=new Element(); }
        querySelectorAll() { return []; }
        getContext() { return {fillRect(){},getImageData(){},putImageData(){}}; }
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

    const bytes=[0,1,2].map(n=>Buffer.alloc(4*188,n));
    const files=bytes.map(body=>new File([body],'recording.ts'));
    const decks=bytes.map(body=>({sha256:createHash('sha256').update(body).digest('hex'),bytes:body.length,
        program:7,pid:256,frames:[0,1,2].map(p=>[p*3600,p,p*188,p*3600,null,'Packet']),
        transport:{pids:[[256,3,0,0,0],[500,1,0,0,0]],events:[],tables:[],pcr:[],rates:[],window:null}}));
    decks[1].transport.cues=[[3,3,...cue(7200).slice(2)]];
    decks[1].sei=[[1,1,192,1,3600,'Avc',5,16,'Unregistered']];
    const mount=mountTransport(()=>{});
    async function read(b,pairs) {
        el('file').files=[new File([JSON.stringify({format:'videobench.transport/1',decks:[decks[0],b],pairs})],'report.json')];
        el('file').onchange();
        await waitForStatus(/Report only/);
        assert.equal(mount.summary()?.count,2);
    }
    async function waitForStatus(pattern) {
        for (let i=0;i<100 && !pattern.test(el('status').textContent);i++) await setTimeout(10);
        assert.match(el('status').textContent,pattern);
    }
    function find(node,prefix) {
        if (node.textContent?.startsWith(prefix) && node.onclick) return node;
        return node.children.map(child=>find(child,prefix)).find(Boolean);
    }

    await read(decks[1],[[0,0],[1,2]]);
    el('a').files=[files[0]];
    el('b').files=[files[1]];
    el('b').onchange();
    await waitForStatus(/Both recordings match/);
    assert.equal(mount.summary()?.verified,true);
    const jumpCue=find(el('counters'),'Go to picture 2').onclick;
    const jumpSei=find(el('counters'),'Next picture with SEI').onclick;
    jumpSei();
    assert.equal(el('deck-0').heading.textContent,'A · Unpaired');
    assert.equal(el('label').textContent,'Picture B 1');
    jumpCue();
    assert.equal(el('label').textContent,'Pair 2 of 2');
    assert.equal(el('deck-1').heading.textContent,'B · Picture 2');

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

    await read(decks[2],[[0,0],[2,1]]);
    jumpCue();
    jumpSei();
    assert.equal(el('deck-1').heading.textContent,'B · Picture 0');
});
