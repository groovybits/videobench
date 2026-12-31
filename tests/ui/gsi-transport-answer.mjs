// SPDX-License-Identifier: LGPL-2.1-or-later
// Generated MPEG-TS packet scan and deliberately incomplete readings.
import assert from 'node:assert/strict';
import {directReportAnswer,reportFacts,transportErrorAnswer as answer} from '../../lab/videobench/gsi-browser.js';

const a={packets:297,cc:1,tei:1,errors:[1,1]};
const b={packets:100,cc:0,tei:4,errors:[4]};
const question='How many continuity errors are in Tape A?';
assert.equal(answer(question,{a,b}),'Tape A · 1 continuity error · 297 packets scanned.');
assert.equal(answer(question,{a,b},'transport.a'),answer(question,{a}));
assert.equal(answer('TEI flags on B?',{a,b}),'Tape B · 4 transport error indicators · 100 packets scanned.');
assert.match(answer('CC errors?',{a,b},'transport.b'),/Tape B · 0 continuity errors/);
assert.match(answer('CC and TEI errors?',{a,b},'transport.b'),/0 continuity errors · 4 transport error indicators/);
assert.match(answer('Transport errors on Deck A?',{a,b}),/Tape A · 1 transport error indicator ·/);
assert.match(answer('How many continuity counter errors?',{a}),/Tape A · 1 continuity error ·/);
assert.match(answer('Transport error indicators?',{a:{...a,tei:0}}),/0 transport error indicators/);
assert.match(answer('Count CC errors on B',{a}),/Tape B packet scan unavailable/);
assert.match(answer(question,{a,b},'transport.b'),/requested deck/);
assert.match(answer('How many CC errors does B have?',{a}),/Tape B packet scan unavailable/);
assert.match(answer('CC errors in tape-b?',{a}),/Tape B packet scan unavailable/);
assert.match(answer('CC errors on b?',{a}),/Tape B packet scan unavailable/);
assert.match(answer('CC errors?',{a,b}),/Specify Tape/);
assert.match(answer('CC errors on A and B?',{a,b}),/Choose one/);
assert.match(answer('TEI errors in Tape C?',{a}),/Specify Tape/);
assert.match(answer('TEI on PID 257?',{a}),/whole tape/);
assert.match(answer('CC errors?',{a},'program.a.101'),/Choose MPEG-TS/);
for (const bad of [undefined,null,false,-1,0.5,298,NaN,Infinity,'0']) {
    assert.match(answer(question,{a:{...a,cc:bad},b}),/continuity error count unavailable/);
    assert.match(answer('TEI on A?',{a:{...a,tei:bad},b}),/indicator count unavailable/);
}
for (const d of [null,{}, {...a,pending:true},{...a,packets:0}])
    assert.match(answer(question,{a:d,b}),/Tape A packet scan unavailable/);
for (const q of ['Turn on CC captions','Which program is on Tape A?','How many packets?',''])
    assert.equal(answer(q,{a,b}),null);
console.log('PASS separate CC and TEI counters, explicit zeros, unavailable scans, selected deck and scope.');

// Keep the manual text handoff separate from other model requests.
const opts={packetBreakdown:true};
const sample={packets:297,cc:2,tei:3,errors:[5],filename:'private.ts'};
const summary=reportFacts({mux:{a,b:sample}},opts);
assert.match(summary,/MPEG-TS A · 297 packets, 2 mux errors, 1 continuity error, 1 transport error indicator/);
assert.match(summary,/MPEG-TS B · 297 packets, 5 mux errors, 2 continuity errors, 3 transport error indicators/);
assert.doesNotMatch(summary,/private/);
assert.doesNotMatch(reportFacts({mux:{b:sample}}),/continuity error|transport error indicator/);
assert.match(reportFacts({mux:{b}},opts),/0 continuity errors, 4 transport error indicators/);
assert.doesNotMatch(reportFacts({mux:{b:{...sample,pending:true}}},opts),/continuity error|transport error indicator/);
for (const bad of [undefined,null,false,-1,0.5,298,NaN,Infinity,'0']) {
    assert.doesNotMatch(reportFacts({mux:{b:{...sample,cc:bad}}},opts),/continuity error/);
    assert.doesNotMatch(reportFacts({mux:{b:{...sample,tei:bad}}},opts),/transport error indicator/);
}
console.log('PASS opt-in report text keeps measured transport counts separate on both decks.');

