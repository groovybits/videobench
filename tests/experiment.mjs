// SPDX-License-Identifier: LGPL-2.1-or-later
// Run with node tests/experiment.mjs. The CLI check reads JSON from stdin only.
import assert from 'node:assert/strict';
import {execFileSync} from 'node:child_process';
import {bitrateRecipe,previewEvidence,reviewDraft,savedReview,nativeReview} from '../lab/videobench/experiment.js';

const card = {
    id:'12345678-0000-4000-8000-000000000000', title:'secret', summary:'private.mp4',
    originalFiles:true, decks:'ab', a:'2', b:'0', span:'3',
    report:{
        format:'groovy-preview/1', samples:[5,4],
        columns:['A','B','A_us','B_us','distance','preview_rgb_mse'],
        pairs:[[0,0,2000000,0,1,12],[1,1,2040000,40000,2,17],[3,2,2120000,80000,3,64],[4,3,2160000,120000,1,7]],
        sampleTimesUs:[[2000000,2040000,2080000,2120000,2160000],[0,40000,80000,120000]],
        skipped:[false,false],partial:[false,false],truncated:[true,true],seek:false,identical:false,
        capture:[{retained:5,seek:false,overview:false},{retained:4,seek:false,overview:false}],
        notes:['do not forward me']
    }
};
const before = structuredClone(card);
const draft = reviewDraft(card);
assert.deepEqual(draft.observed,{
    samples:[5,4], matched:4, unmatched:[1,0], sampledRangeUs:[[2000000,2160000],[0,120000]], warnings:false,
    peak:{id:'pair:2',pairIndex:2,a:3,b:2,usA:2120000,usB:80000,distance:3,preview_rgb_mse:64}
});
assert.equal(draft.schema,'groovy-review/1');
assert.equal(draft.possibleCause.evidence,'pair:2');
assert.equal(draft.trial.evidence,'pair:2');
assert.equal(draft.trial.state,'draft');
assert.equal(draft.trial.requiresOperatorApproval,true);
assert.deepEqual(draft.trial.source,{tapeId:card.id,deck:'A'});
const variant = {codec:'libx264',pixel_format:'yuv420p',preset:'fast'};
assert.deepEqual(draft.trial.recipe,{schema:'videobench.sweep.v1',start_seconds:2,seconds:3,
    variants:[{...variant,bitrate_kbps:1500},{...variant,bitrate_kbps:4000}]});
assert.deepEqual(card,before);
assert.doesNotMatch(JSON.stringify(draft),/secret|private|forward/);
assert.deepEqual(JSON.parse(JSON.stringify(draft)),draft);

function blocked(verdict,reason) {
    assert.equal(verdict.trial,null);
    assert.equal(verdict.possibleCause,null);
    assert.match(verdict.reason,reason);
}
function changeReport(change) {
    const copy = structuredClone(card);
    change(copy.report);
    return reviewDraft(copy);
}
for (const change of [
    r=>r.format='other', r=>r.columns.reverse(), r=>r.samples[0]=16001, r=>r.samples[1]=4.5,
    r=>delete r.sampleTimesUs, r=>r.sampleTimesUs[0][2]=2040000, r=>r.sampleTimesUs[0][2]=NaN,
    r=>r.sampleTimesUs[1].pop(), r=>r.pairs[0][2]++, r=>r.pairs[1]=r.pairs[0],
    r=>r.pairs[0][0]=-1, r=>r.pairs[0][1]=4, r=>r.pairs[0].push(0), r=>r.pairs.push(r.pairs[0]),
    r=>r.pairs[0][4]=65, r=>r.pairs[0][4]=0.5, r=>r.pairs[0][5]=NaN, r=>r.pairs[0][5]=65026
]) {
    const verdict = changeReport(change);
    assert.equal(verdict.observed,null);
    blocked(verdict,/evidence/);
}
assert.equal(previewEvidence(null),null);
blocked(changeReport(r=>r.identical=true),/same file/);
blocked(changeReport(r=>r.pairs.length=2),/three/);
blocked(changeReport(r=>r.pairs.forEach(row=>row[5]=0)),/RGB/);
assert.equal(changeReport(r=>r.pairs[0][5]=64).observed.peak.id,'pair:0');

