import test from 'node:test';
import assert from 'node:assert/strict';
import {likelyCopyPairs, reviewSteps} from '../lab/videobench/scopes.js';

// Two weak neighbors between verified pairs. A one-level green change
// simulates encoding, while the red channel still distinguishes their order.
function fixture() {
    const sequences=[0,1].map(side=>[12,40,80,81,120,170].map((red,i)=>({
        timeUs:Math.round(i*1e6/24),
        image:{width:2,height:1,data:Uint8ClampedArray.of(red,90+side,40,255,24,96,122,255)}
    })));
    return {
        sequences,
        pairs:[0,1,4,5].map(i=>({reference:i,candidate:i,distance:1})),
        metadata:sequences.map(s=>({decoded:s.length})),
        windowCoverage:sequences.map(s=>new Uint8Array(s.length).fill(1))
    };
}

test('ordered neighbors get two review hints without changing any verified pair or gap',()=>{
    const data=fixture();
    data.sequences[1][2].timeUs+=2;
    const original=structuredClone(data);
    assert.deepEqual(likelyCopyPairs(data),new Map([2,3].map(i=>[i,{candidate:i,reason:'similar-neighbors'}])));
    assert.deepEqual(data,original);
    const {steps,gaps}=reviewSteps(data);
    assert.deepEqual(gaps,[2]);
    assert.deepEqual(steps.slice(2,4).map(s=>s.pair),[null,null]);
});

for (const side of [0,1]) {
    test('a missing picture or unexamined sample on deck '+side+' stays unresolved',()=>{
        const missing=fixture();
        missing.sequences[side].splice(2,1);
        missing.metadata[side].decoded--;
        assert.equal(likelyCopyPairs(missing).size,0);
        const unchecked=fixture();
        unchecked.windowCoverage[side][3]=0;
        assert.equal(likelyCopyPairs(unchecked).size,0);
    });

    test('swapped pictures with unchanged clocks or identical neighbors on deck '+side+' give no hints',()=>{
        const data=fixture(), frames=data.sequences[side];
        [frames[2].image,frames[3].image]=[frames[3].image,frames[2].image];
        assert.equal(likelyCopyPairs(data).size,0);
        frames[3].image=structuredClone(frames[2].image);
        assert.equal(likelyCopyPairs(data).size,0);
    });

    test('clock mismatch anywhere on deck '+side+' invalidates the copy assumption',()=>{
        for (const index of [2,5]) {
            const data=fixture();
            data.sequences[side][index].timeUs+=3;
            assert.equal(likelyCopyPairs(data).size,0);
        }
    });
}

test('equally plausible orders and unrelated pictures that still favor direct order get no hints',()=>{
    const tied=fixture();
    for (const i of [2,3]) tied.sequences[1][i].image.data[0]+=2;
    assert.equal(likelyCopyPairs(tied).size,0);
    const unrelated=fixture();
    for (const i of [2,3]) unrelated.sequences[1][i].image.data[2]=240;
    assert.equal(likelyCopyPairs(unrelated).size,0);
});

test('a missing anchor, shifted alignment or incomplete decode blocks suggestions',()=>{
    for (const change of [
        data=>data.pairs.splice(2,1),
        data=>data.pairs[3].candidate--,
        data=>data.metadata[0].decoded++,
        data=>{data.metadata[1].seek=true;},
        data=>{data.metadata[0].overview=true;},
        data=>{data.metadata[1].scan={active:true};},
        data=>{delete data.windowCoverage;}
    ]) {
        const data=fixture();
        change(data);
        assert.equal(likelyCopyPairs(data).size,0);
    }
});
