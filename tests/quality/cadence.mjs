// SPDX-License-Identifier: LGPL-2.1-or-later
import assert from 'node:assert/strict';
import {cadenceReport, cadenceRows, nativeCadence, mountCadence} from '../../lab/videobench/cadence.js';

const frames = (hz, count, id=i=>i, start=0) => Array.from({length:count}, (_,i) => ({
    timeUs:start+Math.round(i*1e6/hz),
    image:{width:1,height:1,data:new Uint8ClampedArray([id(i),20,30,255])},
}));
const pair = (reference,candidate=reference) => ({reference,candidate});
const pairs = count => Array.from({length:count},(_,i)=>pair(i));
const a = frames(24,25,undefined,1500000);
const b = frames(30,31,i=>Math.floor(i*4/5),7100000);
const anchors = a.map((_,i)=>pair(i,Math.ceil(i*5/4)));
const up = {sequences:[a,b], pairs:anchors};
const report = cadenceReport(up);
assert.equal(report.clocks[0].hz,24);
assert.equal(report.clocks[1].hz,30);
assert.match(report.comparison,/Possible rate conversion · 4 A : 5 B/);
assert.equal(report.ranges.length,6);
assert.equal(report.columns.filter(c=>c.state==='repeat').length,6);
assert.equal(report.columns[1].neighbor,0);
assert.deepEqual(report.columns[1].samples,[null,1]);
assert.deepEqual(report.matched,anchors.map(p=>p.candidate));
const down = cadenceReport({sequences:[frames(30,31),a],
    pairs:anchors.map(p=>pair(p.candidate,p.reference))});
assert.match(down.comparison,/5 A : 4 B/);
assert.equal(down.columns.filter(c=>c.state==='drop').length,6);
const extra = cadenceReport({...up,sequences:[a,frames(30,31)]});
assert.equal(extra.columns.filter(c=>c.state==='insert').length,6);

const rows = cadenceRows(report,up).map(line=>line.split(','));
assert.equal(rows.length,32);
assert(rows.every(line=>line.length===rows[0].length));
const field = (i,k)=>rows[i][rows[0].indexOf(k)];
assert.equal(field(1,'a_time_us'),'1500000');
assert.equal(field(2,'b_time_us'),'7133333');
assert.equal(field(2,'a_sample'),'');
assert.equal(field(2,'pair_before'),'1');
assert.equal(field(2,'pair_after'),'2');
assert.equal(field(2,'repeat_neighbor'),'1');

// A single skip with a closed clock gap is not a frame-rate conversion.
const cut = {sequences:[frames(8,24),frames(8,23)],pairs:pairs(23).map((_,i)=>pair(i<9 ? i:i+1,i))};
const demo = cadenceReport(cut);
assert.match(demo.comparison,/Similar rates/);
assert.equal(demo.columns[9].state,'drop');
assert.deepEqual(demo.columns[9].samples,[9,null]);
assert.deepEqual(demo.ranges[0].counts,[1,0]);

// Preserve leading and trailing samples and keep unequal bilateral holes
// separate. An exact duplicate on an unanchored edge is still ambiguous.
const mixed = {sequences:[frames(30,11,()=>10),frames(30,8,()=>10)],
    pairs:[pair(1,0),pair(5,2),pair(6,3),pair(9,4)]};
const m = cadenceReport(mixed);
assert.deepEqual(m.ranges.map(r=>r.counts),[[1,0],[3,1],[2,0],[1,3]]);
assert.deepEqual(m.ranges.map(r=>r.reason),['edge','both','','edge']);
assert.deepEqual(m.columns.map(c=>c.state).filter(x=>x==='unknown').length,9);
for (const k of [0,1]) {
    assert.deepEqual(m.columns.map(c=>c.samples[k]).filter(i=>i!=null),mixed.sequences[k].map((_,i)=>i));
}
assert(m.columns.every(c=>c.state==='pair' || c.samples.includes(null)));
assert.equal(m.ranges[0].before,null);
assert.equal(m.ranges.at(-1).after,null);
const one = cadenceReport({sequences:[a,b],pairs:[pair(2,3)]});
assert(one.columns.every(c=>['pair','unknown'].includes(c.state)));

