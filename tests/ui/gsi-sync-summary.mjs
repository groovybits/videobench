// SPDX-License-Identifier: LGPL-2.1-or-later
// Only synthetic display values. No audio decoding or timing calculation.
import assert from 'node:assert/strict';
import {measurementRows,fieldEvidence,reportSections} from '../../lab/videobench/gsi-browser.js';

globalThis.ResizeObserver=class {};
const {driftReadout}=await import('../../lab/videobench/console.js');
const shown=driftReadout(42.19,6250.4,4,7);
assert.equal(shown.time,'6.250 s');
assert.equal(shown.text,'Largest relative change +42.2 ms at A 6.250 s · 4 of 7 windows usable.');
assert.equal(driftReadout(0,0,2,2).text,'No relative change in usable windows · 2 of 2 windows usable.');
const display={...shown.reading,caption:'PRIVATE'};
const rows=(data=display)=>measurementRows({timing:'PRIVATE',drift:data});
const find=rows=>rows.find(row=>row.id==='sync.relative');
const row=find(rows());
assert.equal(row.value,42.2);
assert.equal(row.unit,'ms');
assert.equal(row.state,'estimated');
assert.deepEqual(row.source,{tab:'sync',anchor:'inspect-drift'});
assert.match(row.scope,/A 6\.250 s.*4 of 7/);
assert.match(row.explanation,/B.*later/);
assert.match(row.explanation,/absolute lip sync/);
const sections=reportSections(rows());
assert.equal(sections.length,1);
assert.equal(sections[0].evidence,fieldEvidence(row));
assert.doesNotMatch(JSON.stringify([row,sections]),/PRIVATE/);
assert.match(find(rows({...display,driftMs:-42.19})).explanation,/B.*earlier/);
const stable=find(rows({...display,driftMs:0,timeMs:0}));
assert.equal(stable.value,0);
assert.match(stable.scope,/A 0\.000 s/);
assert.doesNotMatch(stable.explanation,/earlier|later/);
assert.equal(find(measurementRows({})),undefined);
for (const patch of [{timeMs:NaN},{timeMs:-5},{driftMs:Infinity},{driftMs:null},
    {driftMs:'PRIVATE'},{usable:8},{usable:0},{total:0.5}]) {
    const missing=rows({...display,...patch});
    assert.equal(find(missing).value,null);
    assert.equal(reportSections(missing).length,0);
}
assert.equal(reportSections(measurementRows({timing:'PRIVATE'})).length,0);
console.log('PASS A/V report source, signed estimate, time and scope, zero, unavailable and privacy');
