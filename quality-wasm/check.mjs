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
const raw=(await WebAssembly.instantiate(wasm)).instance.exports;
raw._initialize();
const invalid=[[318,180],[320,178],[1922,1080],[1920,1082],[318,318],[1082,1082],
    [641,360],[640,361],[0,0],[-2,720]];
for (const [w,h] of [...invalid,...invalid.map(([w,h])=>[h,w])]) {
    await assert.rejects(()=>createScorer(wasm,w,h));
    assert.ok(raw.start(w,h)<0);
}
await assert.rejects(()=>createScorer(wasm,320.1,180));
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
    for (const [w,h,n] of [[320,180,1],[322,182,2],[640,360,65],[1280,720,1],
                        [180,320,1],[320,320,1],[360,640,2],[1080,1920,1]]) {
        const input=new Uint8Array(w*h*3/2).fill(128);
        const scorer=await createScorer(wasm,w,h);
        for (let i=0;i<n;i++) scorer.add(input,input);
        const rows=scorer.finish();
        assert.equal(rows.length,n);
        assert.ok(rows.every((row,i)=>row.frameNum===i && row.metrics.vmaf===row.metrics.neg &&
            Object.values(row.metrics).every(Number.isFinite)));
    }
    console.log('PASS landscape, square and portrait grids and continuous scoring across pair 64');
    if (process.env.LONG_RUN==='1') {
        const w=640,h=360,n=w*h,count=3261;
        const ref=new Uint8Array(n*3/2).fill(128), dist=ref.slice();
        const scorer=await createScorer(wasm,w,h);
        for(let i=0;i<count;i++){
            const start=(i*7%(h-16))*w;
            ref.fill(60,0,n);
            dist.fill(60,0,n);
            ref.fill(200,start,start+16*w);
            dist.fill(190,start,start+16*w);
            scorer.add(ref,dist);
        }
        const rows=scorer.finish();
        assert.equal(rows.length,count);
        assert(rows.every((row,i)=>row.frameNum===i && row.metrics.neg===row.metrics.vmaf &&
            Object.values(row.metrics).every(Number.isFinite)));
        console.log('PASS 3261 ordered 640x360 pairs in one session');
    }
    if (process.env.FULL_BOUNDARY==='1') {
        const batch=await newScorer();
        for (let i=0;i<455;i++) {
            b[i]=(i*9)%219+16;
            batch.add(a,b);
        }
        assert.throws(()=>batch.add(a,b));
        assert.equal(batch.finish().length,455);
        const low=await createScorer(wasm,320,180);
        const input=new Uint8Array(320*180*3/2).fill(128);
        for (let i=0;i<4096;i++) low.add(input,input);
        assert.throws(()=>low.add(input,input));
        assert.equal(low.finish().length,4096);
        console.log('PASS 455-pair pixel budget at 1080p and 4096-pair ceiling at 180p');
    }
} else {
    const scaled=process.argv[2]==='--scaled';
    const portrait=process.argv[2]==='--portrait';
    if (portrait) assert.match(process.argv[3],/^(360x640|1080x1920)$/);
    const [width,height]=portrait ? process.argv[3].split('x').map(Number) : scaled ? [640,360] : [1920,1080];
    const [report,ref,dist,map]=process.argv.slice(portrait?4:scaled?3:2);
    const doc=JSON.parse(read(report));
    const full=portrait||scaled;
    const pairs=full ? Array.from({length:portrait?4:192},(_,i)=>[i,i]) : doc.alignment.pairs.map(([a,b])=>[a,b]);
    if (!full) assert.deepEqual(pairs,Array.from({length:15},(_,i)=>[i+(i>=7),i]));
    if (map) assert.deepEqual(pairs,JSON.parse(read(map)).pairs);
    assert.equal(doc.frames.length,pairs.length);
    const a=read(ref), b=read(dist);
    const size=width*height*3/2;
    assert.equal(a.length,size*(full?pairs.length:16));
    assert.equal(b.length,size*pairs.length);
    const scorer=await createScorer(wasm,width,height);
    for (const [i,j] of pairs) scorer.add(a.subarray(i*size,(i+1)*size),b.subarray(j*size,(j+1)*size));
    const result=scorer.finish();
    assert.equal(result.length,pairs.length);
    const maxAbs={};
    result.forEach(({metrics,frameNum},i)=>{
        assert.equal(frameNum,i);
        assert.equal(metrics.vmaf,metrics.neg);
        for (const key of ['neg','v1','legacy','psnr_y','psnr_cb','psnr_cr','float_ssim','cambi','cambi_source','cambi_full_reference']) {
            const diff=Math.abs(metrics[key]-doc.frames[i].metrics[key]);
            const tolerance=full && Math.max(width,height)===640 && key==='v1' ? 0.00025 :
                ['neg','v1','legacy'].includes(key) ? 0.00002 : 0.000002;
            assert.ok(diff <= tolerance,key+' pair '+i+' difference '+diff);
            maxAbs[key]=Math.max(maxAbs[key]??0,diff);
        }
    });
    console.log('PASS '+pairs.length+' pairs, '+pairs.length*10+' metric comparisons',maxAbs);
}
