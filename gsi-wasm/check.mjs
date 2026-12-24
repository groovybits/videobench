// SPDX-License-Identifier: LGPL-2.1-or-later
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {createHash} from 'node:crypto';
import {createRanker} from '../lab/videobench/engine/gsi-inference.js';

const read = name => readFileSync(new URL('../lab/videobench/engine/' + name, import.meta.url));
const model = read('gsi-v1.bin');
const wasm = read('gsi.wasm');
const notice = read('GSI-NOTICE.txt').toString();
const worker = read('gsi-worker.js').toString();
for (const [name, bytes] of [['gsi-v1.bin', model], ['gsi.wasm', wasm]]) {
    const sha = createHash('sha256').update(bytes).digest('hex');
    assert.ok(notice.includes(name + ' SHA-256: ' + sha));
    assert.ok(worker.includes(sha));
}
assert.ok(model.length + wasm.length < 6500000);
assert.equal(WebAssembly.Module.imports(new WebAssembly.Module(wasm)).length, 0);

const audio = 'Audio sync and timing. Check for a delay, late sound, voices out of sync with lips, or audio drift.';
const stream = 'Transport stream analysis found no errors. Check packet timing and PCR clock spacing in the MPEG TS recording.';
const gap = 'Several frames are missing between matching video pictures.';
const quality = 'Inspect the worst compressed image for blurry details and visible picture artifacts.';
const examples = [
    ['Why is the sound late?', [audio, stream, quality]],
    ['Are there transport stream errors?', [stream, audio, gap]],
    ['Is my picture blurry?', [quality, gap, stream]],
    ['Why are video frames missing?', [gap, audio, stream]],
    ['Where is the café?', ['The cafe is across the street.', 'x'.repeat(101)]],
    ['What is the input resolution of MPEG-2?', ['1920x1080, at 29.97 fps.']],
    ['what '.repeat(100), ['video '.repeat(100)]],
    ['', ['']]
];

const rank = await createRanker(model.buffer.slice(model.byteOffset, model.byteOffset + model.length), wasm);
const results = [];
for (const [question, passages] of examples) results.push(await rank(question, passages));
if (process.argv.includes('--json')) {
    console.log(JSON.stringify(examples.map(([question, passages], i) => [question, passages, results[i]])));
    process.exit(0);
}
// Reference values rounded from the NumPy pass with the packaged embedding precision.
const firstScores = [-5.10770, 8.75212, 4.17456, 7.95153, 7.38805, -11.45916, -10.67423, -6.22229];
results.forEach((scores, i) => assert.ok(Math.abs(scores[0] - firstScores[i]) < 0.0002));
for (const scores of results.slice(0, 4)) {
    assert.ok(scores.every(Number.isFinite));
    assert.equal(scores[0], Math.max(...scores));
}
assert.deepEqual(await rank('Where is the CAFE?', ['The café is across the street.']), [results[4][0]]);
assert.deepEqual(await rank('what '.repeat(47), ['video '.repeat(46)]), results[6]);
assert.deepEqual(await rank(examples[0][0], Array(7).fill(audio)), Array(7).fill(results[0][0]));
await assert.rejects(rank('q', []), RangeError);
await assert.rejects(rank('q', Array(8).fill('a')), RangeError);
await assert.rejects(rank('q', [null]), TypeError);
await assert.rejects(createRanker(model.subarray(0, -1), wasm), /Incomplete/);
const changed = Uint8Array.from(model);
changed[100] ^= 1;
await assert.rejects(createRanker(changed, wasm), /Corrupt/);
const failed = await createRanker(model, wasm, async () => { throw Error('device failure'); });
await assert.rejects(failed('a', ['b']), /device failure/);
const invalid = await createRanker(model, wasm, async () => new Float32Array([NaN]));
await assert.rejects(invalid('a', ['b']), /Invalid LLM AI 🧠 accelerator/);

// Exercise the accelerator ABI in plain Node. Deliberately yield between
// projections and overlap two ranks to check isolation of the shared workspace.
const layers = new Map();
let calls = 0;
async function referenceDense(x, w, b) {
    await new Promise(resolve => setImmediate(resolve));
    const width = w.length / b.length, rows = x.length / width;
    const y = new Float32Array(rows * b.length);
    if (layers.has(w)) assert.equal(layers.get(w), b);
    else layers.set(w, b);
    ++calls;
    for (let i = 0; i < rows; i++) {
        for (let j = 0; j < b.length; j++) {
            let value = b[j];
            for (let k = 0; k < width; k++) value += x[i*width + k] * w[j*width + k];
            y[i*b.length + j] = value;
        }
    }
    return y;
}
const hybrid = await createRanker(model, wasm, referenceDense);
const pairs = [['sound', ['late']], ['frame rate', ['video clock']]];
const expected = await Promise.all(pairs.map(pair => rank(...pair)));
const actual = await Promise.all(pairs.map(pair => hybrid(...pair)));
for (let i = 0; i < pairs.length; ++i) assert.ok(Math.abs(expected[i][0] - actual[i][0]) < 0.0002);
assert.equal(calls, 16);
assert.equal(layers.size, 8);
console.log('PASS LLM AI 🧠 model integrity, CPU ranking, truncation, rejected inputs and async accelerator parity.');
