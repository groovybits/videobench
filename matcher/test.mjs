// SPDX-License-Identifier: LGPL-2.1-or-later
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
  ['clock_buffer','frame_buffer','match_frames','memory','pair_buffer']);
const e = new WebAssembly.Instance(wasm).exports;
assert.equal(e.match_frames(0, 1), -1);
assert.equal(e.match_frames(1, 301), -1);
const clock = e.clock_buffer();
new Uint32Array(e.memory.buffer, clock, 1)[0] = 60000001;
assert.equal(e.match_frames(1, 1), -1);
assert.throws(() => e.memory.grow(1025), RangeError);
let running = 0;
globalThis.Worker = class {
  constructor(url) {
    assert.equal(url.href, new URL('./worker.js', root).href);
    this.thread = new Thread(new URL('./worker-test.mjs', import.meta.url), {workerData:url.href});
    this.thread.on('message', data => this.onmessage({data}));
    this.thread.on('error', err => this.onerror(err));
    running++;
  }
  postMessage(payload, list) { this.thread.postMessage(payload, list); }
  terminate() { running--; this.thread.terminate(); }
};
const {align, thumbnail, MAX_FRAMES} = await import(new URL('./framealign.js', root));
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
function native(a,b) {
  const meta = [a.length,b.length,...a.map(v=>v.timeUs),...b.map(v=>v.timeUs)];
  const header = Buffer.alloc(meta.length * 4);
  meta.forEach((t,i)=>header.writeUInt32LE(t,i*4));
  const input = Buffer.concat([header,...a.map(v=>v.thumbnail),...b.map(v=>v.thumbnail)]);
  const r = spawnSync(process.argv[2], [], {input, encoding:'utf8'});
  if (r.status !== 0) throw new Error(r.stderr || r.error?.message);
  return r.stdout.trim().split('\n').filter(Boolean).map(line=>line.split(' ').map(Number));
}
let trials=0, entries=0;
async function compare(a,b) {
  const pairs = await align(a,b);
  const expected = native(a,b);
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
const flat = ids.map((_,i)=>({timeUs:i*40000,thumbnail:new Uint8Array(3072).fill(128)}));
assert.equal((await compare(flat,flat)).length,0);
const max = frames(Array.from({length:300},(_,i)=>i));
assert.equal((await compare(max,max)).length,300);
for (const [name,events,levels] of [['clean',ids,1],['cut',cut,1],['insert',inserted,1],['both',both,1],
     ['quantized-cut',cut,4],['repeated',ids.map(i=>i<17?i:17),1],['unrelated',ids.map(i=>i+500),1]]) {
  const a=frames(ids), b=frames(events,levels);
  const saved=await compare(a,b), back=await compare(b,a);
  const wrong=saved.filter(p=>p.reference!==events[p.candidate]).length;
  console.log(name, 'A→B',saved.length,'B→A',back.length,'wrong positions (A→B)',wrong);
  if (name==='unrelated') assert.equal(saved.length,0);
  if (['clean','cut','insert','both','quantized-cut'].includes(name)) {
    assert.equal(wrong,0);
    assert.equal(saved.length,events.filter(i=>i<ids.length).length);
    assert.deepEqual(saved.map(p=>[p.reference,p.candidate]),back.map(p=>[p.candidate,p.reference]));
  }
}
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
