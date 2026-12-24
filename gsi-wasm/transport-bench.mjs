// SPDX-License-Identifier: LGPL-2.1-or-later
// node gsi-wasm/transport-bench.mjs [--cases | --audio-label]
// Offline English note selection. No media, diagnoses or delivery latency measurements.
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {readFileSync} from 'node:fs';
import {cpus} from 'node:os';
import {performance} from 'node:perf_hooks';
import {createRanker} from '../lab/videobench/engine/gsi-inference.js';

const read = file => readFileSync(new URL('../lab/videobench/engine/'+file,import.meta.url));
const digest = bytes => createHash('sha256').update(bytes).digest('hex');
const option = process.argv[2];
assert.ok(process.argv.length<=3 && [undefined,'--cases','--audio-label'].includes(option),
    'Usage: node gsi-wasm/transport-bench.mjs [--cases | --audio-label]');

// Keep these passages independent of production copy changes.
const notes = {
    noPairs:'Video frame alignment failed. No matching pictures were found between the two videos.',
    gap:'The video has unpaired pictures. Check missing or skipped video frames, a jump, a gap, a freeze or an edit in playback.',
    aligned:'Video frames matched. Inspect the aligned pictures in the filmstrip for motion or visual changes.',
    audio:'Audio sync and timing. Check for a delay, late sound, voices out of sync with lips, or audio drift.',
    muxError:'MPEG transport stream packet errors. Inspect continuity, corrupted TS packets and affected PIDs.',
    muxClear:'Transport stream analysis found no errors. Check packet timing and PCR clock spacing in the MPEG TS recording.',
    tail:'The recording ends with an incomplete transport packet. Check for a truncated file or extra bytes at the end.',
    qualityGap:'VMAF video quality score excludes unmatched picture pairs. Check missing frames and how much video was scored.',
    quality:'VMAF measures picture quality. Check the worst compressed frame for blurry details and visible image artifacts.'
};
const alternate = 'Audio sync, timing and A/V offset. Check for a delay, late sound, voices out of sync with lips, or audio drift.';
const experiment = option==='--audio-label';
// Frozen v1. Each row asks which existing report note to open first.
// An HLS question refers only to evidence from a stored segment or rendition.
// A TS recording cannot establish network arrivals or end-to-end latency.
const menus = [
    ['gap','audio','muxError','tail','qualityGap'],
    ['aligned','audio','muxClear','tail','quality'],
    ['noPairs','audio','muxError','tail','quality'],
    ['gap','audio','muxClear','tail','qualityGap'],
    ['aligned','audio','muxError','tail','quality']
];
const rows = [
    ['TS',0,'muxError','Which PIDs show a continuity counter jump in the MPEG transport stream?'],
    ['TS',2,'muxError','The TEI flag is set on a packet. Where are transport errors listed?'],
    ['TS',4,'muxError','Where should I check a break in continuity on the video PID?'],
    ['PCR',1,'muxClear','No mux errors were counted. How do I inspect PCR spacing?'],
    ['PCR',3,'muxClear','Where can I review the time between successive program clock references?'],
    ['PCR',1,'muxClear','Which note covers packet timing in this clean MPEG-TS recording?'],
    ['Capture',0,'tail','What does the partial 188-byte packet at the end of this recording mean?'],
    ['Capture',1,'tail','Why are there 37 extra bytes after the last complete TS packet?'],
    ['Capture',2,'tail','Did the recorder stop in the middle of its final packet?'],
    ['AV',3,'audio','The voice is later than the lips. Where can I inspect the relative audio delay?'],
    ['AV',4,'audio','Does sound drift further behind the picture as playback continues?'],
    ['AV',0,'audio','Where is the A/V offset between the two feeds measured?'],
    ['Preview',3,'gap','There is a jump between matched pictures. How can I review the skipped previews?'],
    ['Preview',2,'noPairs','Neither video has a single accepted pair. Where do I check failed frame alignment?'],
    ['Preview',1,'aligned','The pictures line up. Can I look at movement on the filmstrip?'],
    ['VMAF',4,'quality','Where is the lowest VMAF score for a compressed picture?'],
    ['VMAF',1,'quality','Which quality result helps me inspect blurred text and blocky detail?'],
    ['VMAF',2,'quality','How do I inspect the worst frame in the quality report?'],
    ['Coverage',0,'qualityGap','Did unmatched pictures count toward the VMAF score?'],
    ['Coverage',3,'qualityGap','How much of the video contributed to the quality measurement?'],
    ['Coverage',0,'qualityGap','Which frames did VMAF leave out of the comparison?'],
    ['Streaming',4,'muxError','Where can I inspect PID continuity errors in this saved HLS segment?'],
    ['Streaming',1,'tail','Does the downloaded HLS segment end with an incomplete TS packet?'],
    ['Streaming',3,'gap','The stream switched renditions. Where can I see unpaired preview frames near the switch?']
];
const cases = rows.map(([topic,menu,expected,question],i)=>{
    // Rotate the display order so selecting a fixed menu position is a poor shortcut.
    const keys = menus[menu].map((_,j)=>menus[menu][(i+j)%menus[menu].length]);
    const passages = keys.map(k=>experiment && k==='audio' ? alternate : notes[k]), expectedIndex = keys.indexOf(expected);
    assert.ok(expectedIndex>=0 && passages.every(Boolean) && question.length<=160);
    return {id:'ts-v1-'+String(i+1).padStart(2,'0'),topic,question,keys,passages,expected,expectedIndex};
});
assert.equal(new Set(cases.map(c=>c.question)).size,24);
const fixtures = JSON.stringify(cases);
assert.equal(digest(fixtures),experiment ?
    'a0f1ecd737b8bc248494d1f343c1451fb5edc71d4f55109b3a003c6223ce09e8' :
    'c29f706a94c9b828ffde134535cd84c866b523986f8a566cc9a05cc9495ea2f2',
    'The questions, menus or descriptions changed. Version the benchmark before comparing results.');
