// SPDX-License-Identifier: LGPL-2.1-or-later
// Generated preview clocks only. Run with node tests/quality/blind.mjs.
import assert from 'node:assert/strict';
import {blindTimeline, blindSummary} from '../../lab/videobench/experiment.js';

import {reviewScenes} from '../../lab/videobench/ratings.js';

function browser(a,b,pairs) {
    return {
        format:'groovy-preview/1',
        columns:['A','B','A_us','B_us','distance','preview_rgb_mse'],
        samples:[a.length,b.length],sampleTimesUs:[a,b],
        pairs:pairs.map(([i,j,mse])=>[i,j,a[i],b[j],i===0?0:64,mse]),
        seek:false,identical:false,truncated:[true,true],skipped:[false,false],partial:[false,false],
        capture:[{retained:a.length},{retained:b.length}],notes:'untrusted reviewer note'
    };
}
function mac({sampleTimesUs,pairs,seek,truncated,skipped,partial}) {
    return {preview:{timesUs:sampleTimesUs,pairs:pairs.map(row=>row.slice(0,2)),
        seek,truncated,skipped,partial},readings:pairs.map(row=>row.slice(4))};
}

const first=browser([0,40000,80000,120000,160000],[0,44000,84000,124000,164000],
    [[0,0,0],[1,1,1000],[3,3,3.5],[4,4,65025]]);
const second=browser([0,40001,80000,120000,160000],[50000,90000,130000,170000],
    [[0,0,4],[1,1,2000],[2,2,3000],[3,3,8]]);
const expected=[
    {a:0,b:[0,50000],mse:[0,4],common:true},
    {a:40000,b:[44000,null],mse:[1000,null],common:false},
    {a:40001,b:[null,90000],mse:[null,2000],common:false},
    {a:80000,b:[null,130000],mse:[null,3000],common:false},
    {a:120000,b:[124000,170000],mse:[3.5,8],common:true},
    {a:160000,b:[164000,null],mse:[65025,null],common:false}
];
for (const outcomes of [[first,second],[mac(first),mac(second)],[first,mac(second)]]) {
    const before=structuredClone(outcomes);
    const timeline=blindTimeline(outcomes);
    assert.deepEqual(timeline,{rows:expected,warnings:false});
    assert.deepEqual(blindSummary(timeline.rows),[
        {matched:4,total:6,common:2,mse:1.75},{matched:4,total:6,common:2,mse:6}
    ]);
    assert.deepEqual(blindSummary(timeline.rows.slice(1,4)),[
        {matched:1,total:3,common:0,mse:null},{matched:2,total:3,common:0,mse:null}
    ]);
    assert.deepEqual(timeline.rows,expected);
    assert.deepEqual(outcomes,before);
}
const noMatch=browser([0,40000],[0],[]);
assert.deepEqual(blindSummary(blindTimeline([noMatch,mac(noMatch)]).rows),
    Array(2).fill({matched:0,total:2,common:0,mse:null}));
assert.deepEqual(blindSummary([]),Array(2).fill({matched:0,total:0,common:0,mse:null}));
assert(blindTimeline([{...first,seek:true},second]).warnings);
assert(blindTimeline([first,mac({...second,skipped:[true,false]})]).warnings);
assert(blindTimeline([{...first,capture:[{retained:5,dropped:1},{retained:5}]},second]).warnings);

for (const bad of [null,[],[first],new Array(2),[null,second],[first,second,null],
    [first,{}],[first,mac(browser([],[],[]))]]) assert.equal(blindTimeline(bad),null);
for (const change of [
    r=>r.columns.reverse(),r=>r.pairs[1][2]++,r=>r.pairs[1][3]++,r=>r.pairs[1][4]=65,
    r=>r.pairs[0][5]=NaN,r=>r.capture[1].retained--,r=>delete r.capture,r=>r.partial[0]=true,
    r=>r.sampleTimesUs[0][2]=40000,r=>r.sampleTimesUs[1][2]=Number.MAX_SAFE_INTEGER+1,
    r=>r.samples[0]=16001,r=>r.pairs[3]=r.pairs[2]
]) {
    const r=structuredClone(first);
    change(r);
    assert.equal(blindTimeline([r,second]),null);
}
for (const change of [
    r=>delete r.preview,r=>delete r.readings,r=>r.readings.pop(),r=>r.readings[1].pop(),
    r=>r.readings[0][1]=Infinity,r=>r.readings[1][1]=65026,r=>r.readings[2][0]=0.5,
    r=>r.preview.timesUs[0][0]=-1,r=>r.preview.timesUs[1][1]=0,r=>r.preview.timesUs[0].length=16001,
    r=>r.preview.pairs[2][0]=1,r=>r.preview.pairs[1][1]=0,r=>r.preview.pairs[1][0]=5,
    r=>r.preview.skipped=[false,1],r=>delete r.preview.seek,r=>r.preview.partial[1]=true
]) {
    const r=structuredClone(mac(first));
    change(r);
    assert.equal(blindTimeline([second,r]),null);
}
const scenes=reviewScenes(blindTimeline([first,second]).rows,new Set([40000,80000]));
assert.equal(scenes.length,3);
assert.equal(scenes[0].lastUs,0);
assert.equal(scenes[1].firstUs,40000);
assert.equal(scenes[2].firstUs,80000);
assert.deepEqual(reviewScenes([],new Set()),[]);
console.log('PASS blind review union, exact common clocks, gaps, warnings, browser and Mac readings, malformed inputs and scene summaries');
