// SPDX-License-Identifier: LGPL-2.1-or-later
// Synthetic PCM only. No media files, model, DOM or network required.
import assert from 'node:assert/strict';
import {createMeter} from '../../lab/videobench/audio-meter.js';
import {measuredSummary,measurementRows,reportFacts,reportSections} from '../../lab/videobench/gsi-browser.js';

const data=(...audioTracks)=>({result:{audioTracks}});
const summary=(...tracks)=>measuredSummary('summary',data(...tracks));
const track=(start,sample)=>{
    const meter=createMeter(8000,0.125);
    meter.push([new Float32Array(1000).fill(sample)]);
    return {...meter.result(),start};
};
const a=track(0,-0.5),b=track(7.25,1);
const both=data(a,b);
const facts=reportFacts(both);
assert.ok(facts.includes('Audio measured on A and B.'));
assert.ok(facts.includes('Sample peak A -6.02 dBFS over 0–0.125 s.'));
assert.ok(facts.includes('Sample peak B 0 dBFS over 7.25–7.375 s.'));
for (const [side,peak,interval] of [['a',-6.02,'0–0.125 s'],['b',0,'7.25–7.375 s']]) {
    const row=measurementRows(both).find(r=>r.id==='audio.'+side);
    assert.equal(row.value,peak);
    assert.equal(row.unit,'dBFS');
    assert.equal(row.scope,'Measured audio over '+interval);
    assert.deepEqual(row.source,{tab:'audio',anchor:'audio-panel',side,samplePeakDb:peak});
}
const section=reportSections(measurementRows(both)).find(s=>s.title==='Audio');
assert.match(section.evidence,/Sample peak A · -6.02 dBFS.*over 0–0.125 s/);
assert.match(section.evidence,/Sample peak B · 0 dBFS.*over 7.25–7.375 s/);
// Real zero samples from the meter are distinct from a missing or invalid reading.
const silent=track(1,0);
assert.match(summary(null,silent),/B · Digital silence over 1–1.125 s/);
assert.doesNotMatch(summary(null,silent),/Infinity|dBFS|unavailable/);
const silence=measurementRows(data(null,silent)).find(r=>r.id==='audio.b');
assert.equal(silence.value,'Digital silence');
assert.equal(silence.source.side,'b');
assert.equal(silence.unit,'');
assert.equal(summary(null,null),'No audio readings.');
assert.equal(summary(null,{peakDb:-3,start:'hidden',duration:1}),'Audio measured on B. Sample peak B -3 dBFS.');
for (const peakDb of [null,undefined,NaN,Infinity,-Infinity,'hidden']) {
    const missing={peakDb,start:0,duration:2};
    assert.equal(summary(missing,null),'Audio measured on A. Sample peak A unavailable.');
    assert.equal(measurementRows(data(missing,null)).some(r=>r.id==='audio.a'),false);
}
assert.doesNotMatch(summary({...a,duration:0},{...b,start:Infinity}),/over|Infinity/);
console.log('PASS per-deck sample peaks, measured intervals, source links and unavailable readings.');
