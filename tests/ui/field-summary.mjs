import assert from 'node:assert/strict';
import {measurementRows,describeReading} from '../../lab/videobench/gsi-browser.js';
const tape={bytes:7500000,duration:10,name:'private.mov'};
const result={sequences:[Array(24),Array(23)],pairs:Array(23),gaps:[{}],
    metadata:[tape,{...tape,bytes:5625000,callbackMisses:1}]};
const quality={count:22,referenceCount:24,candidateCount:23,means:{neg:91.243},scaled:true,target:[360,640]};
const row=(id,data={})=>measurementRows({result,quality,...data}).find(x=>x.id===id);
assert.equal(describeReading(row('file.rate')),'A 6000 · B 4500 kb/s');
assert.match(row('file.rate').explanation,/25.0% lower/);
assert.match(row('alignment.preview').explanation,/callbacks/);
assert.equal(row('alignment.preview').source.anchor,'gap-label');
assert.deepEqual(row('quality.neg').coverage,{pairs:22,a:24,b:23});
assert.match(row('quality.neg').explanation,/360 × 640.*excluded/);
assert.equal(row('quality.neg',{quality:null,scoring:'busy'}).state,'measuring');
assert.equal(row('quality.neg',{quality:null,scoring:'error'}).state,'stopped');
assert.equal(row('quality.neg',{quality:null,live:true}).state,'unavailable');
assert.equal(row('quality.neg',{quality:null}).state,'not run');
for (const flags of [{proxy:true},{partial:[true,false]},{truncated:[false,true]},{pairs:[]}])
    assert.equal(row('file.rate',{result:{...result,...flags}}).value,null);
assert.equal(row('transport.a',{mux:{a:{packets:12,errors:[0,0]}}}).value,0);
assert.equal(row('transport.a',{mux:{a:{packets:12,errors:[]}}}),undefined);
assert.doesNotMatch(JSON.stringify(measurementRows({result,quality})),/private/);
console.log('PASS scope, coverage, saving, actual zero, unknowns and capture caveat');
const extra={...quality,metrics:[['SSIM','0.90100'],['PSNR Y · dB','34.33'],['CAMBI · added','0.000'],['foreign','123']]};
assert.equal(row('quality.ssim',{quality:extra}).value,0.901);
assert.equal(row('quality.cambi',{quality:extra}).value,0);
assert.equal(row('quality.psnr_y',{quality:extra}).unit,'dB');
assert.equal(row('quality.foreign',{quality:extra}),undefined);
const {fieldQuestion}=await import('../../lab/videobench/gsi-browser.js');
const selected=row('program.b.2',{mux:{b:{services:[{program:2,streams:[
    {kind:'video',pid:128,packets:134,cc:0,tei:0},{kind:'audio',pid:50,packets:2,cc:1,tei:0},
    {kind:'audio',pid:50,packets:2,cc:1,tei:0}]}]}}});
assert.equal(selected.value,136);
assert.match(fieldQuestion(selected,'audio').facts,/audio PID 50/);
assert.doesNotMatch(fieldQuestion(selected,'audio').facts,/video PID/);
assert.match(fieldQuestion(selected,'and the loudness?').missing,/scan measures packets/);
console.log('PASS zero banding, PSNR, service totals, scoped follow-ups and unavailable readings');
const {reportSections}=await import('../../lab/videobench/gsi-browser.js');
const sections=reportSections(measurementRows({result,quality:extra}));
assert.deepEqual(sections.map(s=>s.title),['Alignment','Picture quality','Data rate']);
assert.match(sections[1].evidence,/SSIM.*PSNR/s);
assert.doesNotMatch(JSON.stringify(sections),/private|foreign|\.mov/);
assert.equal(reportSections(measurementRows({result,quality:null,scoring:'busy'})).length,2);