for (const override of [{seek:true}, {skipped:[true,false]}, {partial:[false,true]},
    {sequences:[a,b.map((s,i)=>i===4?{...s,interrupted:true}:s)]}]) {
    const r = cadenceReport({...up,...override});
    assert.equal(r.limited,true);
    assert.match(r.comparison,/Capture limited/);
    assert(r.columns.every(c=>['pair','unknown'].includes(c.state)));
}
assert.match(cadenceReport({...up,truncated:[true,true]}).comparison,/Possible rate conversion/);
const variable = b.map((s,i)=>i>=10 ? {...s,timeUs:s.timeUs+33333} : s);
const irregular = cadenceReport({...up,sequences:[a,variable]});
assert.equal(irregular.clocks[1].outliers,1);
assert.match(irregular.comparison,/Uneven spacing/);
assert(irregular.columns.every(c=>['pair','unknown'].includes(c.state)));
const speed = cadenceReport({sequences:[a,frames(30,25)], pairs:pairs(25)});
assert.match(speed.comparison,/Different pacing/);
const sparse = cadenceReport({...up,pairs:anchors.filter((_,i)=>!(i%3))});
assert.match(sparse.comparison,/Too few shared/);

const independent = {sequences:[a,b],pairs:[]};
for (const seq of [[a,b],[[],b],[a,[]]]) {
    const result = {...independent,sequences:seq};
    const c = cadenceReport(result);
    assert.equal(c.columns.length,0);
    assert.equal(c.ranges.length,0);
    assert.match(c.comparison,/Independent clocks/);
    const csv = cadenceRows(c,result);
    assert.equal(csv.length,seq[0].length+seq[1].length+1);
    assert(csv.slice(1).every(line=>line.startsWith(',solo,,,,')));
}
const decoded = seq=>({pts:seq.map(s=>s.timeUs/1000)});
assert.match(nativeCadence([decoded(a),decoded(b)]),/4 A : 5 B.*requires aligned pictures/);
assert.match(nativeCadence([decoded(a),decoded(variable)]),/irregular/);
assert.match(nativeCadence([decoded(a),{pts:[0,40,40]}]),/increasing PTS/);
assert.match(nativeCadence([decoded(a),decoded(frames(24000/1001,24))]),/within 1%/);
assert.equal(cadenceReport({sequences:[frames(60,240),frames(60,240)],pairs:[pair(0)]}).columns.length,479);

// Small DOM substitute exercises the no-canvas fallback and callback contract
// without using a browser, video files or a network.
class Element {
    children=[];
    style={setProperty(){}};
    constructor(tag) { this.tag=tag; }
    append(n) { this.children.push(n); }
    replaceChildren() { this.children=[]; }
    setAttribute(k,v) { this[k]=v; }
    getContext() { return null; }
    querySelectorAll(key) {
        return this.children.flatMap(n=>[...(n.tag===key || n.className===key?[n]:[]),...n.querySelectorAll(key)]);
    }
}
const original = globalThis.document;
try {
    globalThis.document={createElement:tag=>new Element(tag)};
    const root = new Element('section'), seeks = [];
    const find = key=>root.querySelectorAll('cd-'+key)[0];
    let saved, stops=0;
    const panel = mountCadence(root,{seek:i=>{seeks.push(i);panel.update(i);},
        stop:()=>stops++,saveRows:rows=>{saved=rows;}});
    panel.show(cut);
    panel.update(0);
    find('next').onclick();
    assert.equal(find('slider').value,'9');
    assert.match(find('index').textContent,/Possible B skip/);
    assert.equal(stops,1);
    assert.equal(seeks.length,0);
    find('after').onclick();
    assert.equal(seeks.at(-1),9);
    assert.equal(find('slider').value,'10');
    find('prev').onclick();
    find('before').onclick();
    assert.equal(seeks.at(-1),8);
    find('save').onclick();
    assert.equal(saved.length,25);
    panel.show(independent);
    independent.side=1;
    panel.update(27);
    assert.equal(find('slider').max,'30');
    assert.match(find('time').textContent,/B #28/);
    find('slider').value='4';
    find('slider').oninput();
    assert.equal(seeks.at(-1),4);
    panel.clear();
    panel.update(2);
    assert.equal(root.children.length,0);
} finally {
    if (original===undefined) delete globalThis.document;
    else globalThis.document=original;
}
console.log('Cadence checks passed conversions, repeated and missing samples, edge runs, timing limits, native clocks, independent decks, CSV and gap jumps.');
