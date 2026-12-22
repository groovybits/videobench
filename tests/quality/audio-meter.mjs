// SPDX-License-Identifier: LGPL-2.1-or-later
import assert from 'node:assert/strict';
import {createMeter, analyzeAudio} from '../../lab/videobench/audio-meter.js';

const close = (v, expected) => assert.ok(Math.abs(v - expected) < 1e-6, `${v} vs ${expected}`);
const plane = (count, value = 0) => new Float32Array(count).fill(value);
const mono = createMeter(48000);
assert.equal(mono.result(), null);
assert.equal(mono.push([]), false);
assert.equal(mono.push([plane(240)]), false);
assert.equal(mono.result().silencePct, 100);
assert.equal(mono.result().peakDb, -Infinity);
assert.equal(mono.result().rmsDb, -Infinity);
assert.equal(mono.result().correlation, null);
assert.equal(mono.push([plane(48000 * 4, .5)]), true);
const wave = mono.result();
assert.equal(wave.channels.length, 1);
assert.equal(wave.frames, 48000 * 4);
assert.equal(wave.duration, 4);
assert.equal(wave.syncStepMs, 5);
assert.equal(wave.syncEnvelope.length, 800);
assert.equal(wave.syncEnvelope[0], 0);
assert.ok(wave.syncEnvelope.subarray(1).every(v => v === .5));
assert.equal(wave.bins, 160);
assert.equal(wave.binFrames, 1200);
assert.equal(wave.channels[0].min[0], 0);
assert.equal(wave.channels[0].max[0], .5);
close(wave.channels[0].rms[0], Math.sqrt(.2));
assert.equal(mono.push([plane(48000, 2)]), true);
assert.deepEqual(mono.result(), wave);

// Same samples in either one call or arbitrary render blocks. Only the
// first two channels contribute, and opposite phases must not cancel RMS.
const left = plane(44100, .5), right = plane(44100, -.25), rear = plane(44100, 1);
const whole = createMeter(44100, 1), blocks = createMeter(44100, 1);
whole.push([left, right, rear]);
for (let i = 0; i < left.length; i += 128)
    blocks.push([left, right, rear].map(channel => channel.subarray(i, i + 128)));
const data = blocks.result();
assert.deepEqual(data, whole.result());
assert.equal(data.channelCount, 3);
assert.equal(data.channels.length, 2);
assert.equal(data.silencePct, 0);
assert.equal(data.correlation, -1);
assert.equal(data.hotSamples, 0);
close(data.channels[0].peakDb, 20 * Math.log10(.5));
close(data.channels[1].rmsDb, 20 * Math.log10(.25));
close(data.rmsDb, 10 * Math.log10(.15625));
close(data.syncStepMs, 221 / 44.1);
assert.equal(data.syncEnvelope.length, 200);
for (const sample of data.syncEnvelope) close(sample, Math.sqrt(.15625));

const hot = createMeter(8000, .01);
hot.push([plane(40), plane(40)]);
hot.push([plane(40, 1), plane(40, 1.25)]);
const levels = hot.result();
assert.equal(levels.correlation, 1);
assert.equal(levels.hotSamples, 80);
assert.equal(levels.channels[1].hotSamples, 40);
close(levels.peakDb, 20 * Math.log10(1.25));
assert.equal(levels.silencePct, 50);
assert.equal(levels.syncEnvelope[0], 0);
close(levels.syncEnvelope[1], Math.sqrt((1 + 1.25 ** 2) / 2));

const quiet = createMeter(8000, .04);
quiet.push([plane(160, .0009), plane(160)]);
quiet.push([plane(160, .0011), plane(160)]);
assert.equal(quiet.result().silencePct, 50);
assert.equal(quiet.result().correlation, null);
const unrelated = createMeter(8000, .01);
unrelated.push([Float32Array.of(1, -1), Float32Array.of(1, 1)]);
assert.equal(unrelated.result().correlation, 0);
assert.throws(() => unrelated.push([plane(1)]), RangeError);
assert.throws(() => createMeter(48000).push([plane(1, NaN)]), RangeError);
// A full local scan keeps the tail and counts quiet intervals independently
// of the 160 display columns. Keep PCM blocks small as in the actual worklet.
const long = createMeter(8000, 125);
const block = plane(8000);
for (let i=0; i<125; i++) {
    if (i===124) block.fill(.25);
    assert.equal(long.push([block]),i===124);
}
const complete = long.result();
assert.equal(complete.duration,125);
assert.equal(complete.bins,160);
assert.equal(complete.syncEnvelope.length,25000);
assert.equal(complete.syncEnvelope.at(-1),.25);
assert.equal(complete.channels[0].max.at(-1),.25);
close(complete.silencePct,124/125*100);
const oversized = createMeter(48000,1e7);
oversized.push([plane(100,.5)]);
assert.equal(oversized.result().syncEnvelope.length,0);
close(oversized.result().peakDb,20*Math.log10(.5));
for (const invalid of [0,-1,NaN,Infinity,Number.MAX_VALUE])
    assert.throws(() => createMeter(48000,invalid),RangeError);
assert.throws(() => createMeter(0), RangeError);
assert.throws(() => createMeter(Infinity), RangeError);
await assert.rejects(analyzeAudio(new Blob()), /valid start/);
await assert.rejects(analyzeAudio(new Blob(['x']), {start:-1}), /valid start/);
await assert.rejects(analyzeAudio(new Blob(['x']), {signal:AbortSignal.abort()}), {name:'AbortError'});
console.log('Audio meter passed precision, block boundaries, silence, peaks, correlation, and bounds.');
