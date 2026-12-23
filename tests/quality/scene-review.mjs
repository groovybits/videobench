// SPDX-License-Identifier: LGPL-2.1-or-later
// Generated RGBA previews only. No media decoder or network.
import assert from 'node:assert/strict';
import {mountPreview,previewScenes,previewSeries,previewThumbnails} from '../../lab/videobench/preview.js';

function picture(pixel) {
    const data = new Uint8ClampedArray(96*96*4);
    for (let y=0; y<96; ++y) for (let x=0; x<96; ++x) {
        const base = 24+(Math.floor(x/7)*71+Math.floor(y/7)*99)%208;
        const v = pixel(base,x,y);
        data.set([v,v,v,255],4*(96*y+x));
    }
    return {width:96,height:96,data};
}
const a = picture(v=>v), b = picture(v=>255-v), white = picture(()=>255);
const patch = picture((v,x,y)=>x>=64 && y>=64 ? 255-v : v);
const sample = (image,i)=>({timeUs:i*40000,image});
const cut = [a,a,b,b,b], flash = [a,a,white,a,a], held = cut.map(()=>a);
function comparison(left,right=[]) {
    return {sequences:[left.map(sample),right.map(sample)],
        pairs:right.map((_,i)=>({reference:i,candidate:i,mse:0})),
        partial:[false,false],skipped:[false,false],seek:false};
}
function review(result) {
    const {columns} = previewSeries(result);
    return previewScenes(columns,result.sequences).map(c=>[c.kind,c.decks,c.first]);
}
assert.deepEqual(review(comparison(cut)),[['cut','a',2]]);
assert.deepEqual(review(comparison([],[])),[]);
assert.deepEqual(review(comparison(flash)),[['flash','a',2]]);
assert.deepEqual(review(comparison(cut,cut)),[['cut','both',2]]);
assert.deepEqual(review(comparison(held,cut)),[['cut','b',2]]);
assert.deepEqual(review(comparison(cut,flash)),[['cut','a',2],['flash','b',2]]);
assert.deepEqual(review(comparison([a,a,patch,patch,patch])),[]);
assert.deepEqual(review(comparison([a,a,b,a,a])),[]); // one-sample insert at similar luma
assert.deepEqual(review(comparison([a,a,white,b,b])),[]); // no return
assert.deepEqual(review(comparison([a,a,b])),[]); // no confirming picture
assert.deepEqual(review(comparison([a,a,a,a])),[]);

for (const scene of [cut,flash]) {
    for (const side of [0,1]) for (const index of [2,3]) {
        const gap = comparison(scene,scene);
        gap.sequences[side][index].interrupted = true;
        assert.deepEqual(review(gap),[]);
        const clock = comparison(scene,scene);
        for (const row of clock.sequences[side].slice(index)) row.timeUs += 200000;
        assert.deepEqual(review(clock),[]);
    }
    const missed = comparison(scene,scene);
    missed.pairs.splice(2,1);
    assert.deepEqual(review(missed),[]);
}

const result = comparison(cut, flash);
const before = structuredClone(result.pairs);
const [header,...rows] = mountPreview(null).exportRows(result);
const index = header.split(',').indexOf('preview_scene_cue');
assert(index > 0);
assert.deepEqual(rows.map(r=>r.split(',')[index]),['','','cut','','','','','flash','','']);
assert.deepEqual(result.pairs,before);
console.log('Preview scene cues passed paired and single sources, flash return, cuts, local edits, gaps and CSV.');

// Deck clocks remain independent. Use actual times after the chosen start,
// skip holes, and prefer a navigable pair to an unpaired lead-in.
const col = (t,pair) => ({a:{timeUs:t},pair});
const moments = [col(2000000),col(2150000,0),col(11999999,1),col(12000123,2),
    col(32670000),col(43500000,3),{b:{timeUs:75000500},independent:true}];
assert.deepEqual(previewThumbnails(moments,'a',2000000),[1,3,4,5]);
assert.deepEqual(previewThumbnails(moments,'a',12000124),[4,5]);
assert.deepEqual(previewThumbnails(moments,'b'),[6]);
assert.deepEqual(previewThumbnails([],'b'),[]);
const sparse = [0,10000000,10000001,600000000000].map(t=>({a:{timeUs:t},independent:true}));
assert.deepEqual(previewThumbnails(sparse,'a'),[0,1,3]);
console.log('Filmstrip selection passed trim offsets, independent clocks, unpaired and sparse previews.');
