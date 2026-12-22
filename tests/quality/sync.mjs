import assert from 'node:assert/strict';
import {estimateDrift,videoOffsets} from '../../lab/videobench/sync.js';
const starts={a:1000000,b:6000000};
const seq=start=>Array.from({length:100},(_,i)=>({timeUs:start+i*40000}));
const result={starts,sequences:[seq(starts.a),seq(starts.b)],
    pairs:Array.from({length:100},(_,i)=>({reference:i,candidate:i}))};
const points=videoOffsets(result);
assert.equal(points[2].video,5000);
assert.equal(points[2].elapsed,80);
function noise(seed) {
    return Array.from({length:800},()=>((seed=Math.imul(1664525,seed)+1013904223|0)>>>0)/4294967296);
}
const a=noise(38);
const delayed=(i,n)=>a[i-n]??0;
const drift=(b,left=a,p=points)=>estimateDrift(p,[left,b].map(syncEnvelope=>({syncEnvelope,syncStepMs:5})),starts);
const valid=rows=>rows.filter(r=>r.drift!==null);
for (const n of [-12,0,16]) {
    const rows=valid(drift(a.map((_,i)=>delayed(i,n)*.8)));
    assert(rows.length>=13);
    assert(rows.every(r=>r.drift===0 && r.audio===5000+n*5 && r.r>.99));
}
for(const d of [-10,12]) {
    const rows=valid(drift(a.map((_,i)=>delayed(i,i<400?0:d))));
    assert.equal(rows.at(-1).drift,d*5);
    assert.equal(rows[0].drift,0);
}
for(const other of [noise(78),a.map(()=>0),a.map((_,i)=>i%10*.1)]) {
    assert.equal(valid(drift(other)).length,0);
    if(other[0]===0) assert.equal(valid(drift(other,other)).length,0);
}
const cut=videoOffsets({...result,pairs:result.pairs.filter(p=>p.reference!==48)});
assert(cut[48].gap);
assert(drift(a,a,cut).some(w=>w.time>1750 && w.time<2150 && w.drift===null));
assert.equal(valid(drift(a,a,[])).length,0);
console.log('PASS offset sign, unequal cues, stable delay, positive/negative changes, gaps, silence, repetition and unrelated sound.');
