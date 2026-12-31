// SPDX-License-Identifier: LGPL-2.1-or-later
// Exercise the installed-browser-model path without model files or network.
import assert from 'node:assert/strict';
import {appleAnswer,browserAnswer,missingReading,jointReading,jointReply,reportRequest,validGuidance} from '../../lab/videobench/report-model.js';
import {transportErrorReading} from '../../lab/videobench/gsi-browser.js';
import {modelOptions} from '../../lab/videobench/experiment.js';

const preview='Preview matched 120 pairs.';
assert.match(missingReading('How many programs and PIDs?',preview),/No transport scan/);
assert.match(missingReading('What is the audio drift?',preview),/A.V drift is unknown/);
assert.match(missingReading('What was the compression efficiency?',preview),/Bitrate savings are unknown/);
assert.equal(missingReading('How many PIDs?', 'MPEG-TS A · 137 packets, 3 programs, 8 PIDs.'),'');
assert.equal(missingReading('What is the drift?', 'Relative A/V drift estimate. +32 ms.'),'');
const ask='Summarize the compression efficiency';
const facts='B’s average file bitrate is 25.0% lower than A’s. Preview matched 3150 pairs.';
assert.match(missingReading('Check drift','Audio measured on A and B.'),/Both soundtracks were measured/);
assert.doesNotMatch(missingReading('Check drift','Audio measured on A and B.'),/Measure audio/);
const mixed='How do compression efficiency and A/V drift compare?';
const jointDrift='Relative A/V drift estimate. Largest relative change +125.0 ms at A 1.700 s · 6 of 9 windows usable.';
const both=jointReading(mixed,facts+' '+jointDrift+'\nFurther readings');
assert.equal(both.missing,'');
assert.deepEqual(reportRequest(mixed,facts+' '+jointDrift,''),{evidence:both.context,instructions:both.instructions});
assert.deepEqual(reportRequest(mixed,facts+' '+jointDrift,'Keep it brief'),{evidence:facts+' '+jointDrift,instructions:'Keep it brief'});
assert.deepEqual(reportRequest(ask,facts,''),{evidence:facts,instructions:''});
assert.equal(jointReply(both,'Compare, Inspect or Listen.').generated,false);
assert.ok(validGuidance(both.instructions));
assert.match(both.lead,/25\.0% lower.*\+125\.0 ms.*moved later.*absolute lip sync/);
assert.doesNotMatch(both.lead,/Further readings/);
assert.match(jointReading(mixed,facts+' '+jointDrift.replace('+','−')).lead,/moved earlier/);
assert.doesNotMatch(jointReading(mixed,facts+' Relative A/V drift estimate. No relative change in usable windows.').lead,/moved/);
assert.match(jointReading('Compare bitrate and audio timing',facts).lead,/25\.0% lower.*drift is unknown/);
assert.match(jointReading(mixed,jointDrift).lead,/125\.0 ms.*Bitrate savings are unknown/);
assert.match(jointReading(mixed,preview).missing,/drift is unknown.*Bitrate savings are unknown/);
assert.equal(jointReading(ask,facts),null);
assert.equal(jointReading('How is the A/V drift?',facts),null);
assert.equal(jointReply(both,null).generated,false);
assert.equal(jointReply(both,'Drift is 25% worse.').generated,false);
assert.equal(jointReply(both,'Inspect edges in moving scenes.').generated,true);
assert.equal(jointReply(both,'Check both readings together.',true).generated,true);
assert.equal(jointReply(jointReading(mixed,facts),'Inspect fast motion.').generated,false);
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
// These are the exact, tape-scoped strings sent by the measurement UI.
const errors='How many continuity errors and TEI flags are in Tape B?';
const scans={a:{packets:297,cc:3,tei:2},b:{packets:297,cc:2,tei:3}};
const split=transportErrorReading(errors,scans,'transport.b').text;
for (reply of ['Tape B has 2 continuity errors, 3 TEI flags and 297 packets.',
    'Tape B contains 2 continuity errors and 3 TEI flags in 297 packets.',
    'Tape B has 2 CC errors and 3 TEI flags.',
    'Tape B shows 3 TEI flags and 2 continuity errors.',
    'There are 3 TEI flags and 2 CC errors in Tape B.',
    'There are 2 continuity errors and 3 TEI flags in Tape B.',
    'Tape B has 2 continuity errors and 3 transport error indicators.',
    'Check the affected PIDs for continuity errors.']) {
    assert.equal(await browserAnswer(errors,split),reply,reply);
    assert.ok(seen.includes(split) && !seen.includes('Tape A'));
}
for (reply of ['Tape B has 3 continuity errors and 2 TEI flags.',
    'Tape A has 2 continuity errors and 3 TEI flags.',
    'Tape B has 3 CC errors and 2 TEI flags.',
    'Tape B shows 2 TEI flags and 3 CC errors.',
    'Tape B has 3 TEI flags and 2 lost packets.',
    'Tape B has 3 TEI flags and 3 TEI flags.',
    'Tape B shows 2 CC errors and 3 continuity errors.',
    'Tape B has 2 continuity errors, 3 TEI flags and 3 packets.',
    'Tape B has 2 lost packets and 3 TEI flags.',
    'Tape B has 2 continuity errors and 3 TEI flags. This proves packet loss.',
    'Tape B has 2 continuity errors and 3 TEI flags. Inspect Tape A for lost packets.',
    'Tape B has 2 continuity errors and 3 TEI flags due to congestion.',
    'Tape B has 2 continuity errors and 3 TEI flags. Playback is smooth.'])
    assert.equal(await browserAnswer(errors,split),null,reply);
