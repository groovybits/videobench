// Generated, scaled RGB pictures. No video, DOM or package installation required.
import assert from 'node:assert/strict';
import {mountPreview, prepareActivity, previewSeries} from '../../lab/videobench/preview.js';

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
assert.equal(columns[6].a.delta,null);
assert.equal(columns[7].a.delta,96);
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
// One black and one white pixel, followed by a saturated red, uniform whites
// on either side of the near-white cutoff and a capture gap.
const split = sample(0,0);
split.image.data.set([255,255,255],4);
const colors = [split, sample(50000,255,0,0), sample(100000,239), sample(150000,238),
  {...sample(200000, 0), interrupted:true}];
const result = {sequences:[[],colors], pairs:[], seek:false, partial:[false,false], skipped:[false,false]};
await prepareActivity(result.sequences, new AbortController().signal);
const [bw,red,white,gray,gap] = previewSeries(result).columns.map(c => c.b);
assert.equal(bw.black,50);
assert.equal(bw.white,50);
assert.equal(bw.limits,100);
assert.equal(bw.spread,0);
assert.equal(bw.luma,127.5);
assert.equal(bw.contrast,127.5);
assert.equal(bw.delta,null);
assert.equal(red.contrast,0);
assert.equal(red.spread,255);
assert.equal(red.limits,100);
assert.equal(red.white,0);
assert(Math.abs(red.luma-54.213) < 1e-8);
assert(Math.abs(red.delta+73.287) < 1e-8);
assert.equal(white.white,100);
assert.equal(white.limits,0);
assert.equal(gray.white,0);
assert.equal(gap.delta,null);
const [header,...rows] = mountPreview(null).exportRows(result);
assert.equal(rows.length,5);
assert.deepEqual(header.split(',').slice(-6), ['mean_luma','rms_contrast','luma_change',
  'mean_rgb_spread','near_white_pct','rgb_limit_pct']);
assert(rows.every(line=>line.startsWith('B,') && line.split(',').length === header.split(',').length));
assert.deepEqual(rows[0].split(',').slice(-6), ['127.500','127.500','','0.000','50.000','100.000']);
assert.deepEqual(rows[1].split(',').slice(-6), ['54.213','0.000','-73.287','255.000','0.000','100.000']);
assert.equal(rows.at(-1).split(',').at(-4),'');
console.log('Preview traces passed RGB, PSNR, offset, dark, still, cadence, missing pairs, picture levels and CSV.');
