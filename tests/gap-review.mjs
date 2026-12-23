// No video inputs. The review map must neither invent matches nor hide
// leading, interior or trailing pictures, even with asymmetric gap lengths.
import assert from 'node:assert/strict';
import {reviewSteps} from '../lab/videobench/scopes.js';

function verify(a,b,anchors){
    const pairs=anchors.map(([reference,candidate])=>({reference,candidate}));
    const sequences=[a,b].map((n,side)=>Array.from({length:n},(_,i)=>({timeUs:side*230000+(side?33367:40000)*i})));
    const saved=structuredClone({pairs,sequences});
    const map=reviewSteps({sequences,pairs});
    assert.deepEqual({pairs,sequences},saved);
    const {steps,matched,gaps,lookup}=map;
    for(const [k,length] of [a,b].entries()) {
        assert.deepEqual(steps.map(row=>row.indices[k]).filter(n=>n!=null),Array.from({length},(_,i)=>i));
        assert.equal(lookup[k].length,length);
        for(let i=0;i<length;i++)assert.equal(steps[lookup[k][i]].indices[k],i);
    }
    assert.deepEqual(matched.map(i=>steps[i].indices),anchors);
    assert.deepEqual(steps.filter(s=>s.pair!=null).map(s=>s.pair),anchors.map((_,i)=>i));
    assert.deepEqual(gaps,steps.flatMap((s,i)=>s.pair==null && (!i || steps[i-1].pair!=null)?[i]:[]));
    assert.equal(steps[0].elapsed,0);
    for(let i=1;i<steps.length;i++)assert(steps[i].elapsed>steps[i-1].elapsed);
    return map;
}
const review=verify(9,10,[[2,1],[3,4],[7,7]]);
assert.deepEqual(review.steps.map(s=>s.indices),[[0,0],[1,null],[2,1],[null,2],[null,3],[3,4],
    [4,5],[5,6],[6,null],[7,7],[8,8],[null,9]]);
assert.equal(review.steps[3].elapsed-review.steps[2].elapsed,33367);
verify(10,9,[[1,2],[4,3],[7,7]]);
verify(1,5,[[0,2]]);
verify(5,1,[[2,0]]);
verify(3,3,[[0,0],[1,1],[2,2]]);
verify(16000,16000,[[8000,7999]]);
console.log('PASS review coverage, asymmetric gaps, independent clocks, single anchors and untouched match map.');
