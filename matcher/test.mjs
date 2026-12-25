// SPDX-License-Identifier: LGPL-2.1-or-later
import { getEventListeners } from 'node:events';
import { spawnSync } from 'node:child_process';
import { Worker as Thread } from 'node:worker_threads';
import { pathToFileURL } from 'node:url';
import { resolve } from 'node:path';
import { readFile } from 'node:fs/promises';
import assert from 'node:assert/strict';

const root = pathToFileURL(resolve(process.argv[3]) + '/');
const wasm = new WebAssembly.Module(await readFile(new URL('./framealign.wasm', root)));
assert.deepEqual(WebAssembly.Module.imports(wasm), []);
assert.deepEqual(WebAssembly.Module.exports(wasm).map(e => e.name).sort(),
  ['clock_buffer','frame_buffer','match_frames','match_rate_frames','memory','pair_buffer']);
const e = new WebAssembly.Instance(wasm).exports;
assert.equal(e.match_frames(0, 1), -1);
assert.equal(e.match_frames(1, 301), -1);
assert.equal(e.match_rate_frames(0, 1), -1);
assert.equal(e.match_rate_frames(1, 301), -1);
const clock = e.clock_buffer();
new Uint32Array(e.memory.buffer, clock, 1)[0] = 60000001;
assert.equal(e.match_frames(1, 1), -1);
assert.equal(e.match_rate_frames(1, 1), -1);
assert.throws(() => e.memory.grow(1025), RangeError);
let running = 0, started = 0;
globalThis.Worker = class {
  constructor(url) {
    assert.equal(url.href, new URL('./worker.js?v=studio0718', root).href);
    this.thread = new Thread(new URL('./worker-test.mjs', import.meta.url), {workerData:url.href});
    this.thread.on('message', data => this.onmessage?.({data}));
    this.thread.on('error', err => this.onerror?.(err));
    running++;
    started++;
  }
  postMessage(payload, list) { this.thread.postMessage(payload, list); }
  terminate() { running--; this.thread.terminate(); }
};
const {align, createSession, thumbnail, MAX_FRAMES} = await import(new URL('./framealign.js', root));
assert.equal(MAX_FRAMES, 300);
assert.throws(() => thumbnail(new Uint8Array(40)), TypeError);
function make(seed, levels=1) {
  const pix = new Uint8ClampedArray(4096);
  let state = seed + 0x153321;
  for (let i = 0; i < pix.length; i++) {
    state = (Math.imul(1664525, state) + 1013904223) >>> 0;
    pix[i] = i % 4 === 3 ? 255 : Math.round((state >>> 24) / levels) * levels;
  }
  return thumbnail(pix);
}
function frames(ids, levels=1) {
  return ids.map((seed, i) => ({timeUs:i * 40000, thumbnail:make(seed, levels)}));
}
function native(a,b,rateMap=false) {
  const meta = [a.length,b.length,...a.map(v=>v.timeUs),...b.map(v=>v.timeUs)];
  const header = Buffer.alloc(meta.length * 4);
  meta.forEach((t,i)=>header.writeUInt32LE(t,i*4));
  const input = Buffer.concat([header,...a.map(v=>v.thumbnail),...b.map(v=>v.thumbnail)]);
  const r = spawnSync(process.argv[2], rateMap ? ['--rate-map'] : [], {input, encoding:'utf8'});
  if (r.status !== 0) throw new Error(r.stderr || r.error?.message);
  return r.stdout.trim().split('\n').filter(Boolean).map(line=>line.split(' ').map(Number));
}
let trials=0, entries=0;
async function compare(a,b,rateMap=false) {
  const pairs = await align(a,b,rateMap ? {rateMap} : undefined);
  const expected = native(a,b,rateMap);
  assert.deepEqual(pairs.map(p=>[p.reference,p.candidate,p.distance,p.leftStep,p.rightStep,p.run]),expected);
  assert.equal(running,0);
  trials++;
  entries += pairs.length;
  return pairs;
}
const ids = Array.from({length:36},(_,i)=>i);
const cut = ids.filter(i=>i!==12);
const inserted = [...ids.slice(0,23),70,71,72,...ids.slice(23)];
const both = inserted.filter(i=>i!==12);
// Exercise file recovery beyond the local 96-picture search window.
const foreign = Array.from({length:112}, (_,i)=>i+500);
const longLead = [...foreign,...ids];
const longGap = [...ids.slice(0,18),...foreign,...ids.slice(18)];
const flat = ids.map((_,i)=>({timeUs:i*40000,thumbnail:new Uint8Array(3072).fill(128)}));
assert.equal((await compare(flat,flat)).length,0);
const max = frames(Array.from({length:300},(_,i)=>i));
assert.equal((await compare(max,max)).length,300);
for (const [name,events,levels] of [['clean',ids,1],['cut',cut,1],['insert',inserted,1],['both',both,1],
     ['long-lead',longLead,1],['long-gap',longGap,1],['quantized-cut',cut,4],['repeated',ids.map(i=>i<17?i:17),1],['unrelated',ids.map(i=>i+500),1]]) {
  const a=frames(ids), b=frames(events,levels);
  const saved=await compare(a,b), back=await compare(b,a);
  const wrong=saved.filter(p=>p.reference!==events[p.candidate]).length;
  console.log(name, 'A→B',saved.length,'B→A',back.length,'wrong positions (A→B)',wrong);
  if (name==='unrelated') assert.equal(saved.length,0);
  if (['clean','cut','insert','both','long-lead','long-gap','quantized-cut'].includes(name)) {
    assert.equal(wrong,0);
    assert.equal(saved.length,events.filter(i=>i<ids.length).length);
    assert.deepEqual(saved.map(p=>[p.reference,p.candidate]),back.map(p=>[p.candidate,p.reference]));
  }
}
// Only the slower source ID may repeat. Verify the exact zero-based coordinates,
// not just native parity or the number of rows. Run the same checks in reverse.
function timed(events, hz) {
  return frames(events).map((v,i)=>({...v, timeUs: Math.round(i * 1000000 / hz)}));
}
const coordinates = rows => rows.map(p => [p.reference,p.candidate]);
const slow = timed(ids,25);
const doubled = ids.flatMap(id=>[id,id]);
const fast = timed(doubled,50);
const upper = Array.from({length:150},(_,i)=>i);
const repeated = upper.flatMap(id=>[id,id]);
const ntsc = Array.from({length:30},(_,i)=>Math.floor(i*4/5));
for (const [left,right,events] of [
  [slow, fast, doubled],
  [slow, timed(doubled.toSpliced(24,0,800,801,802),50), doubled.toSpliced(24,0,null,null,null)],
  [timed(ids.slice(0,24),24),timed(ntsc,30),ntsc],
  [timed(upper,30000/1001),timed(repeated,60000/1001),repeated]
]) {
  const expected = events.flatMap((id,i)=>id === null ? [] : [[id,i]]);
  const forward = await compare(left,right,true);
  const backward = await compare(right,left,true);
  assert.deepEqual(coordinates(forward),expected);
  assert.deepEqual(coordinates(backward),expected.map(([i,j])=>[j,i]));
}
const strict = await compare(slow,fast);
assert.ok(strict.length <= slow.length);
assert.ok(strict.every((p,i)=>!i || (p.reference > strict[i-1].reference && p.candidate > strict[i-1].candidate)));
for (const other of [slow, timed(doubled,25), fast.with(10,{...fast[10],timeUs:205000}),
                     fast.with(9,{...fast[9],timeUs:fast[8].timeUs}),flat]) {
  assert.deepEqual(await compare(slow,other,true),await compare(slow,other));
}
await assert.rejects(align(slow,fast,{rateMap:'true'}),TypeError);
await assert.rejects(align([],max),RangeError);
await assert.rejects(align([...max,max[0]],max),RangeError);
await assert.rejects(align([{timeUs:0,thumbnail:new Uint8Array(3071)}],max),TypeError);
for (const t of [-1, NaN, 0.1, 60000001]) await assert.rejects(align([{...max[0],timeUs:t}],max),RangeError);
const ctrl = new AbortController();
const pending = align(max,max,{signal:ctrl.signal}); ctrl.abort();
await assert.rejects(pending,{name:"AbortError"});
await assert.rejects(align(max,max,{signal:ctrl.signal}),{name:"AbortError"});
assert.equal(running,0);
console.log('Native/WASM parity verified for', trials, 'comparisons and', entries, 'output rows. Bounds and cancellation passed.');

