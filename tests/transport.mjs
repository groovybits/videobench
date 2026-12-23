// SPDX-License-Identifier: LGPL-2.1-or-later
// Run with node tests/transport.mjs. No native reader or recordings required.
import assert from 'node:assert/strict';
import { File } from 'node:buffer';
import { createHash } from 'node:crypto';
import { parseTransport, verifyTransport } from '../lab/videobench/transport.js';

const cycle = 2 ** 33, mib = 1024 ** 2;
function recording(pid) {
  const bytes = new Uint8Array(188 * 8).fill(0xff);
  for (let i = 0; i < 8; ++i) {
    bytes.set([0x47, pid >> 8, pid & 255, 0x10 | i], 188 * i);
  }
  return bytes;
}
const sources = [recording(256), recording(600)];
// Deliberately identical names and lengths. Only the original bytes distinguish A and B.
const files = sources.map(bytes => new File([bytes], 'same.ts'));
function deck(bytes, side) {
  const frames = [0, 3, 1, 2, 6, 4, 5].map((packet, i) => {
    const pts = (i - 1) * 3600 + side * 90000;
    return [pts, packet, packet * 188, (pts + cycle) % cycle, i === 1 ? 0 : null, 'Packet'];
  });
  return {sha256: createHash('sha256').update(bytes).digest('hex'), bytes: bytes.length,
    program: side ? 9 : 7, pid: side ? 600 : 256, frames};
}
const doc = {format: 'videobench.transport/1', decks: sources.map(deck),
  pairs: Array.from({length: 7}, (_, i) => [i, i])};
const parse = data => parseTransport(JSON.stringify(data));
const result = parse(doc);
assert.deepEqual(result, {decks: doc.decks, pairs: doc.pairs, gaps: [[], []]}); // B-pictures and signed PTS around rollover
assert.equal(await verifyTransport(result, files), true);

const gaps = parse({...doc, pairs: [[2, 0], [3, 3], [5, 4]]});
assert.deepEqual(gaps.gaps, [[[0, 1], [4, 4], [6, 6]], [[1, 2], [5, 6]]]);
const unrelated = parse({...doc, pairs: []});
assert.deepEqual(unrelated.gaps, [[[0, 6]], [[0, 6]]]);
assert.equal(await verifyTransport(unrelated, files), true);

const uncertain = structuredClone(doc);
uncertain.decks[0].frames.splice(0, 4,
  [null, null, null, null, null, 'MissingFramePts'],
  [0, null, null, null, null, 'NoPes'],
  [3600, null, null, null, null, 'Ambiguous'],
  [3600, null, null, null, null, 'Ambiguous']);
assert.deepEqual(parse(uncertain), {decks: uncertain.decks, pairs: uncertain.pairs, gaps: [[], []]});
// Missing timestamps are absent keys, even if several occur in a row.
uncertain.decks[0].frames[1] = [...uncertain.decks[0].frames[0]];
assert.deepEqual(parse(uncertain).decks[0].frames, uncertain.decks[0].frames);
uncertain.decks[0].frames[2][2] = 0;
assert.throws(() => parse(uncertain), /Unresolved/);

// Rust joins one PID and segment per deck, keyed by the raw 33-bit PTS.
// Duplicate frame keys have either no matching PES or an ambiguous lookup.
const reasons = ['Packet', 'Ambiguous', 'NoPes'];
for (const time of [-3600, cycle - 3600]) {
  for (const first of reasons) for (const second of reasons) {
    const duplicate = structuredClone(doc);
    const frames = duplicate.decks[0].frames;
    for (const [i, why] of [first, second].entries()) {
      const pts = i === 0 ? -3600 : time;
      frames[i] = why === 'Packet'
        ? [pts, frames[i][1], frames[i][2], cycle - 3600, null, why]
        : [pts, null, null, null, null, why];
    }
    if (first === second && first !== 'Packet') {
      assert.deepEqual(parse(duplicate).decks[0].frames, frames);
    } else {
      assert.throws(() => parse(duplicate), `duplicate PTS ${time} as ${first}/${second}`);
    }
  }
}
// The same source may be loaded on both decks. Each has its own PTS namespace.
assert.deepEqual(parse({...doc, decks: [doc.decks[0], doc.decks[0]]}).gaps, [[], []]);

assert.throws(() => parseTransport('{'));
assert.throws(() => parseTransport(JSON.stringify(doc).padEnd(2 * mib + 1)));
assert.throws(() => parse({...doc, format: 'videobench.transport/2'}));
assert.throws(() => parse({...doc, decks: [doc.decks[0]]}));
assert.throws(() => parse({...doc, pairs: Array(4097).fill([0, 0])}));
for (const pairs of [
  [[0]], [[0, 1, 2]], [[-1, 0]], [[0, 7]], [[7, 0]], [[1.5, 1]], [[0, '1']],
  [[0, 0], [0, 1]], [[0, 0], [1, 0]], [[2, 0], [1, 1]], [[0, 2], [1, 1]]
]) assert.throws(() => parse({...doc, pairs}), /indices/);

