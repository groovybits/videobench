import assert from 'node:assert/strict';
import {estimateDrift,videoOffsets,rehearseHandoff} from '../../lab/videobench/sync.js';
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
// The first two minutes have no drift. A delayed tail beyond that point
// must appear in the same graph as earlier measurements.
const longPoints=Array.from({length:125*25},(_,pair)=>({pair,elapsed:40*pair,video:5000}));
const longA=Array.from({length:125*200},(_,i)=>a[i%a.length]);
const longB=longA.map((v,i)=>i>=120*200?longA[i-16]:v);
const measured=valid(drift(longB,longA,longPoints));
assert(measured.length>485);
assert.equal(measured[0].drift,0);
assert(measured.at(-1).time>124000);
assert.equal(measured.at(-1).drift,80);
console.log('PASS offset sign, unequal cues, stable delay, positive/negative changes, gaps, silence, repetition and unrelated sound.');

// A generated moving pattern with nine leading pictures on B at 30 fps.
const image=k=>{
    const data=new Uint8ClampedArray(32*32*4);
    for(let i=0;i<1024;i++) data.set([((i+k)%32<12)?255:0,i%255,50,255],i*4);
    return {width:32,height:32,data};
};
const frames=Array.from({length:120},(_,i)=>image(i));
function recording({reverse=false,delay=9}={}) {
    const samples=pad=>Array.from({length:120+pad},(_,i)=>({
        timeUs:Math.round(i*1e6/30),image:frames[Math.max(0,i-pad)]
    }));
    const pad=reverse?[delay,0]:[0,delay];
    return {starts:{a:0,b:0},sequences:pad.map(samples),
        pairs:frames.map((_,i)=>({reference:i+pad[0],candidate:i+pad[1],distance:0,mse:0}))};
}
const advice=(r,sound=null)=>rehearseHandoff(r,videoOffsets(r),{commonClock:true,sound});
const original=recording(), before=structuredClone(original.pairs);
const unconfirmed=rehearseHandoff(original,videoOffsets(original));
assert.equal(unconfirmed.offset,300);
assert.equal(unconfirmed.hold,undefined);
for(const reverse of [false,true]){
    const plan=advice(recording({reverse}));
    assert.equal(plan.hold,reverse?'B':'A');
    assert.equal(plan.offset,reverse?-300:300);
    assert(Math.abs(plan.frames-9)<.001);
}
assert.equal(advice(recording({delay:0})).hold,null);
for(const limited of [{seek:true},{partial:[false,true]},{skipped:[true,false]},{metadata:[{overview:true}]}])
    assert.equal(advice({...original,...limited}).hold,undefined);
const hole=recording();
hole.pairs.splice(110,1);
assert.match(advice(hole).reason,/gap/);
const earlier=recording();
earlier.pairs.splice(30,1);
assert.equal(advice(earlier).hold,'A');
assert.match(advice({...original,pairs:original.pairs.slice(0,-1)}).reason,/Unpaired/);
const frozen=recording();
for(const row of frozen.sequences[1].slice(-12))row.image=frames.at(-1);
assert.match(advice(frozen).reason,/picture change on B/);
const varying=recording();
varying.sequences[0].at(-1).timeUs+=20000;
assert.match(advice(varying).reason,/timing varies/);
const sound=[3200,3450,3700].map(time=>({time,video:300,audio:300,drift:0}));
assert.equal(advice(original,sound).hold,'A');
assert.match(advice(original,sound.map(w=>({...w,audio:400}))).reason,/differ/);
assert.match(advice(original,[]).reason,/sound/);
assert.match(advice(original,sound.slice(0,2)).reason,/sound/);
assert.deepEqual(original.pairs,before);
console.log('PASS recorded handoff consent, 300 ms in both orders, fresh evidence, capture limits, stills and sound mismatch.');