const loss='How many packets were lost on the network on Tape B?';
const scans={a,b:sample};
for(const q of [loss,'Did B drop packets?', 'Network packet loss in Tape B?', 'Missing packets on deck-b?']) {
    const {text}=directReportAnswer(q,scans);
    assert.match(text,/Tape B · 2 continuity errors · 3 transport error indicators · 297 packets scanned\./);
    assert.match(text,/Network loss cannot be determined/);
    assert.doesNotMatch(text,/Tape A|\d+ (?:lost|missing|dropped)/);
}
assert.match(directReportAnswer('Packet loss?',scans,'transport.a').text,/Tape A · 1 continuity error · 1 transport error indicator/);
for (const [q,mux,focus,reason] of [
    [loss,{a},'',/Tape B packet scan unavailable/],
    [loss,{a,b:{...sample,failed:true}},'',/Tape B packet scan unavailable/],
    [loss,scans,'transport.a',/requested deck/],
    ['Packet loss?',scans,'',/Specify Tape/],
    ['Packet loss on A and B?',scans,'',/Choose one/]
]){
    const {text}=directReportAnswer(q,mux,focus);
    assert.match(text,reason);
    assert.doesNotMatch(text,/297/);
}
assert.match(directReportAnswer('Packets lost?',{b:{packets:297,cc:0}}).text,/0 continuity errors · transport error indicator count unavailable/);
assert.match(directReportAnswer('What does VMAF stand for?').text,/Video Multi-Method Assessment Fusion/);
for(const q of ['Why is VMAF low?',question,'How many packets were scanned?', 'How many frames dropped?', ''])
    assert.equal(directReportAnswer(q,scans),null);
console.log('PASS direct packet loss limits, deck scope and VMAF expansion');

// Feed generated 188-byte transport packets through the real meter in unaligned chunks.
const {createPacketMeter}=await import('../../lab/videobench/transport-picture.js');
function partial(n,sync=0x47) {
    const bytes=new Uint8Array(4*188+n).fill(255);
    for (let i=0;i<4;i++) bytes.set([0x47,1,0,16+i],188*i);
    if (n) bytes[4*188]=sync;
    const meter=createPacketMeter(bytes.length);
    meter.push(bytes.subarray(0,201));
    meter.push(bytes.subarray(201));
    const {packets,tail_bytes:tail}=meter.finish();
    return {packets,tail,scanBytes:bytes.length};
}
const tailQ='How many bytes are missing in the last partial TS packet?';
const end=partial(77), text=(d,q=tailQ)=>directReportAnswer(q,{b:d}).text;
assert.match(text(end),/Tape B · 77 bytes present in the final 188-byte packet\. 111 bytes needed to complete it\./);
assert.match(text(end),/does not establish network loss/);
assert.match(text(end,'How many full packets are present and how many bytes are missing to complete the tail?'),
    /77 bytes present.*111 bytes needed.*4 complete packets/);
assert.match(directReportAnswer('In video quality testing what does VMAF stand for and what does it compare?').text,
    /Video Multi-Method Assessment Fusion.*corresponding pictures/);
assert.match(text(end,'How many bytes are missing in a partial TS packet?'),/Tape B · 77 bytes present/);
assert.match(text(partial(1)),/1 byte present.*187 bytes needed/);
assert.match(text(partial(187)),/187 bytes present.*1 byte needed/);
assert.match(text(partial(0)),/No partial final packet/);
assert.throws(()=>partial(77,0),/Missing sync byte/);
for (const fields of [{tail:undefined},{tail:null},{tail:-1},{tail:188},{tail:0.5},{scanBytes:undefined},
    {packetBytes:192},{scanBytes:4*192+77},{scanBytes:4*204+77},{selectedCopy:true},{failed:true},{pending:true}]) {
    const reply=text({...end,...fields});
    assert.match(reply,/unavailable/);
    assert.doesNotMatch(reply,/111|needed to complete/);
}
assert.match(directReportAnswer(tailQ,{}).text,/Scan a tape/);
assert.match(directReportAnswer(tailQ,{a:end,b:end}).text,/Specify Tape/);
assert.match(directReportAnswer(tailQ,{a:end,b:partial(0)},'transport.b').text,/No partial/);
assert.match(text(end,tailQ+' Tape A').toLowerCase(),/tape a packet scan unavailable/);
assert.match(directReportAnswer(tailQ+' Tape B',{a:end,b:end},'transport.a').text,/requested deck/);
assert.doesNotMatch(text(end,'How much payload is missing from the final packet in bytes?'),/111|77 bytes/);
assert.doesNotMatch(text(end,'How many missing packets on B?'),/111|77 bytes/);
for (const other of ['How many bytes are in the audio?','How many bytes are in a frame?','How many packets are in the tape?'])
    assert.equal(directReportAnswer(other,{b:end}),null);
console.log('PASS partial TS, present vs needed, sync, zero, 192/204 refusal, unavailable and deck scope');