for (const props of [
  {sha256: 'a'.repeat(63)}, {sha256: 'G'.repeat(64)}, {sha256: 'A'.repeat(64)},
  {bytes: 189}, {bytes: 188 * Math.ceil(256 * mib / 188)}, {program: 0}, {pid: 8191},
  {frames: []}, {frames: Array(4097).fill([null, null, null, null, null, 'MissingFramePts'])}
]) assert.throws(() => parse({...doc, decks: [doc.decks[0], {...doc.decks[1], ...props}]}));

for (const bad of [
  [10, 8, 1504, 10, null, 'Packet'], [10, 0, 1, 10, null, 'Packet'],
  [10, 3, 564, 10, null, 'Packet'], // packet already attributed to a different picture
  [10, 0, 0, 1, null, 'Packet'], [10, 0, 0, 10, cycle, 'Packet'],
  [null, 0, 0, 0, null, 'Packet'], [0, null, null, null, null, 'MissingFramePts'],
  [null, null, null, null, null, 'Ambiguous'], [0, null, null, null, null, 'Unknown']
]) {
  const invalid = structuredClone(doc);
  invalid.decks[0].frames[0] = bad;
  assert.throws(() => parse(invalid));
}

await assert.rejects(verifyTransport(result, [files[0], null]), /both/);
await assert.rejects(verifyTransport(result, [...files].reverse()), /Recording A/);
await assert.rejects(verifyTransport(result, [files[0], files[0]]), /Recording B/);
const altered = sources[1].slice();
altered[altered.length - 1] ^= 1;
await assert.rejects(verifyTransport(result, [files[0], new File([altered], 'same.ts')]), /Recording B/);
const wrongHash = structuredClone(doc);
wrongHash.decks[1].sha256 = '0'.repeat(64);
await assert.rejects(verifyTransport(parse(wrongHash), files), /Recording B/);
await assert.rejects(verifyTransport(result, [files[0].slice(0, 188), files[1]]), /Recording A/);
assert.equal(await verifyTransport(result, files, () => false), false);
let current = true;
const pending = verifyTransport(result, files, () => current);
current = false;
assert.equal(await pending, false);
console.log('PASS transport reports, gaps, 33-bit timestamp ties, unresolved anchors, file identity and limits.');

// Independently counted 25 Hz MPEG-2 fixture from prove_compare.py.
// Equal remainders for PAT and PMT put the final bit/s on the lower PID.
{
const t={
    pids:[[0,18,0,0,0],[17,4,0,0,0],[256,562,0,25,0],[257,135,0,0,0],[4096,18,0,0,0]],
    events:[],tables:[[2,'Initial',7,4096,256,0,0]],
    pcr:[3,55,81,123,175,206,254,306,329,355,392,407,436,473,485,499,534,544,573,609,620,633,665,676,700]
        .map((n,i)=>[n,256,18900000+2160000*i]),
    window:[256,3,700,51840000],
    rates:[[0,16,12534],[17,3,2350],[256,550,430833],[257,112,87733],[4096,16,12533]]
};
const deck={...doc.decks[0],bytes:737*188,transport:t};
const validate=record=>parse({...doc,decks:[record,deck]});
validate(deck);
validate({...deck,transport:{...t,window:null,rates:[]}});
assert.throws(()=>validate(doc.decks[0]),/Inconsistent transport/);
const wrap=structuredClone(deck);
for(const r of wrap.transport.pcr) r[2]=(r[2]+2**33*300-22000000)%(2**33*300);
validate(wrap);
const damaged=structuredClone(deck);
Object.assign(damaged.transport,{window:null,rates:[],events:[[3,256,'discontinuity',1],
    [55,256,'invalid_pcr',1],[56,256,'cc',1],[59,0,'tei',1]]});
damaged.transport.pids[2][2]=damaged.transport.pids[0][4]=1;
damaged.transport.tables.push([59,'Invalidated',null,null,null,null,null],[90,'Initial',7,4096,256,0,0]);
validate(damaged);
const bad=[
    t=>t.pids[0][1]++,t=>t.pids[1][0]=0,t=>t.pids[2][3]++,t=>t.pids[0][4]++,
    t=>t.pcr[1][0]=3,t=>t.pcr[1][2]=2**33*300,t=>t.pcr[1][2]=t.pcr[2][2],
    t=>t.window[1]++,t=>t.window[3]--,t=>t.window=null,t=>t.rates.pop(),t=>t.rates[0][1]++,
    t=>t.rates[0][2]++,t=>{t.rates[0][2]--;t.rates.at(-1)[2]++;}, // tied remainder, lower PID wins
    t=>t.tables[0][2]++,t=>t.tables[0][5]=32,t=>t.tables[0][4]++,t=>t.tables[0][1]='Invalidated',
    t=>t.events.push([737,256,'cc',1]),t=>t.events.push([2,256,'invalid_pcr',1]),
    t=>t.events.push([65,257,'discontinuity',1]),t=>t.events.push([0,256,'cc',2]),
    t=>t.events.push([0,256,'other',1]),t=>t.events.push([0,256,'tei',true])
];
for(const mutate of bad){
    const data=structuredClone(deck); mutate(data.transport);
    assert.throws(()=>validate(data),/Inconsistent transport/,String(mutate));
}
console.log('PASS generated packet window, optional counters, unmeasured, wrap, errors, recovery and '+bad.length+' invalid edits');
}
