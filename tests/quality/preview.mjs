// Generated, scaled RGB pictures. No video, DOM or package installation required.
import assert from 'node:assert/strict';
import {previewSeries} from '../../lab/videobench/preview.js';

const sample = (timeUs, r, g = r, b = r) => ({
  timeUs, image:{width:2,height:1,data:new Uint8ClampedArray([r,g,b,255,r,g,b,255])},
});
const first = [0,1,2,3,4,5,6,7].map(i => sample(i * 100000, 16));
first[6] = sample(800000,16);
first[7] = sample(900000,112);
const second = [sample(0,16),sample(100000,20,14,19),sample(300000,0)];
const {columns,matched} = previewSeries({sequences:[first,second],pairs:[
  {reference:0,candidate:0,mse:0}, {reference:2,candidate:1,mse:1},
]});
assert.deepEqual(matched,[0,2]);
assert.equal(columns.length,9);
assert.equal(columns[0].a.black,100);
assert.equal(columns[0].psnr,Infinity);
assert.equal(columns[0].a.step,null);
assert.equal(columns[1].pair,undefined);
assert.equal(columns[1].b,undefined);
assert.equal(columns[1].psnr,undefined);
assert.equal(columns[2].offset,-100);
assert.deepEqual(columns[2].shift,[4,-2,3]);
assert.equal(columns[2].b.black,0);
assert.equal(columns[2].b.irregular,true);
assert.equal(columns.at(-1).b.irregular,true);
assert(Math.abs(columns[2].psnr - 48.1308) < .0001);
assert.equal(columns[5].a.still,.5);
assert.equal(columns[6].a.step,300);
assert.equal(columns[6].a.irregular,true);
assert.equal(columns[6].a.still,0);
assert.equal(columns[7].a.still,0);
assert.equal(columns.at(-1).b.black,100);
const dark = [sample(0,0),sample(50000,1),sample(100000,12)];
const all = previewSeries({sequences:[dark,dark],pairs:[]});
assert.equal(all.columns.length,6);
assert.deepEqual(all.matched,[]);
assert.deepEqual(all.columns.slice(0,3).map(c => c.a.still), [0,.05,0]);
assert(all.columns.every(c => c.pair === undefined && !(c.a && c.b)));
const max = Array.from({length:240},(_,i) => sample(16667*i,i));
const large = previewSeries({sequences:[max,max],pairs:[]});
assert.equal(large.columns.length,480);
assert.equal(large.columns.at(-1).b.number,240);
console.log('Preview traces passed RGB, PSNR, offset, dark, still, cadence and missing-pair checks.');