// Reuse the actual worker across different window sizes, including a zero
// result after a full buffer. The worker adapter rejects any second fetch.
const session = createSession();
const before = started;
const signal = new AbortController().signal;
const shared = {signal, session};
const first = align(max, max, shared);
await assert.rejects(align(flat, flat, shared), /already running/);
assert.equal((await first).length, MAX_FRAMES);
assert.deepEqual(coordinates(await align(slow,fast,{...shared,rateMap:true})),
                 doubled.map((v,i)=>[v,i]));
assert.deepEqual(await align(slow,fast,shared),strict);
for (const [a,b] of [[flat,flat], [frames(ids),frames(cut)], [frames(both),frames(ids)], [max,max]]) {
  const map = await align(a,b,shared);
  assert.deepEqual(map.map(p=>[p.reference,p.candidate,p.distance,p.leftStep,p.rightStep,p.run]),native(a,b));
  assert.equal(getEventListeners(signal,'abort').length, 0);
  assert.equal(running, 1);
  assert.equal(started, before + 1);
}
session.close();
session.close();
await assert.rejects(align(max, max, shared), /closed/);
assert.equal(running, 0);

// Cancel an in-flight second window via each exit path. Fire the timeout
// directly so the check needs no real 12-second delay.
for (const reason of ['abort', 'close', 'timeout']) {
  const controller = new AbortController();
  const options = {signal:controller.signal, session:createSession()};
  await align(flat,flat,options);
  const schedule = globalThis.setTimeout;
  let deadline;
  try {
    if (reason === 'timeout') globalThis.setTimeout = (fn,ms) => {
      assert.equal(ms,12000);
      deadline = fn;
    };
    const task = align(max,max,options);
    if (reason === 'timeout') deadline();
    else if (reason === 'close') options.session.close();
    else controller.abort();
    await assert.rejects(task,reason === 'timeout' ? /timed out/ : {name:'AbortError'});
  } finally {
    globalThis.setTimeout = schedule;
  }
  assert.equal(getEventListeners(options.signal,'abort').length, 0);
  assert.equal(running, 0);
  await assert.rejects(align(max,max,{session:options.session}),/closed/);
  options.session.close();
}
console.log('Single-fetch worker reuse, overlap rejection, per-window timeout and cancellation passed.');

