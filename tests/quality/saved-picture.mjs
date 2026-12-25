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
