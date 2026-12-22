// SPDX-License-Identifier: LGPL-2.1-or-later
import test from 'node:test';
import assert from 'node:assert/strict';
import {retryEdge} from './edge-retry.mjs';

function fixture(side=0,size=13) {
    const seq=n=>Array.from({length:n},(_,i)=>({
        timeUs:Math.round(i*1e6/24),
        image:{width:1,height:1,data:Uint8ClampedArray.of(2,2,2,255)}
    }));
    const a=seq(33),b=seq(32+size);
    a[16].image.data[0]=200;
    const target=side?15+size:16;
    b[target].image.data[0]=199;
    const baseline=a.flatMap((_,i)=>i===16?[]:[{
        reference:i,candidate:i<16?i:i+size-1,distance:1
    }]);
    return {a,b,target,baseline};
}
const full=()=>Array.from({length:17},(_,i)=>({reference:i,candidate:i,distance:1}));
const signal=new AbortController().signal;
const forbidden=()=>assert.fail('Unsafe probe');

test('confirm either edge of a real cut in either deck without changing the anchors',async()=>{
    for(const side of [0,1]) for(const reverse of [false,true]) {
        const {a,b,target,baseline}=fixture(side);
        const prior=reverse?baseline.map(r=>({reference:r.candidate,candidate:r.reference,distance:1})):baseline;
        let calls=0;
        const out=await retryEdge(reverse?[b,a]:[a,b],prior,([x,y],starts)=>{
            calls++;
            assert.equal(x.length,17);
            assert.equal(y.length,17);
            assert.deepEqual(starts,{a:x[0].timeUs,b:y[0].timeUs});
            return full();
        },signal);
        assert.equal(calls,2);
        assert.deepEqual(out.splice(16,1),[{reference:reverse?target:16,candidate:reverse?16:target,distance:1}]);
        assert.equal(out.length,prior.length);
        out.forEach((r,i)=>assert.equal(r,prior[i]));
    }
});

test('reject a tie, close runner-up, interior candidate, interrupted or irregular time and oversize comparisons',async()=>{
    for(const edit of [
        (a,b)=>{b[22].image.data[0]=199;},
        (a,b)=>{b[22].image.data[0]=200; b[25].image.data[0]=200;},
        (a,b)=>{b[16].image.data[0]=190; b[28].image.data[0]=189;},
        (a,b)=>{b[21].interrupted=true;},
        (a,b)=>{b[18].timeUs+=200;},
        (a,b)=>{a.forEach((v,i)=>{v.timeUs+=i*5;});},
        (a,b)=>{b[20].image.width=2;},
        (a,b)=>{b[16].image.data[0]=2; b[20].image.data[0]=199;}
    ]) {
        const {a,b,baseline}=fixture();
        edit(a,b);
        assert.deepEqual(await retryEdge([a,b],baseline,forbidden,signal),baseline);
    }
    for (const size of [1,269]) {
        const {a,b,baseline}=fixture(0,size);
        assert.deepEqual(await retryEdge([a,b],baseline,forbidden,signal),baseline);
    }
});

test('reject changed distances, lost anchors, malformed rows and reverse disagreement',async()=>{
    for(const edit of [
        rows=>{rows[2].distance++;},
        rows=>{rows[16].distance=NaN;},
        rows=>{rows[16].candidate--;},
        rows=>{rows.splice(1,1);},
        (rows,reverse)=>{if(reverse) rows[16].distance++;}
    ]) {
        const {a,b,baseline}=fixture();
        let calls=0;
        const result=await retryEdge([a,b],baseline,()=>{
            const rows=full();
            edit(rows,calls++===1);
            return rows;
        },signal);
        assert(calls);
        assert.deepEqual(result,baseline);
    }
});

test('abort either pass without a partial addition',async()=>{
    for(const stop of [1,2]) {
        const {a,b,baseline}=fixture();
        const controller=new AbortController();
        let calls=0;
        await assert.rejects(retryEdge([a,b],baseline,()=>{
            if(++calls===stop) controller.abort();
            return full();
        },controller.signal),{name:'AbortError'});
        assert.equal(calls,stop);
    }
});
