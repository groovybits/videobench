// SPDX-License-Identifier: LGPL-2.1-or-later
// Exercise the installed-browser-model path without model files or network.
import assert from 'node:assert/strict';
import {browserAnswer,missingReading} from '../../lab/videobench/report-model.js';
import {modelOptions} from '../../lab/videobench/experiment.js';

const preview='Preview matched 120 pairs.';
assert.match(missingReading('How many programs and PIDs?',preview),/No transport scan/);
assert.match(missingReading('What is the audio drift?',preview),/A.V drift is unknown/);
assert.match(missingReading('What was the compression efficiency?',preview),/Bitrate savings are unknown/);
assert.equal(missingReading('How many PIDs?', 'MPEG-TS A · 137 packets, 3 programs, 8 PIDs.'),'');
assert.equal(missingReading('What is the drift?', 'Relative A/V drift estimate. +32 ms.'),'');
const ask='Summarize the compression efficiency';
const facts='B’s average file bitrate is 25.0% lower than A’s. Preview matched 3150 pairs.';
const answer='B’s file bitrate is 25% lower. Check picture quality before choosing the smaller file.';
let requests=0,checks=0,created=0,destroyed=0,seen='';
globalThis.fetch=async()=>{requests++;throw Error('no network');};
assert.equal(await browserAnswer(ask,facts),null);
let state='downloadable',reply=answer;
const model=globalThis.LanguageModel={
    async availability(options) {
        checks++;
        assert.deepEqual(options,modelOptions());
        return state;
    },
    async create({signal,initialPrompts,...options}) {
        created++;
        assert.deepEqual(options,modelOptions());
        assert.equal(initialPrompts[0].role,'system');
        assert.equal(signal.aborted,false);
        return {
            async prompt(text,params) {
                seen=text;
                assert.equal(params.signal,signal);
                return reply;
            },
            destroy(){destroyed++;}
        };
    }
};
for (const [question,evidence] of [[ask,''],['q'.repeat(161),facts],[ask,'m'.repeat(3201)],
    [ask,'https://private.example/'],['Where is private.mov?',facts]]) {
    assert.equal(await browserAnswer(question,evidence),null);
}
assert.equal(await browserAnswer(ask,facts,AbortSignal.abort()),null);
assert.equal(checks,0);
for (state of ['unavailable','downloadable','downloading']) assert.equal(await browserAnswer(ask,facts),null);
assert.equal(created,0,'must not start downloads');
state='available';
assert.equal(await browserAnswer(ask,facts),answer);
assert(seen.includes(ask) && seen.includes(facts));
reply='Review motion and texture before choosing a smaller copy.';
assert.equal(await browserAnswer('',facts),facts+' '+reply);
assert(seen.includes('one specific check') && !seen.includes('3150'));
const demo='Preview matched 23 pairs. Relative A/V drift estimate. Largest relative change +125.0 ms.';
reply='The largest relative change in frame rate is +125.0 ms.';
assert.equal(await browserAnswer('',demo),null);
assert.equal(await browserAnswer('Explain the drift.',demo),null);
reply='Check the relative timing of the soundtracks at the beginning and end.';
assert.equal(await browserAnswer('',demo+'\nAdditional report detail.'),demo+' '+reply);
// Real browser summary on the moving test card. Correspondence does not
// require pixel identity, or compressed pictures could never be scored.
reply='Only identical picture pairs can be directly compared using VMAF.';
assert.equal(await browserAnswer('',demo),null);
reply='VMAF requires identical frames.';
assert.equal(await browserAnswer('What can I compare?',demo),null);
for (reply of ['VMAF does not require identical pictures.',
    'VMAF compares aligned pictures even when compression changes the pixels.',
    'Use identical frames as a control for VMAF.']) {
    assert.equal(await browserAnswer('What can I compare?',demo),reply);
}
reply='Unpaired pictures do not prove dropped frames.';
assert.equal(await browserAnswer('What do these gaps mean?','Unpaired pictures.'),reply);
reply=answer;
assert.equal(await browserAnswer('',facts,undefined,'plain','Explain the file rate.'),answer);
assert(seen.includes('Summarize the results.') && seen.includes(facts));
for (reply of ['Invented 38%.','<p>Unsafe</p>','https://example.invalid/',null,' '.repeat(12),'x'.repeat(1201)]) {
    assert.equal(await browserAnswer(ask,facts),null);
}
for (const [evidence,bad] of [
    [facts,'B is 25% less efficient.'],
    [preview,'120 programs and 120 PIDs are present.'],
    ['Preview · 39 unpaired ranges','39 frames were dropped.'],
    ['MPEG-TS A · 137 packets','VMAF indicates packet loss.']
]) {
    reply=bad;
    assert.equal(await browserAnswer(ask,evidence),null);
}
reply='Inspect the 37 trailing bytes.';
assert.equal(await browserAnswer(ask,'MPEG-TS A · 137 packets\n37 trailing bytes'),reply);
assert.equal(created,destroyed);

// Return without waiting for native methods that never settle, and dispose
// late sessions once, even if their implementations ignore AbortSignal.
const tick=()=>new Promise(resolve=>setImmediate(resolve));
for (const stage of ['availability','create','prompt']) {
    const controller=new AbortController();
    let entered,finish;
    const ready=new Promise(resolve=>{entered=resolve;});
    const hold=()=>new Promise(resolve=>{finish=resolve; entered();});
    const session={prompt:hold,destroy(){destroyed++;}};
    const before=destroyed;
    globalThis.LanguageModel={...model,
        availability:stage==='availability'?hold:model.availability,
        create:stage==='create'?hold:async()=>session};
    const pending=browserAnswer(ask,facts,controller.signal);
    await ready;
    controller.abort();
    assert.equal(await pending,null);
    assert.equal(destroyed,before+Number(stage==='prompt'));
    finish(stage==='create'?session:stage==='availability'?'available':answer);
    await tick();
    assert.equal(destroyed,before+Number(stage!=='availability'));
}
const timeout=globalThis.setTimeout;
globalThis.setTimeout=(fn,ms)=>{assert.equal(ms,30000);return timeout(fn,1);};
assert.equal(await browserAnswer(ask,facts),null);
globalThis.setTimeout=timeout;
assert.equal(requests,0);
console.log('PASS installed-only browser report answers, question and evidence, response checks, cancellation and timeout.');
