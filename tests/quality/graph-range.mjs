// SPDX-License-Identifier: LGPL-2.1-or-later
import assert from 'node:assert/strict';
globalThis.ResizeObserver=class {};
const {graphRange,graphRangeRows,graphScenes,variantCurve}=await import('../../lab/videobench/console.js');
delete globalThis.ResizeObserver;

// Values exactly on limits count as inside. An interruption, a blank and a
// crossing from one side of the band to the other all split a run.
const rows=[0,0,10,15,20,null,19,25,30,-1].map((value,i)=>({timeUs:i*i*1000,value,gap:i===7}));
const result=graphRange(rows,0,9,1,15);
assert.deepEqual(result.percentiles, [ -1,15,30 ]);
assert.equal(result.n,9);
assert.equal(result.observedUs,48000);
assert.equal(result.outsideUs,16000);
assert.equal(result.outside,7);
assert.deepEqual(result.runs.map(r=>[r.start,r.end]),[[0,1],[4,4],[6,6],[7,8],[9,9]]);
assert.deepEqual(graphRange(rows,5,5).percentiles,[]);
assert.equal(graphRange(rows,6,6,0,2).outsideUs,0);
assert.deepEqual(graphRange(rows,2,4).percentiles,[10,15,20]);
const wave=graphRange([{min:-.8,value:.45,timeUs:0},{min:-.6,value:.2,timeUs:1800}],0,1,-.5,.5);
assert.deepEqual(wave.percentiles,[.6,.6,.8]);
assert.equal(wave.outsideUs,1800);

const points=[0,10,20,30,40].map((timeUs,i)=>({timeUs,value:i===1?null:5}));
assert.deepEqual(graphScenes(points,[{timeUs:13,cue:'cut'},{timeUs:20,cue:'flash'}],
    [{timeUs:5},{timeUs:37}]),[{start:1,end:1,number:1},{start:2,end:3,number:2}]);
assert.deepEqual(graphScenes(points,[],points),[]);
const slot={snapshot:{result:{
    sequences:[[0,10,21,30,40].map(timeUs=>({timeUs})),null],
    pairs:[0,1,2,3,4].map(i=>({reference:i,candidate:i,distance:i})),
}}};
const other=variantCurve({points,pairKey:'distance'},slot);
assert.equal(other.common,3);
assert.deepEqual(other.points.map(p=>p.value),[0,1,null,3,4]);
assert(other.points[3].gap);
assert(!other.points[4].gap);

const score={counts:[5,4],source_sha256:['same A','B1'],target:[640,360],assumed709:[false,false]};
const graph={score:{...score,source_sha256:['same A','B2']},
    data:{columns:['neg'],rows:[[0,0,1,95],[3,1,1,74],[4,3,1,85]]}};
const line={quality:true,points,scoreKey:'neg'};
const quality=variantCurve(line,{graph},score);
assert.deepEqual(quality.points.map(p=>p.value),[95,null,null,74,85]);
assert(quality.points[4].gap,'B-only missing row');
for (const change of [{source_sha256:['new A','B1']},{target:[320,180]},
    {signal:'hlg-code-values'},{kernel:'lanczos'},{counts:[4,4]},{assumed709:[true,false]}])
    assert.equal(variantCurve(line,{graph},{...score,...change}),undefined);
const exportRows=graphRangeRows({side:1,points:[
    {timeUs:5,value:0,min:-1},{timeUs:8,value:null},{timeUs:11,value:2},{timeUs:14,value:1,gap:true}
]}, {first:0,last:3,low:0,high:2});
assert.deepEqual(exportRows.slice(1),['B,1,5,0,-1,0,0,2,1','B,2,8,,,0,0,2,','B,3,11,2,,1,0,2,0','B,4,14,1,,1,0,2,0']);
const selected=graphRangeRows({side:0,points:rows},{first:2,last:6,low:10,high:20});
assert.deepEqual(selected.slice(1),[
    'A,3,4000,10,,0,10,20,0','A,4,9000,15,,0,10,20,0','A,5,16000,20,,0,10,20,0',
    'A,6,25000,,,0,10,20,','A,7,36000,19,,1,10,20,0'
]);
// Untyped labels, clock text and formula-like input must never become spreadsheet cells.
const untrusted={name:'=1+1',unit:'@SUM(1,2)',side:0,points:[
    {timeUs:1,value:-3.5,min:'-99\r\n=1+1'},{timeUs:'+123',value:'=1+1',min:'@x'}
]};
assert.deepEqual(graphRangeRows(untrusted,{first:0,last:1,low:-4,high:'=2'}).slice(1),[
    'A,1,1,-3.5,,0,-4,,0','A,2,,,,0,-4,,'
]);
for (const [first,last] of [['0',1],[0,2],[-1,0],[1,0],[0,0.5]])
    assert.throws(()=>graphRangeRows(untrusted,{first,last}),RangeError);
console.log('PASS range statistics, gaps, duration, clock joins, variant eligibility and numeric CSV selection.');
