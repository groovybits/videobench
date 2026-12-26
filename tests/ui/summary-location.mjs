// SPDX-License-Identifier: LGPL-2.1-or-later
// Synthetic packet counts and file positions. No media, model or network.
import assert from 'node:assert/strict';
import {fieldEvidence,measuredSummary,measurementRows,reportFacts,reportOverview,reportSources} from '../../lab/videobench/gsi-browser.js';
import {packetFinding} from '../../lab/videobench/packet-finding.js';

const scan=(tail,errors=[0,0,0])=>({packets:120,tail,errors});
const report={mux:{a:scan(0),b:scan(37)}};
function locate(side,expected) {
    const row=measurementRows(report).find(r=>r.id==='transport.'+side);
    const {packets,errors,tail}=report.mux[side];
    const firstFaults=errors.map((n,i)=>n?{packet:i*40,pid:52,kind:'tei'}:null);
    const event=packetFinding(side,{data:{packets,errors,firstFaults,tail_bytes:tail}},null,row.source.kind);
    console.log(side,reportOverview(report),row.source.kind,event?.text);
    assert.equal(row.source.side,side);
    assert.equal(row.source.kind,expected);
    assert.equal(row.unit,row.value===1?'mux error':'mux errors');
    assert.ok(reportSources(report).some(r=>r.side===side && r.kind===expected));
    return {row,event};
}

for (const [side,tail] of [['b',37],['a',1],['b',187]]) {
    report.mux={a:scan(0),b:scan(0),[side]:scan(tail)};
    const {row,event}=locate(side,'tail');
    assert.equal(row.value,0);
    assert.equal(event.byte,120*188);
    assert.equal(event.bin,null);
    const label=tail+' trailing byte'+(tail===1?'':'s');
    for (const text of [reportOverview(report),fieldEvidence(row),measuredSummary('summary',report),reportFacts(report)]) {
        assert.equal(text.split(label).length,2,text);
        assert.doesNotMatch(text,/packet section|PCR spacing|1 trailing bytes/);
    }
}
report.mux.b=scan(37,[0,2,2]);
const {row,event}=locate('b','mux');
assert.equal(row.value,4);
assert.equal(event.bin,1);
assert.equal(event.packet,40);
assert.match(fieldEvidence(row),/packet section 2 of 3/);
assert.match(reportOverview(report),/37 trailing bytes/);
for (const tail of [0,-1,188,1.5,'37',null]) {
    report.mux={a:scan(tail)};
    assert.equal(locate('a','mux').event,null);
    assert.doesNotMatch(reportOverview(report),/trailing byte|recording end/);
}
report.mux.b=scan(37,[]);
assert.ok(!measurementRows(report).some(r=>r.id==='transport.b'));
assert.doesNotMatch(reportOverview(report),/MPEG-TS B[^.]*0 mux errors/);
console.log('PASS deck switches, file offsets, byte units, peak priority, ties, invalid tails and absent counters.');
