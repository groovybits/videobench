// Generated counters only. No media, model, DOM or network required.
import assert from 'node:assert/strict';
import {measuredSummary,reportOverview,reportSources,reportFacts,measuredAnswer,measurementRows,fieldEvidence} from '../../lab/videobench/gsi-browser.js';
const multiplex={mux:{a:{packets:137,pids:14,programs:3,tail:37,errors:[0],name:'private',videos:[{codec:'hidden'}]}}};
assert.match(reportFacts(multiplex),/137 packets, 0 mux errors, 3 programs, 14 PIDs/);
assert.match(measuredAnswer('How many programs?',multiplex),/3 programs, 14 PIDs/);
assert.doesNotMatch(reportFacts(multiplex),/private|hidden/);

const result={
    sequences:[Array(80),Array(70)],pairs:Array(52),gaps:Array(4),
    metadata:[{callbackMisses:16},{callbackMisses:21}],
    audioTracks:[null,null]
};
const quality={
    count:91,referenceCount:100,candidateCount:100,scaled:true,target:[360,640],
    means:{neg:89.423,v1:93.8058,legacy:92.3}
};
const data={result,quality};
const before=structuredClone(data);
const summary=measuredSummary('Summary please',data);
assert.match(summary,/52 pairs from 80 samples on A and 70 on B/);
assert.match(summary,/callbacks missed 16 on A and 21 on B/);
assert.match(summary,/Full-file VMAF scored 91\/100 \(91\.0%\) per deck\. 9 unscored per deck/);
assert.match(summary,/360×640 · NEG 89\.42 · v1 93\.81 · Legacy 92\.30/);
assert.match(summary,/No audio readings/);
assert.match(summary,/Inspect gap pictures/);
assert.doesNotMatch(summary,/dropped|missing frames|confirmed loss/i);
for (const request of ['A brief summary, please!', 'Summarise this', 'Overview of the results',
    'Please give me a short summary of my report', 'Can you summarize the comparison?', 'sum up'])
    assert.equal(measuredSummary(request,data),summary);
for (const request of ['', 'Are frames missing?', 'Summary of the audio', 'What about the transport clock?'])
    assert.equal(measuredSummary(request,data),null);
assert.deepEqual(data,before);
assert.equal(measuredSummary('summary',{}),null);
const unequal=measuredSummary('summary',{
    result:{...result,metadata:[{fileDecode:true},{fileDecode:true}],audioTracks:[null,{}]},
    quality:{...quality,candidateCount:130,hlg:true}
});
assert.match(unequal,/File-decoded preview/);
assert.match(unequal,/91\/100 \(91\.0%\) on A and 91\/130 \(70\.0%\) on B/);
assert.match(unequal,/HLG signals only/);
assert.match(unequal,/Audio measured on B/);
assert.doesNotMatch(unequal,/callbacks|per deck/);
const noPairs=measuredSummary('Summary',{result:{...result,pairs:[],identical:true}});
assert.match(noPairs,/16 on both decks/);
assert.match(noPairs,/Check that both decks cover the same scene/);
assert.doesNotMatch(noPairs,/21 on B|VMAF|Inspect gap pictures/);
const noQuality=measuredSummary('summary',{result:{...result,metadata:[{callbackMisses:3,clockCorrections:1}]}});
assert.doesNotMatch(noQuality,/callbacks|VMAF/);
assert.match(noQuality,/both files/);
console.log('PASS measured summaries distinguish preview callbacks, scored coverage, audio availability and HLG limits.');

const full={
    ...result,metadata:[
        {...result.metadata[0],duration:20,bytes:10000000},
        {...result.metadata[1],duration:20.1,bytes:5025000}
    ]
};
const overview=reportOverview({result:full,quality});
assert.match(overview,/50\.0% lower than A’s, including audio and container overhead/);
assert.match(overview,/52 pairs \(65\.0% of A and 74\.3% of B\)/);
assert.match(overview,/callbacks missed 16 on A and 21 on B/);
assert.match(overview,/Full-file VMAF NEG averaged 89\.42 on 91 pairs, with 9 unscored per deck/);
assert.match(overview,/do not prove frame loss/);
assert.match(reportOverview({result:{...full,metadata:full.metadata.slice().reverse()}}),/100\.0% higher/);
assert.match(reportOverview({result}),/No VMAF score/);
for (const overrides of [{truncated:[false,true]},{partial:[true,false]},
    ...[{duration:15},{analysisDuration:2},{duration:0},{bytes:NaN},{bytes:'private.mov'},{remote:true},{ts:true}]
        .map(patch=>({metadata:[full.metadata[0],{...full.metadata[1],...patch}]}))]) {
    const text=reportOverview({result:{...full,...overrides}});
    assert.doesNotMatch(text,/bitrate|private|NaN|Infinity/);
}
assert.equal(reportOverview({}),'');
assert.equal(reportOverview({quality:{...quality,means:{neg:'private.mov'}}}),'');
assert.match(reportOverview({mux:{a:{packets:30,errors:[1,3]}}}),/30 packets, 4 mux errors/);
assert.match(reportOverview({quality:{...quality,hlg:true,candidateCount:102}}),/HLG signal only.*9 unscored on A and 11 on B/);
assert.doesNotMatch(reportOverview({result:{...full,metadata:[{callbackMisses:'private.mov'},{callbackMisses:10,clockCorrections:1}]}}),/callbacks|private/);
console.log('PASS report overview rates, full-file limits, scored and preview coverage, missing and invalid readings.');

