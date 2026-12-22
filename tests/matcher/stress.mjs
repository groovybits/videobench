// Offline stress check. Run with Node 24 using node tests/matcher/stress.mjs.
// Use the shipped JS bridge and WASM with the release's local worker adapter.
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {getEventListeners} from 'node:events';
import {Worker as Thread} from 'node:worker_threads';
import {align, thumbnail, MAX_FRAMES} from '../../lab/videobench/engine/framealign.js';

const bridge = new URL('../../matcher/worker-test.mjs', import.meta.url);
const worker = new URL('../../lab/videobench/engine/worker.js', import.meta.url);
const release = JSON.parse(readFileSync(new URL('../../suite.json',import.meta.url),'utf8'));
// Source and worker must share the exact cache key of this release.
worker.searchParams.set('v',release.version.split('-').at(-1).replaceAll('.',''));
const active = new Set();
const exits = [];
let started = 0, stopped = 0, exited = 0, batches = 0, pairs = 0, cancelled = 0;

globalThis.Worker = class {
  constructor(url, options) {
    assert.equal(url.href, worker.href);
    assert.equal(options.type, 'module');
    this.thread = new Thread(bridge, {workerData: url.href});
    started++;
    active.add(this);
    exits.push(new Promise(resolve => this.thread.once('exit', () => {
      exited++;
      active.delete(this);
      resolve();
    })));
    this.thread.once('error', error => this.onerror(error));
    this.thread.on('message', data => this.onmessage({data}));
  }
  postMessage(payload, buffers) {
    this.thread.postMessage(payload, buffers);
    // The two large working buffers must transfer, leaving no extra copy here.
    assert.equal(payload.pixels.byteLength, 0);
    assert.equal(payload.clocks.byteLength, 0);
  }
  terminate() {
    stopped++;
    this.thread.terminate();
  }
};

async function drain(signal) {
  assert.equal(getEventListeners(signal, 'abort').length, 0);
  assert.equal(started, stopped, 'one terminate call per worker');
  await Promise.all(exits.splice(0));
  assert.equal(active.size, 0);
  assert.equal(started, exited, 'all threads exited');
}

// Generate a different reproducible picture for each ID. A dropped picture
// also closes the gap in that side's clock, so time alone gives a wrong map.
function generate(id) {
  let x = id + 0x321a9;
  const rgba = new Uint8ClampedArray(32 * 32 * 4);
  for (let i = 0; i < rgba.length; i++) {
    x = (Math.imul(x, 1664525) + 1013904223) >>> 0;
    rgba[i] = i % 4 === 3 ? 255 : x >>> 24;
  }
  return thumbnail(rgba);
}

function sequence(ids, interval) {
  return ids.map((id, i) => ({
    thumbnail: generate(id),
    timeUs: Math.round(i * interval),
  }));
}

async function check(a, b, expected) {
  const {signal} = new AbortController();
  const map = await align(a, b, {signal});
  await drain(signal);
  assert.deepEqual(map.map(p => [p.reference, p.candidate]), expected);
  assert(map.every(p => p.distance === 0));
  pairs += map.length;
  batches++;
}

async function cancel(a) {
  const ctrl = new AbortController();
  const n = started;
  const pending = align(a, a, {signal: ctrl.signal});
  assert.equal(active.size, 1);
  ctrl.abort();
  await assert.rejects(pending, {name: 'AbortError'});
  await drain(ctrl.signal);
  // A second call with the aborted signal must not start a worker.
  await assert.rejects(align(a, a, {signal: ctrl.signal}), {name: 'AbortError'});
  assert.equal(started, n + 1);
  cancelled++;
}

assert.equal(MAX_FRAMES, 300);
const rounds = 8;
for (const size of [240, MAX_FRAMES]) {
  const firstBatch = batches, firstPair = pairs;
  const interval = size === 240 ? 1e6 / 60 : 60_000_000 / (size - 1);
  for (let round = 0; round < rounds; round++) {
    const ids = Array.from({length: size}, (_, i) => round * 1000 + i);
    const a = sequence(ids, interval);
    if (size === MAX_FRAMES) assert.equal(a.at(-1).timeUs, 60_000_000);
    const drop = Math.floor(size * (round + 1) / (rounds + 1));
    const b = sequence(ids.filter((_, i) => i !== drop), interval);
    const truth = b.map((_, i) => [i < drop ? i : i + 1, i]);
    await cancel(a);
    await check(a, a, ids.map((_, i) => [i, i]));
    await check(a, b, truth);
    await check(b, a, truth.map(([i, j]) => [j, i]));
    // Identical flat images carry no information about their temporal order.
    const flat = a.map(frame => ({...frame, thumbnail: new Uint8Array(3072).fill(128)}));
    await check(flat, flat, []);
    await check(a, sequence(ids.map(id => 100000 + id), interval), []);
  }
  console.log(size, 'samples:', batches - firstBatch, 'batches,', pairs - firstPair, 'expected pairs');
}

// Keep invalid requests outside the worker allocation path.
const good = sequence([0, 1, 2], 40000);
const tooMany = Array(MAX_FRAMES + 1).fill(good[0]);
const before = started;
for (const bad of [[], tooMany, [{...good[0], timeUs: 60_000_001}]]) {
  await assert.rejects(align(good, bad), RangeError);
  await assert.rejects(align(bad, good), RangeError);
}
assert.equal(started, before);
console.log('PASS', batches, 'batches,', pairs, 'pairs,', cancelled, 'queued cancellations,',
            cancelled, 'pre-cancelled calls, 6 invalid calls,', exited, 'worker exits');