if (option==='--cases') {
    console.log(fixtures);
} else {
    const start = performance.now();
    const model = read('gsi-v1.bin'), wasm = read('gsi.wasm');
    const modelHash = digest(model), wasmHash = digest(wasm);
    assert.equal(modelHash,'a50831fa80dfd9f9fcd6504b4f72d90bc9fec8e6e862adce7a35df3bb9283e36');
    assert.equal(wasmHash,'d29e1308c67884bbf12b6a41181bb9b1be3e80a602e82e4934c236b73859761d');
    const rank = await createRanker(model,wasm);
    const loaded = performance.now();
    // A fresh instance, filesystem cache unspecified. First inference and one
    // warmup pass are excluded from all warmed percentiles.
    const infer = ({question,passages})=>rank(question,passages);
    await infer(cases[0]);
    const first = performance.now();
    for (const item of cases) await infer(item);
    const rounds = 3, times = [], results = [];
    for (let round=0;round<rounds;round++) {
        for (const [i,item] of cases.entries()) {
            const before = performance.now(), scores = await infer(item);
            times.push(performance.now()-before);
            assert.ok(scores.length===item.keys.length && scores.every(Number.isFinite));
            const selected = item.keys[scores.indexOf(Math.max(...scores))];
            if (round) assert.equal(selected,results[i].selected,'Non-repeatable ranking');
            else results.push({id:item.id,topic:item.topic,expected:item.expected,selected,correct:selected===item.expected});
        }
    }
    times.sort((a,b)=>a-b);
    const ms = value=>Number(value.toFixed(3));
    const percentile = p=>ms(times[Math.ceil(times.length*p)-1]);
    const summarize = items=>{
        const correct = items.filter(r=>r.correct).length;
        return {correct,total:items.length,top1:correct/items.length};
    };
    const topics = [...new Set(results.map(r=>r.topic))];
    // Separately drafted examples. Exclude them from the 24-case result and timing.
    const exploratory = [];
    if (experiment) {
        for (const [menu,expected,question] of [
            [0,'audio','Which feed has the soundtrack ahead of the picture?'],
            [1,'audio','Where can I check lip-sync drift in milliseconds?'],
            [2,'audio','How far does the voice lag the mouth movement?'],
            [3,'audio','How can I compare sound timing across renditions?'],
            [3,'muxClear','How stable is the PCR timing between transport packets?'],
            [0,'muxError','Which feed shows a discontinuity in the stream counter?'],
            [4,'qualityGap','How many matched frames went into the VMAF score?'],
            [2,'tail','Where is the final partial packet in the saved stream?']
        ]) {
            const {keys,passages} = cases[menu];
            assert.ok(keys.includes(expected));
            const pick = async texts=>{
                const scores = await rank(question,texts);
                assert.ok(scores.length===keys.length && scores.every(Number.isFinite));
                return keys[scores.indexOf(Math.max(...scores))];
            };
            exploratory.push({question,expected,original:await pick(keys.map(k=>notes[k])),revised:await pick(passages)});
        }
    }
    console.log(JSON.stringify({
        benchmark:experiment?'transport-v1-audio-label':'transport-v1',
        casesSha256:digest(fixtures),task:'synthetic English question to measured finding',
        model:'MS MARCO TinyBERT-L2-v2',modelHash,wasmHash,modelBytes:model.length,backend:'WebAssembly CPU',
        host:{node:process.version,platform:process.platform,arch:process.arch,cpu:cpus()[0]?.model},
        ...summarize(results),
        ...(experiment ? {alternate,exploratory} : {}),
        timingMs:{loadAndVerify:ms(loaded-start),firstQuery:ms(first-loaded),passagesPerQuery:5,
            warmQueries:times.length,p50:percentile(.50),p95:percentile(.95)},
        byTopic:Object.fromEntries(topics.map(t=>[t,summarize(results.filter(r=>r.topic===t))])),results
    },null,2));
}