// Construct each plane independently with exact source/destination overlaps.
// This reference uses no row integrals and does not derive the full-frame
// sample from the nine tiles. Rust evaluates the actual gated mean64 hash.
const {activityHashes} = await import(new URL('./framealign.js?v=beta2', root));
function plane({width, height, data}, k) {
  const edge = k === 0 ? 32 : 96;
  const left = k === 0 ? 0 : (k - 1) % 3 * 32;
  const top = k === 0 ? 0 : Math.floor((k - 1) / 3) * 32;
  const result = Buffer.alloc(1024);
  for (let j = 0; j < result.length; j++) {
    const x0 = (left + j % 32) * width, x1 = x0 + width;
    const y0 = (top + Math.floor(j / 32)) * height, y1 = y0 + height;
    let sum = 0;
    for (let y = Math.floor(y0 / edge); y * edge < y1; y++) {
      const h = Math.min(y1, (y + 1) * edge) - Math.max(y0, y * edge);
      for (let x = Math.floor(x0 / edge); x * edge < x1; x++) {
        const w = Math.min(x1, (x + 1) * edge) - Math.max(x0, x * edge);
        const p = 4 * (y * width + x);
        sum += w * h * (299 * data[p] + 587 * data[p + 1] + 114 * data[p + 2]);
      }
    }
    result[j] = Math.round(sum / (1000 * width * height));
  }
  return result;
}
const expectedInputs = [], actualHashes = [];
function checkActivity(image) {
  const hashes = activityHashes(image);
  assert.equal(hashes.length, 10);
  for (let k = 0; k < hashes.length; k++) {
    expectedInputs.push(plane(image, k));
    actualHashes.push(hashes[k]);
  }
  return hashes;
}
for (const image of [undefined, {}, {width: 1, height: 1, data: new Uint8Array(3)},
    {width: 0, height: 4, data: new Uint8Array(0)},
    {width: 1, height: 1, data: new Float32Array(4)},
    {width: 1.5, height: 2, data: new Uint8Array(12)},
    {width: 320, height: 181, data: new Uint8Array(320 * 181 * 4)}]) {
  assert.throws(() => activityHashes(image), TypeError);
}
const blank = {width: 96, height: 96, data: new Uint8ClampedArray(96 * 96 * 4).fill(127)};
assert.deepEqual(checkActivity(blank), Array(10).fill(null));
for (let y = 64; y < 96; y++) {
  for (let x = 64; x < 96; x++) {
    const p = 4 * (y * 96 + x);
    blank.data.fill(220 - 6 * (x - 64), p, p + 3);
  }
}
const corner = checkActivity(blank);
assert.deepEqual(corner.slice(1,9), Array(8).fill(null));
assert.equal(corner[9], 0xaa00000000000000n);
let seed = 1572246;
for (const [width,height] of [[1,1],[3,2],[32,32],[96,96],[320,180],[180,320],[181,317],[241,167]]) {
  for (let i = 0; i < 8; i++) {
    const data = new Uint8ClampedArray(4 * width * height);
    for (let j = 0; j < data.length; j++) {
      seed = (Math.imul(1664525, seed) + 1013904223) >>> 0;
      data[j] = j % 4 === 3 ? 255 : i ? seed >>> 24 : 126 + (seed >>> 30);
    }
    checkActivity({width, height, data});
  }
}
const output = spawnSync(process.argv[2], ['--activity'], {
  input: Buffer.concat(expectedInputs), encoding: 'utf8',
});
assert.equal(output.status, 0, output.stderr || output.error?.message);
const expectedHashes = output.stdout.trim().split('\n').map(s => s === 'null' ? null : BigInt(s));
assert.deepEqual(actualHashes, expectedHashes);
console.log('Frame and 3×3 regional activity hashes match native mean64 on', actualHashes.length, 'planes.');
