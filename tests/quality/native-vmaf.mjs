import assert from 'node:assert/strict';
import {nativeQuality,nativeCSV} from '../../lab/videobench/quality.js';
const metrics={neg:81,vmaf:81,v1:80,legacy:83,cambi:1,cambi_source:.5,cambi_full_reference:.5,psnr_y:49,psnr_cb:48,psnr_cr:47,float_ssim:.97};
const fixture={
    source_sha256:['a'.repeat(64),'b'.repeat(64)],
    alignment:{reference_count:3,candidate_count:2,pairs:[[0,0,0],[2,1,1]]},
    models:{neg:'vmaf_v0.6.1neg',v1:'vmaf_v1.0.16_3d0h',legacy:'vmaf_v0.6.1'},
    frames:[{frameNum:0,metrics},{frameNum:1,metrics:{...metrics,neg:79,vmaf:79}}],
    vmaf_alias:'neg',pooled_metrics:{neg:{mean:777}}
};
const parsed=nativeQuality(JSON.stringify(fixture));
assert.equal(parsed.series[0].mean,80);
assert.equal(parsed.series[0].worst,1);
assert.equal(parsed.series.length,10);
assert(nativeCSV(parsed)[2].startsWith('1,2,1,1,79,80,83,'));
for(const breakReport of [
    t=>t.alignment.pairs.pop(),t=>t.alignment.pairs[1][0]=0,t=>t.alignment.pairs[0][1]=-1,
    t=>t.frames.splice(0,1),t=>t.alignment.reference_count=2,t=>t.alignment.candidate_count=65,
    t=>t.source_sha256[1]='0',t=>t.models.v1='wrong',t=>t.frames[1].metrics.vmaf=82,
    t=>delete t.frames[1].metrics.cambi,t=>t.frames[0].metrics.psnr_y='100'
]) {
    const t=structuredClone(fixture);breakReport(t);
    assert.throws(()=>nativeQuality(JSON.stringify(t)));
}
console.log('PASS native report, coverage, computed mean, gap indices, 11 malformed cases');

const direct=structuredClone(fixture);
direct.engine='videobench-mac-vmaf/2';
direct.working={sources:[[1920,1080],[1920,1080]],target:[1920,1080],rotation:[0,0],
    kernel:'identity',assumed709:[false,false],scoring_format:'yuv420p'};
assert.equal(nativeQuality(JSON.stringify(direct)).working.kernel,'identity');
for (const damage of [
    t=>t.engine='videobench-web-vmaf/2',t=>t.working.sources[0]=[640,360],
    t=>t.working.assumed709[1]=true,t=>t.working.rotation[1]=90,t=>t.working.signal='hlg-code-values',
    t=>t.working.diagnostic='hlg-code-values',t=>t.working.scoring_format='yuv422p',
    t=>t.alignment.candidate_count=65,t=>t.working.target=[1080,1920]
]) {
    const copy=structuredClone(direct);
    damage(copy);
    assert.throws(()=>nativeQuality(JSON.stringify(copy)));
}
console.log('PASS direct 1080p CLI profile and nine mismatched plans');

const scaled=structuredClone(fixture);
scaled.working={sources:[[640,360],[320,180]],target:[640,360],kernel:'bicubic',assumed709:[true,true]};
scaled.alignment.reference_count=scaled.alignment.candidate_count=192;
assert.equal(nativeQuality(JSON.stringify(scaled)).map.reference_count,192);
for (const damage of [
    r=>{r.working.target=[1920,1080];r.alignment.reference_count=456;}, r=>r.working.kernel='invalid',
    r=>r.working.assumed709=['false',false],r=>r.working.sources=[[320,180]],
    r=>r.working.target=[640,357],r=>r.alignment.candidate_count=4097
]) {
    const copy=structuredClone(scaled);
    damage(copy);
    assert.throws(()=>nativeQuality(JSON.stringify(copy)));
}
console.log('PASS scaled report and six malformed settings');

const long=structuredClone(scaled);
long.working.sources=[[1920,1080],[1920,1080]];
long.working.diagnostic='hlg-code-values';
long.working.assumed709=[false,false];
long.working.scaled_for_budget=true;
long.alignment.reference_count=long.alignment.candidate_count=4096;
assert.equal(nativeQuality(JSON.stringify(long)).working.diagnostic,'hlg-code-values');
long.working.scoring_format='yuv420p10le';
assert(nativeCSV(nativeQuality(JSON.stringify(long)))[1].endsWith(',hlg-base-layer-signal-only,640,360,yuv420p10le'));
assert(!nativeCSV(parsed)[0].includes('diagnostic'));
console.log('PASS longer source and bounded working picture');

const portrait=structuredClone(scaled);
Object.assign(portrait.working,{sources:[[3840,2160],[1080,1920]],rotation:[90,0],fit_hd:true,target:[1080,1920]});
assert.deepEqual(nativeQuality(JSON.stringify(portrait)).working.rotation,[90,0]);
for(const bad of [{sources:[[3842,2160],[1080,1920]]},{target:[2160,3840]},{rotation:[10,0]},
                   {rotation:[0]},{rotation:[90,'0']},{fit_hd:'yes'}]) {
  const damaged=structuredClone(portrait);
  Object.assign(damaged.working,bad);
  assert.throws(()=>nativeQuality(JSON.stringify(damaged)));
}
console.log('PASS portrait UHD report, rotation and scoring limits');