const compression=measuredAnswer('summarize the compression efficiency',{result:full});
assert.match(compression,/4000 kb\/s and B 2000 kb\/s.*50\.0% lower.*Run VMAF/);
const partial={result:{...full,partial:[true,false]}};
assert.doesNotMatch(measuredAnswer('Compare bitrates',partial),/kb\/s|50\.0% lower/);
assert.match(measuredAnswer('What about the sound?',{timing:'No relative change.'}),/No relative change/);
const combined='How many pairs matched? What is the largest change in audio timing?';
const timing='Largest relative change +125.0 ms at A 1.700 s.';
const comparison=measuredAnswer(combined,{result,timing});
assert.match(comparison,/Preview matched 52 pairs/);
assert.match(comparison,/Largest relative change \+125\.0 ms/);
assert.match(measuredAnswer(combined,{result}),/Preview matched 52 pairs.*timing.*unavailable/);
assert.doesNotMatch(measuredAnswer(combined,{timing}),/Preview matched/);
const facts=reportFacts({result:{...full,name:'private.mov'},quality});
assert.match(facts,/A 4000, B 2000/);
assert.doesNotMatch(facts,/private|mov\b/);
console.log('PASS compression efficiency, comparable file boundaries and A/V timing.');

// Only measurements supplied to the writer can open an evidence destination.
const readings={result:{...full,audioTracks:[{},{}]},quality,timing:'One shared window',
    mux:{a:{packets:0},b:{packets:137,errors:[0],tail:37}}};
const unchanged=reportFacts(readings);
const refs=reportSources(readings);
assert.deepEqual(refs.map(r=>r.label),['Preview · 52 pairs','4 gap ranges','File bitrates','VMAF · 91 pairs',
    'Audio · A + B','A/V drift','TS B · 137 packets','TS B · 37 trailing bytes']);
assert.deepEqual(refs.map(r=>r.tab),['report','report','streams','vmaf','audio','sync','ts','ts']);
assert.deepEqual(refs.slice(-2).map(r=>[r.side,r.kind]),[['b','mux'],['b','tail']]);
assert.equal(reportFacts(readings),unchanged);
assert.deepEqual(reportSources({}),[]);
assert.deepEqual(reportSources({result:{...full,reason:'Inspect'},quality:{...quality,count:101}}).map(r=>r.label),['Sample counts']);
assert.deepEqual(reportSources({result:{...full,pairs:[]}}).map(r=>r.label),['Preview · 0 pairs']);
assert.deepEqual(reportSources(partial).map(r=>r.label),['Preview · 52 pairs','4 gap ranges']);
assert.deepEqual(reportSources({result:{...full,proxy:true}}).map(r=>r.label),['Preview · 52 pairs','4 gap ranges']);
console.log('PASS evidence links separate preview from VMAF and preserve deck and file boundaries.');

// Packet sections use the same one-based position as the inspector. The
// first of two equal peaks wins. Counts alone cannot diagnose a network.
const bins=Array(96).fill(0);
bins[0]=1;
bins[4]=bins[95]=2;
const scan={mux:{a:{packets:960,errors:bins,name:'private',services:[{program:4,name:'hidden'}]},
    b:{packets:200,errors:[0,0,1],tail:37}}};
const scanBefore=structuredClone(scan);
const question='What do the transport stream errors mean?';
const transportAnswer=measuredAnswer(question,scan);
for (const text of [reportOverview(scan),reportFacts(scan),measuredSummary('overview',scan),transportAnswer]) {
    assert.match(text,/TS A · 960 packets.*5 mux errors\. Check packet section 5 of 96 \(2 of 5 mux errors\)/);
    assert.match(text,/TS B · 200 packets.*1 mux error\b.*Check packet section 3 of 3\./);
    assert.doesNotMatch(text,/private|hidden|96 of 96|seconds/);
}
assert.match(transportAnswer,/affected PIDs.*cannot establish network loss/);
const [first,second]=measurementRows(scan);
assert.equal(first.value,5);
assert.match(fieldEvidence(first),/packet section 5 of 96/);
assert.match(fieldEvidence(second),/packet section 3 of 3/);
assert.deepEqual([first.source,second.source],reportSources(scan).slice(0,2).map(({label,...target})=>target));
assert.deepEqual(scan,scanBefore);

const clean={mux:{a:{packets:120,errors:[0,0]}}};
assert.match(measuredAnswer(question,clean),/0 mux errors.*PCR spacing/);
assert.doesNotMatch(reportOverview(clean),/packet section/);
const boundary=measuredAnswer(question,multiplex);
assert.match(boundary,/37 trailing bytes.*where the recording ended/);
assert.doesNotMatch(boundary,/section|affected PIDs/);
for (const errors of [undefined,[],[0,,1],[-1,2],[0.5],[NaN],[Infinity],['private'],[Number.MAX_SAFE_INTEGER,1]]) {
    const invalid={mux:{a:{packets:120,errors,tail:'hidden'}}};
    for (const text of [measuredAnswer(question,invalid),reportFacts(invalid)]) {
        assert.match(text,/120 packets/);
        assert.doesNotMatch(text,/mux error|packet section|PCR spacing|private|hidden|trailing bytes|NaN|Infinity/);
    }
    assert.deepEqual(measurementRows(invalid),[]);
}
console.log('PASS packet graph peaks, deck-specific links, tied counts, clean scans, partial tails and invalid counters.');
