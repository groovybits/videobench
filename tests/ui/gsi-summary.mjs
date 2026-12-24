// Generated counters only. No media, model, DOM or network required.
import assert from 'node:assert/strict';
import {measuredSummary} from '../../lab/videobench/gsi-browser.js';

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
