// SPDX-License-Identifier: LGPL-2.1-or-later
import assert from 'node:assert/strict';
import {mountPreview,prepareActivity,previewSeries} from '../../lab/videobench/preview.js';
import {activityHashes} from '../../lab/videobench/engine/framealign.js';

const picture = (flat=false) => {
    const data=new Uint8ClampedArray(96*96*4);
    for (let i=0;i<96*96;i++) {
        const y=flat ? 40 : (Math.floor((i%96)/7)*71+Math.floor(i/672)*99)%219;
        data.set([y,y,y,255],i*4);
    }
    return {width:96,height:96,data};
};
const base=picture(), blank=picture(true), patch=picture();
for (let y=64;y<96;y++) for(let x=64;x<96;x++) {
    const p=4*(y*96+x), v=255-patch.data[p];
    patch.data.set([v,v,v],p);
}
const sample=(timeUs,image=base,interrupted=false)=>({timeUs,image,interrupted});
const a=[sample(0),sample(50000),sample(100000,patch),sample(150000,blank),sample(200000),
    sample(250000),sample(400000),sample(450000),sample(500000,base,true)];
const b=Array.from({length:9},(_,i)=>sample(12300000+i*50000));
const result={sequences:[a,b],pairs:[{reference:1,candidate:1,mse:0},{reference:4,candidate:6,mse:0}],
    seek:false,skipped:[true,false],partial:[false,false]};
const control=new AbortController();
await prepareActivity(result.sequences,control.signal);
control.abort();
await assert.rejects(prepareActivity(result.sequences,control.signal),{name:'AbortError'});
const {columns}=previewSeries(result);
const left=columns.map(c=>c.a).filter(Boolean), right=columns.map(c=>c.b).filter(Boolean);
assert.equal(left[0].gap,'first');
assert.equal(left[0].bits,null);
assert.equal(left[1].bits,0);
assert.equal(left[1].tiles,9);
assert.equal(left[2].region,9);
assert.equal(left[2].peak,(activityHashes(base)[9]^activityHashes(patch)[9]).toString(2).replaceAll('0','').length);
for(const i of [3,4,6,8]) assert.equal(left[i].peak,null);
assert.equal(left[3].gap,'low_contrast');
assert.equal(left[4].gap,'low_contrast');
assert.equal(left[6].gap,'clock');
assert.equal(left[8].gap,'capture');
assert.equal(left[8].still,0);
assert.equal(right[8].quiet,.4);
const rows=mountPreview(null).exportRows(result);
assert.equal(rows.length,19);
const keys=rows[0].split(',');
const read=(n,key)=>rows[n].split(',')[keys.indexOf(key)];
assert.equal(read(1,'activity_pct'),'');
assert.equal(+read(3,'activity_peak_pct'),left[2].peak*100/64);
assert.equal(read(10,'time_us'),'12300000');
assert.equal(read(9,'activity_gap'),'capture');
const rates=[0,33000,66000,132000,198000,264000].map(t=>sample(t));
const vfr=previewSeries({sequences:[rates,[]],pairs:[]});
assert(vfr.columns.slice(1).every(c=>c.a.bits===0));
console.log('Activity tests passed on held pictures, a localized edit, low contrast, source clocks, capture gaps, rate changes, cancellation and CSV.');