reply='Tape B has 2 continuity errors and 3 TEI flags.';
for (const insufficient of ['MPEG-TS B · 297 packets, 5 mux errors, 2 programs, 3 PIDs.',
    transportErrorReading(errors,{b:{...scans.b,tei:null}}).text,
    transportErrorReading(errors,{b:{...scans.b,pending:true}}).text,
    split.replace('Tape B','Tape A'),split+'\n'+split])
    assert.equal(await browserAnswer(errors,insufficient),null);
assert.equal(await browserAnswer(errors.replace('Tape B','Tape A'),split),null);
reply='Tape B has 0 continuity errors and 1 TEI flag.';
assert.equal(await browserAnswer(errors,transportErrorReading(errors,{b:{packets:77,cc:0,tei:1}}).text),reply);
for (const [term,line] of [['continuity errors','Tape B has 2 continuity errors.'],['TEI flags','Tape B has 3 TEI flags.']]) {
    const single='How many '+term+' on Tape B?';
    reply=line;
    assert.equal(await browserAnswer(single,transportErrorReading(single,scans).text),line);
}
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
// The native bridge and browser writer must reject the same bad claims.
// Keep qualified advice, matching measurements and explicit operator questions.
const transport='MPEG-TS A · 120 packets, 3 programs, 8 PIDs.';
const drift='Relative A/V drift estimate. B moved from +10 ms to +35 ms relative to A. Change +25 ms.';
const gaps='Preview matched 95 pairs. Browser callbacks missed 1 on A.';
globalThis.webkit={messageHandlers:{videoBenchCapture:{async postMessage(request){
    assert.equal(request.op,'answerReport');
    return reply;
}}}};
for (const writer of [browserAnswer,appleAnswer]) {
    for (reply of ['Compare the motion because the drift indicates lower picture quality.',
        'Inspect timing because the video is behind the audio.',
        'Inspect motion to check the frame rate.']) {
        assert.equal(await writer(mixed,both.context,undefined,'plain',both.instructions),null);
    }
    reply='Inspect motion for changes in detail.';
    assert.equal(await writer(mixed,both.context,undefined,'plain',both.instructions),reply);
    for (const [question,evidence,bad] of [
        ['Any gaps?',gaps,'No drop frames were detected.'],
        ['Any gaps?',gaps,'The encoder missed 1 frame.'],
        ['Any gaps?',gaps,'No frames were dropped. Check for gaps.'],
        ['Any gaps?',gaps,'Check for gaps. The encoder dropped frames.'],
        ['Any gaps?',preview,'No frame loss occurred.'],
        ['',preview,'The viewer can expect the video to play smoothly without interruptions.'],
        ['',preview,'This guarantees stutter-free playback.'],
        ['What should I check?',transport,'Check the VMAF for mismatches.'],
        ['Explain drift.',drift,'The audio on B is 25 milliseconds slower than on A.'],
        ['Explain drift.',drift,'The video from A was ahead of the video from B.'],
        ['Explain drift.',drift,'Audio quality on B is lower than A.'],
        ['Explain drift.',drift,'The drift shows a change of +35 ms.'],
        ['Explain drift.',drift,'The video on B was delayed by 25 ms.'],
        ['Explain drift.',drift,'The recordings are synchronized.'],
        ['Explain drift.',drift,'Playback speed changed by 25 milliseconds.'],
        ['Explain drift.',drift,'A moved from +10 ms to +35 ms relative to B.'],
        ['Compare rates.',"B’s average file bitrate is 50% lower than A’s.","A's bitrate is 50% higher than B's."],
        ['Compare rates.',facts,'Compression efficiency is measured by the file bitrate.'],
        ['Explain drift.',drift,'Discuss VMAF only if asked or scored.'],
        ['What should I check?',transport,'Check the relative A/V drift.'],
        ['Explain compression.',facts,'Compression efficiency is 25% lower.'],
        ['Explain drift and quality.',drift,'A/V drift indicates a difference in quality.'],
        ['Explain quality.','Full-file VMAF scored 95/96.','VMAF scores are 95/96.']
    ]) {
        reply=bad;
        assert.equal(await writer(question,evidence),null,bad);
    }
    for (const [question,evidence,good] of [
        ['Any gaps?',gaps,'We cannot tell whether frames were dropped.'],
        ['Any gaps?',gaps,'Inspect for dropped frames near the gap.'],
        ['What should I check?',transport,'Check the program map for video and audio PIDs.'],
        ['Can I use VMAF?',transport,'Use VMAF to compare pictures with a reference.'],
        ['Explain drift.',drift,'Check whether audio leads the picture.'],
        ['Explain drift.',drift,'The relative timing changed by +25 ms.'],
        ['Explain drift.',drift,'B moved from +10 ms to +35 ms relative to A.'],
        ['Compare rates.',"B’s average file bitrate is 50% lower than A’s.","B's bitrate is 50% lower than A's."],
        ['How reliable?',preview,'This does not guarantee smooth playback.']
    ]) {
        reply=good;
        assert.equal(await writer(question,evidence),good,good);
    }
}
reply='The measured drift changed by +25 ms.';
assert.equal(await browserAnswer('Explain drift.',facts+' '+drift),reply);
assert(seen.includes(drift) && !seen.includes('bitrate'));
assert.equal(await browserAnswer('Compare bitrate and drift.',facts+' '+drift),reply);
assert(seen.includes(drift) && seen.includes('bitrate'));
delete globalThis.webkit;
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
