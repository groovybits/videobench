// SPDX-License-Identifier: LGPL-2.1-or-later
import assert from 'node:assert/strict';
import {savedPreview} from '../../lab/videobench/ratings.js';
import {measuredTapeSettings,pictureMetrics} from '../../lab/videobench/result-store.js';
import {Element} from './saved-dom.mjs';

// A has an unmatched sample, B has a later gap. Both clocks start away
// from zero. Changing the viewed sample cannot create a new pair.
const preview={pairs:[[0,0],[2,1]],timesUs:[[900000,940000,980000],[1200000,1240000,1280000,1320000]],
    skipped:[true,false],partial:[false,false],truncated:[false,false],seek:false};
const first=[null,null,111250,25000,2000,0,0];
const gap=[null,null,140250,24000,5000,0,1];
const next=[1,3,131000,8000,3750,40000,0];
const picture={side:0,metric:'luma',decks:[[first,gap,next],[first,next,[...gap.slice(0,-1),2],next]]};
const settings={sides:['a','b'],startMs:[900,1200],lengthMs:null,picture,preview,
    readings:[[0,0],[3,5.25]],selection:{previewPair:1}};
const accepts=s=>measuredTapeSettings(s,[]);
assert(accepts(settings));
for (const [,metric] of pictureMetrics) assert(accepts({...settings,picture:{...picture,metric}}));
for (const mutate of [
    p=>p.decks[0].shift(),p=>delete p.decks[0][1],p=>p.decks[1][0][6]=1,
    p=>p.decks[0][1][5]=1,p=>p.decks[1][3][5]=120001,p=>p.decks[0][0][3]=255001,
    p=>p.decks[0][0][2]=NaN,p=>p.decks[0][2][1]=65,p=>p.decks[1][1][4]=100001,
    p=>p.side='b',p=>p.metric='unknown',p=>p.file='extra',p=>delete p.decks[0][0][1]
]) {
    const s=structuredClone(settings);
    mutate(s.picture);
    assert(!accepts(s),String(mutate));
}
const host=new Element(), original=structuredClone(settings);
savedPreview(host,settings,()=>assert.fail('Scrubbing must not autoplay or seek'));
const panel=host.all().find(n=>n.className==='saved-picture');
const slider=name=>host.all().find(n=>n['aria-label']===name);
const cursor=slider('Saved picture sample'),pair=slider('Saved preview pair'),pick=slider('Saved picture graph');
assert.equal(cursor.value,'3');
assert.equal(pair.value,'2');
const plot=panel.children.find(n=>n.path.length);
assert.deepEqual(plot.path.map(([op])=>op),['move','move','line']);
cursor.value='2';
cursor.oninput();
assert.match(cursor['aria-valuetext'],/A 2 · 0.940000 s · 140.25 code · Unpaired · Preview only · Capture gap/);
assert.equal(pair.value,'2');
pick.value='1:bits';
pick.onchange();
assert.equal(cursor.value,'2');
cursor.value='3';
cursor.oninput();
assert.match(cursor['aria-valuetext'],/No reading · Unpaired · Preview only · Clock gap/);
cursor.value='1';
cursor.oninput();
assert.equal(pair.value,'1');
assert.deepEqual(settings,original);
console.log('PASS picture scale, bounds, uneven clocks, gaps, linked cursor and unpaired samples');

// Compare the compact saved cursor with the live player for uneven and
// two-sided holes. No gap may target a verified row or out-of-range time.
const {reviewSteps}=await import('../../lab/videobench/scopes.js');
const {savedGap}=await import('../../lab/videobench/result-store.js');
const {reviewColumn}=await import('../../lab/videobench/ratings.js');
const clean={sides:['a','b'],startMs:[0,0],lengthMs:null};
for (const [left,right,rows] of [[6,7,[[1,0],[4,4]]],[4,4,[[0,0],[3,3]]],[3,4,[]],[2,2,[[0,0],[1,1]]]]) {
    const timesUs=[left,right].map(n=>Array.from({length:n},(_,i)=>i*40000));
    const {steps}=reviewSteps({pairs:rows.map(([reference,candidate])=>({reference,candidate})),
        sequences:timesUs.map(s=>s.map(timeUs=>({timeUs})))});
    const data={...clean,preview:{...preview,timesUs,pairs:rows}};
    for (let i=0;i<steps.length;i++) {
        const review={...data,selection:{gapStep:i}};
        assert.equal(accepts(review),steps[i].pair==null);
        if (steps[i].pair==null) assert.deepEqual(savedGap(review).indices,steps[i].indices);
    }
    for(const gapStep of [steps.length,steps.length+1,-1,null,'1',true,0.5])
        assert(!accepts({...data,selection:{gapStep}}));
}
const times=[0,40000,80000,120000,160000,200000,240000];
const hinted={...clean,preview:{...preview,skipped:[false,false],timesUs:[times,times.map(t=>t+2)],
    pairs:[[0,0],[3,3],[6,6]]},selection:{gapStep:2},readings:[[1,10],[2,20],[3,30]],
    likely:{reason:'similar-neighbors',starts:[1,4]}};
assert(accepts(hinted));
assert.deepEqual(savedGap(hinted),{step:2,indices:[2,2],likely:true});
for (const change of [
    s=>s.selection.previewPair=0,s=>s.likely=null,s=>s.likely.reason='time-only',s=>s.likely.private=1,
    s=>delete s.likely.starts[0],s=>s.likely.starts=[],s=>s.likely.starts=[4,1],s=>s.likely.starts=[1,1],
    s=>s.likely.starts=[2],s=>s.likely.starts=['1'],s=>s.preview.timesUs[1][1]++,
    s=>s.preview.pairs[1][1]=4,s=>s.preview.seek=true,s=>s.preview.partial[1]=true,
    s=>s.preview.skipped[0]=true,s=>s.preview.truncated[1]=true,s=>s.preview.timesUs[0].pop()
]) {
    const s=structuredClone(hinted); change(s);
    assert(!accepts(s),String(change));
}
const summary=reviewColumn(hinted);
assert.equal(summary.rows.get('Pairs'),'3');
assert.equal(summary.rows.get('Likely · unscored'),'4');
assert.equal(summary.rows.get('Unpaired A / B'),'4 / 4');
assert.equal(summary.rows.get('Saved gap'),'Likely pair · Unscored');
assert(!summary.rows.has('Hash distance'));
const gapHost=new Element(),seen=[];
savedPreview(gapHost,hinted,(index,gap)=>seen.push([index,gap]));
const find=label=>gapHost.all().find(n=>n.textContent===label);
find('View saved gap').click();
assert.deepEqual(seen,[[null,{step:2,indices:[2,2],likely:true}]]);
assert(find('Saved likely pair · Unscored'));
console.log('PASS one-sided, two-sided and likely gaps, verified anchors, unscored labels and invalid cursors');
