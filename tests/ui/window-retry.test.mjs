// SPDX-License-Identifier: LGPL-2.1-or-later
import assert from 'node:assert/strict';
import test from 'node:test';
import {retryEdit} from './window-retry.mjs';

const sequence=(count,offset=0)=>Array.from({length:count},(_,i)=>({timeUs:offset+i*40000}));
const all=sequence(40).map((_,i)=>({reference:i,candidate:i,distance:i/10}));
const prior=all.filter((_,i)=>i!==17 && i!==20);
const decks=()=>[sequence(40),sequence(40,220000)];
const signal=new AbortController().signal;

test('two holes share a retry, preserving previous rows and original clocks',async()=>{
    const input=decks(), times=structuredClone(input);
    let probes=0;
    const result=await retryEdit(input,prior,async([a,b],starts)=>{
        assert.deepEqual(starts,{a:a[0].timeUs,b:b[0].timeUs});
        assert.equal(a.length,36);
        probes++;
        return all.slice(1,37).map((p,i)=>({...p,reference:i,candidate:i}));
    },signal);
    assert.deepEqual(input,times);
    assert.equal(probes,2);
    assert.deepEqual(result,all);
    for(const row of prior) assert.equal(result[row.reference],row);
});

test('a presentation interruption, time jump or clock change prevents probing',async()=>{
    for(const edit of [
        seq=>{seq[18].interrupted=true;},
        seq=>{seq[18].timeUs+=500;},
        seq=>{seq[18].timeUs=seq[17].timeUs;},
        seq=>seq.forEach((p,i)=>{p.timeUs+=500*i;})
    ]) {
        const input=decks();
        edit(input[1]);
        assert.deepEqual(await retryEdit(input,prior,()=>assert.fail('unexpected probe'),signal),prior);
    }
});

test('reject changed anchors, malformed rows, disagreements and missing old pairs',async()=>{
    for(const edit of [
        rows=>{rows[0].distance++;},
        rows=>{rows[16].distance=-1;},
        rows=>{rows[16].candidate=1;},
        rows=>{rows[16].reference=50;},
        rows=>{rows.splice(3,1);},
        (rows,reverse)=>{if(reverse) rows[19].distance++;}
    ]) {
        let calls=0;
        const out=await retryEdit(decks(),prior,async()=>{
            const rows=all.slice(1,37).map((p,i)=>({...p,reference:i,candidate:i}));
            edit(rows,calls++===1);
            return rows;
        },signal);
        assert.equal(calls,2);
        assert.deepEqual(out,prior);
    }
});

test('bounded retries and cancellation leave no partial result',async()=>{
    const sparse=prior.map(p=>p.reference<17?p:{...p,reference:p.reference+280,candidate:p.candidate+280});
    assert.deepEqual(await retryEdit([sequence(320),sequence(320)],sparse,
        ()=>assert.fail('oversize probe'),signal),sparse);
    const controller=new AbortController();
    await assert.rejects(retryEdit(decks(),prior,async()=>{
        controller.abort();
        return all;
    },controller.signal),{name:'AbortError'});
});

test('shift context only if at least eight earlier matches follow the cut',async()=>{
    for(const count of [7,8,11]) {
        const rows=sequence(80).map((_,i)=>({reference:i,candidate:i,distance:0}))
            .filter((_,i)=>i<30 || (i>=42 && i!==42+count));
        for (const shift of [false,true]) {
            const probes=[];
            const out=await retryEdit([sequence(80),sequence(80)],rows,async([a])=>{
                probes.push([a[0].timeUs/40000,a.length]);
                return [];
            },signal,shift);
            assert.deepEqual(out,rows);
            assert.deepEqual(probes,shift && count>=8?[[14,45+count],[42,33]]:[[14,45+count]]);
        }
    }
});
