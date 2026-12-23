// SPDX-License-Identifier: LGPL-2.1-or-later
// Run with Node 22+ in module mode. This file only consumes generated test data.
import {readFileSync as read} from 'node:fs';
import assert from 'node:assert/strict';
import {createScorer} from './vmaf-wasm.js';
const wasm=read(new URL('./vmaf.wasm',import.meta.url));
const module=new WebAssembly.Module(wasm);
assert.deepEqual(WebAssembly.Module.imports(module),[]);
const bytes=1920*1080*3/2;
const newScorer=()=>createScorer(wasm,1920,1080);
await assert.rejects(()=>createScorer(wasm,1280,720));
if (process.argv.length===2) {
    const a=new Uint8Array(bytes).fill(128), b=a.slice();
    a.fill(16,0,1920*1080);
    b.fill(16,0,1920*1080);
    const first=await newScorer();
    assert.throws(()=>first.finish());
    assert.throws(()=>first.add(a,b.subarray(1)));
    first.add(a,b);
    const [row]=first.finish();
    assert.equal(row.frameNum,0);
    assert.equal(row.metrics.vmaf,row.metrics.neg);
    assert.throws(()=>first.finish());
    assert.throws(()=>first.add(a,b));
    console.log('PASS no imports, geometry, truncation, single pair, empty and closed state');
    if (process.env.FULL_BOUNDARY==='1') {
        const batch=await newScorer();
        for (let i=0;i<64;i++) {
            b[i]=(i*9)%219+16;
            batch.add(a,b);
        }
        assert.throws(()=>batch.add(a,b));
        assert.equal(batch.finish().length,64);
        console.log('PASS 64 complete pairs and boundary at 65');
    }
} else {
    const [report,ref,dist,map]=process.argv.slice(2);
    const doc=JSON.parse(read(report));
    const pairs=doc.alignment.pairs.map(([a,b])=>[a,b]);
    assert.deepEqual(pairs,Array.from({length:15},(_,i)=>[i+(i>=7),i]));
    if (map) assert.deepEqual(pairs,JSON.parse(read(map)).pairs);
    const a=read(ref), b=read(dist);
    assert.equal(a.length,bytes*16);
    assert.equal(b.length,bytes*15);
    const scorer=await newScorer();
    for (const [i,j] of pairs) scorer.add(a.subarray(i*bytes,(i+1)*bytes),b.subarray(j*bytes,(j+1)*bytes));
    const result=scorer.finish();
    assert.equal(result.length,15);
    const maxAbs={};
    result.forEach(({metrics,frameNum},i)=>{
        assert.equal(frameNum,i);
        assert.equal(metrics.vmaf,metrics.neg);
        for (const key of ['neg','v1','legacy','psnr_y','psnr_cb','psnr_cr','float_ssim','cambi','cambi_source','cambi_full_reference']) {
            const diff=Math.abs(metrics[key]-doc.frames[i].metrics[key]);
            assert.ok(diff <= (['neg','v1','legacy'].includes(key) ? 0.00002 : 0.000002),key+' pair '+i+' difference '+diff);
            maxAbs[key]=Math.max(maxAbs[key]??0,diff);
        }
    });
    console.log('PASS 15 pairs, 150 metric comparisons',maxAbs);
}
