import {test} from 'node:test';
import assert from 'node:assert/strict';
import {alternateRange,createEditPlan, markerRange, proposeEdit, confirmEdit, undoEdit, sourceAt} from '../../lab/videobench/preview.js';

const master=createEditPlan(5000000,10000000);
const cut={kind:'remove', startUs:6100000, endUs:7681234};
const apply=(plan,action)=>confirmEdit(plan,proposeEdit(plan,action));

test('preview markers are suggestions, even with an exclusive boundary',()=>{
    const marker={deck:'a',kind:'break',startUs:6100000,lastUs:7640001};
    assert.equal(markerRange(marker),null);
    assert.equal(markerRange(marker,7640001),null);
    for (const item of [{deck:'b'},{kind:'gap'},{kind:'cut'},{kind:'unpaired'}])
        assert.equal(markerRange({...marker,...item},7681234),null);
    const choice=markerRange(marker,7681234);
    assert.deepEqual({kind:'remove',...choice},cut);
    assert.throws(()=>proposeEdit(master,choice));
    const draft=proposeEdit(master,cut);
    assert.equal(master.durationUs,5000000);
    assert.equal(sourceAt(master,1100000),6100000);
    assert.equal(draft.durationUs,3418766);
    assert.throws(()=>confirmEdit(master,{...draft}));
    assert.throws(()=>{ draft.segments[0].startUs=1; });
});

test('splice offsets are exact on a nonzero source clock, including the first and final tick',()=>{
    const plan=apply(master,cut);
    for(const [out,src] of [[0,5000000],[1099999,6099999],[1100000,7681234],[3418765,9999999],
        [3418766,null],[-1,null],[0.2,null]]) assert.equal(sourceAt(plan,out),src);
    assert.deepEqual(undoEdit(plan),master);
});

test('split, move, trim, undo and stale draft rejection',()=>{
    const split=apply(master,{kind:'split',startUs:6100000});
    const earlier=proposeEdit(split,cut);
    const moved=apply(split,{kind:'move',from:0,to:1});
    assert.equal(sourceAt(moved,0),6100000);
    assert.equal(sourceAt(moved,3900000),5000000);
    const trimmed=apply(apply(moved,cut),{kind:'keep',startUs:5200000,endUs:7800000});
    assert.deepEqual(trimmed.segments,[{startUs:7681234,endUs:7800000},{startUs:5200000,endUs:6100000}]);
    assert.deepEqual(undoEdit(undoEdit(trimmed)),moved);
    assert.throws(()=>confirmEdit(undoEdit(moved),earlier));
    assert.throws(()=>confirmEdit(createEditPlan(master.startUs,master.endUs),earlier));
});

test('reject empty, invalid and no-op edits',()=>{
    for(const n of [-1,NaN,Number.MAX_SAFE_INTEGER+1,0.001]) assert.throws(()=>createEditPlan(n,100));
    for(const action of [{...cut,endUs:Infinity},{...cut,startUs:1},{...cut,endUs:6100000},
        {kind:'remove',startUs:5000000,endUs:10000000},{kind:'move',from:0,to:1},
        {kind:'split',startUs:5000000},{kind:'keep',startUs:5000000,endUs:10000000}])
        assert.throws(()=>proposeEdit(master,action),RangeError);
    assert.equal(undoEdit(master),master);
});

test('source tick oracle, including clocks near the safe integer limit',()=>{
    for(const start of [0,Number.MAX_SAFE_INTEGER-20]) {
        const original=Array.from({length:20},(_,i)=>i+start);
        for(let a=1;a<19;a++) for(let b=a+1;b<20;b++) {
            const plan=apply(createEditPlan(start,start+20),{kind:'remove',startUs:start+a,endUs:start+b});
            const moved=apply(plan,{kind:'move',from:1,to:0});
            const kept=[...original.slice(b),...original.slice(0,a)];
            assert.equal(moved.durationUs,kept.length);
            assert.deepEqual(kept.map((_,i)=>sourceAt(moved,i)),kept);
        }
    }
});

test('alternate tape hint needs a bracketed clock gap and a continuous B clock',()=>{
    const sample=(number,timeUs,gap='')=>({number,timeUs,gap});
    const c=[{a:sample(1,0),b:sample(3,90000),pair:0},
        {b:sample(4,130000)},{b:sample(5,170000)},
        {a:sample(2,120000,'clock'),b:sample(6,210000),pair:1}];
    const marker={kind:'unpaired',deck:'b',first:1,last:2};
    assert.deepEqual(alternateRange(c,marker,{}),{beforeUs:0,afterUs:120000,available:2});
    for (const state of [{seek:true},{skipped:[false,true]},{metadata:[{overview:true}]}])
        assert.equal(alternateRange(c,marker,state),null);
    for (const change of [r=>r.pop(),r=>r[3].a.gap='',r=>r[1].b.irregular=true,
        r=>r[3].b.timeUs+=3000,r=>r[3].pair=2,r=>r[2].b.number++]) {
        const rows=structuredClone(c);
        change(rows);
        assert.equal(alternateRange(rows,marker,{}),null);
    }
});
