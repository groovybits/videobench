// SPDX-License-Identifier: LGPL-2.1-or-later
// Run with node tests/rate-report.mjs. Exercise the results readout without DOM or media.
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {runInNewContext} from 'node:vm';

const code=readFileSync(process.argv[2] || new URL('../lab/videobench/bench.js',import.meta.url),'utf8');
const start=code.indexOf('function frameRateSummary(');
assert.ok(start>=0);
const report=runInNewContext('('+code.slice(start,code.indexOf('\n}',start)+2)+')');
function fixture(a=24,b=30) {
    const sequences=[a,b].map(rate=>Array.from({length:Math.round(rate)+1},
        (_,i)=>({timeUs:31000000+Math.round(i*1e6/rate)})));
    const metadata=sequences.map(seq=>({decoded:seq.length}));
    const pairs=Array.from({length:Math.min(...sequences.map(seq=>seq.length))},
        (_,i)=>({reference:Math.round(i*a/Math.min(a,b)),candidate:Math.round(i*b/Math.min(a,b))}));
    return {sequences,metadata,pairs};
}
const up=report(fixture());
assert.match(up,/A 24 fps \(measured average\).*B 30 fps.*B \+6 fps/);
assert.match(up,/Likely cadence change.*6 unpaired B pictures.*A 0 \/ B 0/);
assert.match(report(fixture(30,24)),/B -6 fps.*6 unpaired A pictures/);
assert.match(report(fixture(30,60)),/30 unpaired B pictures/);
assert.match(report(fixture(29.97,30)),/B \+0.03 fps/);
const same=fixture(30,30);
same.pairs.splice(6,1);
assert.match(report(same),/Same rate.*Unexplained.*A 1 \/ B 1/);
const edges=fixture();
edges.pairs.shift();
edges.pairs.pop();
assert.match(report(edges),/6 unpaired B pictures.*A 2 \/ B 2/);
const mixed=fixture();
mixed.pairs.splice(2,1);
assert.match(report(mixed),/5 unpaired B pictures.*A 1 \/ B 2/);
const repeated=fixture();
repeated.pairs=repeated.pairs.filter(p=>p.reference%4!==2);
assert.match(report(repeated),/6 unpaired B pictures.*A 6 \/ B 6/);
const tracks=[{fps:24,timing:'track average'},{fps:30,timing:'nominal'}];
for (const issue of ['callbackMisses','countMismatch','overview','dropped','clockCorrections','uncertainTail']) {
    const limited=fixture();
    limited.metadata[1][issue]=1;
    assert.match(report(limited),/Input rate difference unknown.*A 0 \/ B 6/);
    assert.match(report(limited,tracks),/track average.*declared.*B \+6 fps.*A 0 \/ B 6/);
    assert.doesNotMatch(report(limited,tracks),/Likely/);
}
const callbacks=fixture();
callbacks.metadata=[{},{}];
assert.match(report(callbacks),/preview estimate.*Input rate difference unknown/);
assert.match(report(callbacks,tracks),/Likely cadence change/);
assert.doesNotMatch(report(callbacks,[{fps:30},{fps:30}]),/Likely/);
assert.doesNotMatch(report({...callbacks,seek:true},tracks),/Likely/);
assert.doesNotMatch(report({...callbacks,partial:[false,true]},tracks),/Likely/);
const uneven=fixture();
uneven.sequences[1][5].timeUs+=10000;
assert.doesNotMatch(report(uneven),/Likely/);
const sparse=fixture();
sparse.pairs=sparse.pairs.filter((_,i)=>i%2===0);
assert.doesNotMatch(report(sparse),/Likely/);
assert.match(report({...sparse,pairs:[]}),/No shared pairs/);
assert.equal(report({sequences:[[],[]],pairs:[]}), '');
console.log('Frame-rate report checks passed.');

// A second pass is explicit, offline and bounded. Sampling artifacts cannot
// authorize reusing a picture. The time check must also work on a late excerpt.
const index=code.indexOf('function reviewRate(');
assert.ok(index>=0);
let calls=0;
const review=runInNewContext('('+code.slice(index,code.indexOf('\n}',index)+2)+')',{
    MAX_FRAMES:300,
    check:signal=>signal.throwIfAborted(),
    packed:(seq,t)=>seq.map(s=>s.timeUs-t),
    align:(a,b,opts)=>{
        calls++;
        assert.equal(opts.rateMap,true);
        assert.equal(a[0],0);
        assert.equal(b[0],0);
        return [{reference:0,candidate:0}];
    }
});
assert.equal(review(same),null);
assert.equal(review({...fixture(),pairs:[]}),null);
assert.equal(review(fixture(24,24.5)),null);
assert.match(review(fixture(10,60)).reason,/limit/);
assert.match(review(uneven).reason,/steady/);
for (const issue of ['callbackMisses','countMismatch','overview','dropped','clockCorrections','uncertainTail','disputedPairs']) {
    const limited=fixture();
    limited.metadata[0][issue]=1;
    assert.match(review(limited).reason,/uninterrupted/);
}
assert.match(review({...fixture(),partial:[false,true]}).reason,/on B/);
assert.match(review({...fixture(),skipped:[true,false]}).reason,/on A/);
const interrupted=fixture();
interrupted.sequences[1][4].interrupted=true;
assert.match(review(interrupted).reason,/on B/);
const long=fixture();
long.sequences[0]=Array.from({length:301},(_,i)=>({timeUs:Math.round(i*1e6/24)}));
assert.match(review(long).reason,/shorter/);
const cut=fixture();
cut.truncated=[true,true];
cut.metadata[0].decoded+=24;
const plan=review(cut);
assert.equal(calls,0);
await assert.rejects(plan.run(AbortSignal.abort()),{name:'AbortError'});
assert.equal(calls,0);
const before=JSON.stringify(cut);
assert.equal((await plan.run(new AbortController().signal)).links.length,1);
assert.equal(calls,1);
assert.equal(JSON.stringify(cut),before);
console.log('Rate review limits, cancellation and excerpt checks passed.');