for (const change of [
    r=>delete r.capture, r=>delete r.partial, r=>delete r.skipped, r=>delete r.seek,
    r=>delete r.identical, r=>delete r.truncated, r=>r.partial=[false], r=>r.skipped=[false,0],
    r=>r.seek=true
]) {
    const verdict = changeReport(change);
    assert.equal(verdict.observed.warnings,true);
    blocked(verdict,/incomplete|Seek/);
}
for (const i of [0,1]) {
    // Browser counters can include the first excluded presentation. Native
    // capture (the other deck here) has no playback callback counters at all.
    const browser = {retained:card.report.samples[i],presented:card.report.samples[i]+1,
        dropped:0,callbackMisses:0,clockCorrections:0,clockRestart:undefined,countMismatch:false,
        uncertainTail:false,overview:false,seek:false};
    assert.deepEqual(changeReport(r=>r.capture[i]=browser),draft);
    for (const change of [
        r=>r.skipped[i]=true, r=>r.partial[i]=true, r=>r.capture[i]=null, r=>delete r.capture[i].retained,
        r=>r.capture[i].retained++, r=>{r.capture[i]=browser; r.truncated[i]=false;},
        ...Object.entries({dropped:1,callbackMisses:1,clockCorrections:1,clockRestart:true,
            countMismatch:true,uncertainTail:true,overview:true,seek:true,presented:-1})
            .map(([key,value])=>r=>r.capture[i][key]=value)
    ]) {
        const verdict = changeReport(change);
        assert.equal(verdict.observed.warnings,true);
        blocked(verdict,i ? /Deck B/ : /Deck A/);
    }
}
const hint = {evidence:'pair:2',hypothesis:'bitrate'};
assert.deepEqual(reviewDraft(card,undefined,hint),draft);
for (const bad of [{...hint,evidence:'pair:3'},{...hint,command:'run'},{...hint,hypothesis:'other'},null])
    blocked(reviewDraft(card,undefined,bad),/hypothesis/);
for (const change of [{id:'private'},{originalFiles:false},{originalFiles:'true'},{decks:'a'}])
    blocked(reviewDraft({...card,...change}),/original/);
for (const change of [{a:''},{a:'2.123'},{a:'6'},{a:'0',span:'2'},{span:'0'},{span:'1.001'},{span:'2147483648'}])
    blocked(reviewDraft({...card,...change}),/whole/);
for (const rates of [[600,600],[900,200],[0,800],[1,20001],['800',900],[1,2,3],[1,2.5],[,2],null]) {
    blocked(reviewDraft(card,rates),/rates/);
    assert.equal(bitrateRecipe(0,'end',rates),null);
}
for (const [start,length] of [[0,0],[-1,1],[0.5,10],['0',1],[0,''],[0,1.5],[2147483648,1]])
    assert.equal(bitrateRecipe(start,length,[1,2]),null);
// Full clip, including a zero/stale browser total with no other warning.
const complete = structuredClone(card);
complete.a = '0.000';
complete.span = '';
complete.report.truncated = [false,false];
complete.report.sampleTimesUs[0] = complete.report.sampleTimesUs[0].map(t=>t-2000000);
for (const pair of complete.report.pairs) pair[2] -= 2000000;
complete.report.capture[0].presented = 5;
complete.report.capture[1].presented = 0;
const full = reviewDraft(complete,[1,20000]).trial.recipe;
assert.deepEqual(full,bitrateRecipe(0,'end',[1,20000]));
assert.equal(full.seconds,'end');
assert.equal(full.start_seconds,0);

// Use the same evidence in a browser tape and a Swift tape. A stored
// command or recipe never replaces the validated one-variable settings.
const experiment={pairIndex:2,distance:3,mse:64,rates:[1500,4000]};
const archive={...card,experiment,recipe:{codec:'untrusted'}};
assert.deepEqual(savedReview(archive),draft);
for (const field of [{pairIndex:1},{mse:61},{distance:6},{rates:[2,1]},{rates:null}])
    assert.equal(savedReview({...archive,experiment:{...experiment,...field}}),null);
const native={startMs:[2000,0],lengthMs:3000,sides:['a','b'],experiment,
    preview:{timesUs:card.report.sampleTimesUs,pairs:card.report.pairs.map(r=>r.slice(0,2)),
        skipped:[false,false],partial:[false,false],seek:false}};
assert.deepEqual(nativeReview(native).trial.recipe,draft.trial.recipe);
for (const change of [t=>t.sides.pop(), t=>t.preview.timesUs[0][3]=4000000, t=>t.preview.timesUs[1][2]=-1,
    t=>t.preview.pairs[0][0]=1, t=>t.preview.skipped[1]=true, t=>t.preview.partial[0]=true,
    t=>t.preview.seek=true,t=>t.startMs[0]=3000,t=>t.lengthMs=1,t=>t.experiment.rates.reverse()]) {
    const copy=structuredClone(native);
    change(copy);
    assert.equal(nativeReview(copy),null);
}

// Exercise the real sweep parser and recipe defaults, without running an encoder.
execFileSync('python3',['-B','-c',`
import json, runpy, sys
validate = runpy.run_path('tools/framealign-lab')['validate_settings']
for recipe in json.load(sys.stdin):
    _, (first, second) = validate(recipe)
    assert first.bitrate_kbps < second.bitrate_kbps
    assert first._replace(bitrate_kbps=second.bitrate_kbps) == second
`],{cwd:new URL('../',import.meta.url),input:JSON.stringify([draft.trial.recipe,full])});
console.log('PASS preview evidence, both capture paths, warning gates and two bitrate recipes accepted by framealign-lab');
