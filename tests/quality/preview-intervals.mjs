// SPDX-License-Identifier: LGPL-2.1-or-later
// Generated RGB previews only.
import {mountPreview,previewIntervals,previewSeries} from '../../lab/videobench/preview.js';
import assert from 'node:assert/strict';
const sample=(i,value,interrupted=false)=>({timeUs:i*100000,interrupted,image:{width:1,height:1,data:new Uint8ClampedArray([value,value,value,255])}});
const series=(a,b,pairs)=>previewSeries({sequences:[a,b],pairs:pairs.map(([reference,candidate])=>({reference,candidate,mse:0}))}).columns;
const track=values=>values.map((v,i)=>sample(i,v));
const pairs=Array.from({length:15},(_,i)=>[i,i]);
const a=track([0,0,0,80,80,80,0]), b=track([0,0,80,0,80,0,0]);
const cols=series(a,b,pairs.slice(1,6));
assert.deepEqual(previewIntervals(cols).map(r=>[r.kind,r.scope,r.decks,r.points]),
  ['unpaired:a:1','unpaired:b:1','paired:both:1','paired:a:1','paired:b:1','paired:b:1','unpaired:a:1','unpaired:b:1']
    .map(s=>{const [scope,deck,n]=s.split(':');return ['nearBlack',scope,deck,Number(n)]}));
const moving=pairs.map(([i])=>sample(i,70+i*3)),still=pairs.map(([i])=>sample(i,128));
let frozen=previewIntervals(series(moving,still,pairs));
assert.deepEqual(frozen.map(x=>[x.scope,x.decks,x.first,x.points]),[['paired','b',5,10]]);
assert.equal(previewIntervals(series(still,still,pairs))[0].decks,'both');
const withGap=series(moving,still,pairs.filter(([i])=>i!==7));
frozen=previewIntervals(withGap);
assert.deepEqual(frozen.map(r=>[r.scope,r.points]),[['paired',2],['unpaired',1],['insufficient_history',5],['paired',2]]);
assert.equal(frozen.at(-1).aStartUs,1300000);
assert.equal(frozen.at(-1).bLastUs,1400000);
moving[8].interrupted=true;
assert.deepEqual(previewIntervals(series(moving,still,pairs)).map(r=>[r.scope,r.points]),
  [['paired',3],['insufficient_history',5],['paired',2]]);
assert.equal(previewIntervals(series(a,b,[])).every(r=>r.scope==='unpaired'),true);

// Even when B has 500 ms of still history, slow progress on A must not
// establish a difference until A has half a second of continuous pairs too.
const faster=moving.map((s,i)=>({...s,timeUs:i*50000,interrupted:false}));
assert.deepEqual(previewIntervals(series(faster,still,pairs)).map(r=>[r.scope,r.first,r.points]),
  [['insufficient_history',5,5],['paired',10,5]]);
const black=track(Array(15).fill(16));
const csv=(a,b,map)=>{
  const [header,...rows]=mountPreview(null).exportRows({
    sequences:[a,b],pairs:map.map(([reference,candidate])=>({reference,candidate,mse:0})),
    seek:false,partial:[false,false],skipped:[false,false],
  });
  const keys=header.split(',');
  assert.equal(rows.length,a.length+b.length);
  return rows.map(row=>{
    const values=row.split(',');
    assert.equal(values.length,keys.length);
    return Object.fromEntries(keys.map((key,i)=>[key,values[i]]));
  });
};
const rows=csv(faster,black,pairs);
for (const i of [0,15]) {
  assert.equal(rows[i].pair,'1');
  assert.equal(rows[i].near_black_run,'1');
  assert.equal(rows[i].near_black_scope,'paired');
  assert.equal(rows[i].near_black_decks,'b');
  assert.equal(rows[i].still_run,'');
  assert.equal(rows[i+5].still_scope,'insufficient_history');
  assert.equal(rows[i+10].still_scope,'paired');
  assert.equal(rows[i+10].still_decks,'b');
  assert.equal(rows[i+10].near_black_run,'1');
  assert.equal(rows[i+10].still_run,'3');
}
const unpaired=csv(black,black,pairs.slice(1,-1));
assert.deepEqual(unpaired.filter(row=>!row.pair).map(row=>[row.deck,row.sample,row.near_black_scope,row.near_black_decks]),
  [['A','1','unpaired','a'],['A','15','unpaired','a'],['B','1','unpaired','b'],['B','15','unpaired','b']]);
assert.equal(unpaired[1].near_black_decks,'both');
assert.equal(unpaired[1].near_black_run,unpaired[16].near_black_run);
assert.equal(unpaired[6].still_decks,'both');
assert.equal(unpaired[14].still_scope,'unpaired');
assert.equal(csv([],black,[]).every(row=>!row.pair && row.near_black_scope==='unpaired'),true);
console.log('Preview intervals passed both decks, A/B only, unpaired heads and tails, gaps, clock history, simultaneous flags and CSV.');
