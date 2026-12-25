// Inspect the saved graphs offline, including the actual canvas path breaks.
import assert from 'node:assert/strict';
import {savedPreview} from '../../lab/videobench/ratings.js';

class Element {
    children=[];
    style={setProperty(){}};
    path=[];
    append(child) { this.children.push(child); }
    replaceChildren() { this.children=[]; }
    setAttribute(name,value) { this[name]=value; }
    addEventListener(name,listener) { this[name]=listener; }
    getContext() { return this; }
    beginPath() {}
    fillRect(...args) { assert.ok(args.every(Number.isFinite)); }
    moveTo(x,y) { this.path.push(['move',x,y]); }
    lineTo(x,y) { this.path.push(['line',x,y]); }
    stroke() {}
    all() { return [this,...this.children.flatMap(child=>child.all())]; }
}
globalThis.document={createElement:()=>new Element()};
function render(audio) {
    const host=new Element();
    const settings={audio,preview:{pairs:[[0,0],[1,1]],timesUs:[[0,40000],[0,40000]]},
        readings:[[2,0.12345],[3,0.56789]],selection:{previewPair:1}};
    const copy=structuredClone(settings);
    savedPreview(host,settings,i=>assert.equal(i,1));
    assert.deepEqual(settings,copy);
    const nodes=host.all();
    const text=nodes.map(n=>n.textContent).join(' ');
    const slider=name=>nodes.find(n=>n['aria-label']===name);
    const charts=cls=>nodes.filter(n=>n.className===cls);
    return {text,slider,charts,nodes};
}
const silent=[0,0,0];
const a={sampleRate:8000,frames:12000,binFrames:8000,channels:[
    [[-.5,.5,.5],silent],[silent,silent]
]};
const b={sampleRate:8000,frames:8000,binFrames:8000,channels:[[silent]]};
const page=render({decks:[a,b],driftUs:[0,12345,null,-7001,null,1]});
assert.equal(page.charts('saved-wave').length,2);
assert.match(page.text,/A · 1.500 s · 2 ch · Peak -6.0 dBFS · RMS -10.8 dBFS/);
assert.match(page.text,/B · 1.000 s · 1 ch · Peak −∞ dBFS · RMS −∞ dBFS/);
assert.match(page.text,/\+12.345 ms at A \+0.450 s · 4 of 6/);
const [drift]=page.charts('saved-drift');
assert.equal(drift.role,'img');
assert.deepEqual(drift.path.map(([op])=>op),['move','line','move','move']);
assert.ok(drift.path[1][2]<drift.path[0][2] && drift.path[2][2]>drift.path[0][2]);
const timing=page.slider('A/V drift');
for (const [index,expected] of [[3,'A +0.700 s · Gap · No estimate'],
    [4,'A +0.950 s · -7.001 ms'],[6,'A +1.450 s · +0.001 ms']]) {
    timing.value=String(index);
    timing.oninput();
    assert.equal(timing['aria-valuetext'],expected);
}
const levels=page.slider('A levels');
levels.value='2';
levels.oninput();
assert.match(levels['aria-valuetext'],/1.000 s–1.500 s .*Ch 1.*Ch 2/);
assert.equal(page.slider('Saved preview pair')['aria-valuetext'],'Pair 2, hash distance 3, RGB MSE 0.57');
page.nodes.find(n=>n.textContent==='View saved pair').click();
assert.equal(render().charts('saved-audio').length,0);
for (const driftUs of [[],[null,null]]) {
    const missing=render({decks:[null,b],driftUs});
    assert.match(missing.text,/A · No saved levels/);
    assert.match(missing.text,/No reliable drift estimate saved/);
    assert.equal(missing.charts('saved-drift').length,0);
}
const long=render({decks:[a,b],driftUs:Array(21000).fill(0)});
assert.equal(long.slider('A/V drift').max,'21000');
assert.ok(long.nodes.length<100);
assert.match(long.text,/Largest change 0.000 ms/);
console.log('PASS saved audio, weighted RMS, silence, signed drift, gaps, numeric access and independent pair selection.');
