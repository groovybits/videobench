// SPDX-License-Identifier: LGPL-2.1-or-later
// Run with node tests/transport.mjs. No native reader or recordings required.
import assert from 'node:assert/strict';
import { File } from 'node:buffer';
import { createHash } from 'node:crypto';
import { captionTimeline, compareCues, compareSei, parseTransport, verifyTransport } from '../lab/videobench/transport.js';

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

// The partial packet belongs to file identity, never to the packet timeline.
{
  const bytes = new Uint8Array([...sources[0], 0x47, 0x41, 0x01]);
  const withTail = () => ({...deck(bytes, 0), tail_bytes: 3});
  const report = a => parse({...doc, decks: [a, doc.decks[1]]});
  const verify = data => verifyTransport(data, [new File([bytes], 'cut.ts'), files[1]]);
  const valid = report(withTail());
  assert.equal(await verify(valid), true);
  for (const tail_bytes of [undefined, 0, -1, 2, 4, 191, '3', null]) {
    assert.throws(() => report({...withTail(), tail_bytes}), /identity/);
  }
  assert.throws(() => report({...doc.decks[0], tail_bytes: 0}), /identity/);
  const past = withTail();
  past.frames[0].splice(1, 2, 8, 8 * 188);
  assert.throws(() => report(past), /packet position/);
  bytes[bytes.length - 1] ^= 1;
  await assert.rejects(verify(valid), /Recording A/);
  bytes[sources[0].length] = 0;
  await assert.rejects(verify(report(withTail())), /sync byte/);
  console.log('PASS incomplete packet declaration, final sync byte, original digest and anchor bounds.');
}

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
validate({...deck,bytes:deck.bytes+187,tail_bytes:187});
assert.throws(()=>validate({...deck,bytes:deck.bytes+189,tail_bytes:1}),/Inconsistent transport/);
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

// Mirror the generated SCTE-35 controls in transport/prove_cues.py. Several
// sections can share a packet. Repeated deliveries keep distinct positions.
{
const withCues=(rows,errors=[])=>({...doc.decks[0],bytes:500*188,transport:{
    pids:[[256,400,0,0,0],[500,60,0,0,0],[501,40,0,0,0]],events:[],tables:[],
    pcr:[],rates:[],window:null,cues:rows,cue_errors:errors
}});
const group=(a,b)=>compareCues(parse({...doc,decks:[withCues(a),withCues(b)]}));
const out=(id,pts,adjust=0)=>[110,111,500,'Out',id,pts,adjust,pts===null?null:(pts+adjust)%cycle,90000,1];
const a=out(77,cycle-45000,180000), b=out(77,cycle-41400,180000);
const cancel=[113,113,500,'Cancel',88,null,0,null,null,null];
const signal=[114,114,500,'TimeSignal',null,245000,250,245250,null,null];
const left=[a,[113,113,...a.slice(2)],[114,114,...out(88,180000).slice(2)],
    [114,114,...out(99,210000).slice(2)],signal];
const right=[b,[111,111,...out(88,180000).slice(2)],cancel];
const groups=group(left,right);
assert.deepEqual(groups.map(g=>[g.id,g.state,g.delta]),[
    [77,'Shifted',3600],[88,'Cancelled',null],[99,'Missing B',null],
    [null,'No splice event ID',null]]);
assert.deepEqual(groups[0].repeats,[1,0]);
assert.deepEqual(groups[0].sides[0],left.slice(0,2));
assert.deepEqual(groups[1].cancels,[0,1]);
assert.deepEqual(groups[1].sides[1],[right[1],cancel]);
assert.equal(groups[0].pictureDelta,0);
const rebased={...doc,decks:[withCues([a]),withCues([b])]};
function shift(deck,ticks) {
    deck.frames=deck.frames.map(([pts,packet,offset,raw,dts,anchor])=>
        [pts+ticks,packet,offset,(raw+ticks+cycle)%cycle,dts,anchor]);
}
const measured=report=>compareCues(parse(report))[0];
shift(rebased.decks[1],3600);
assert.equal(measured(rebased).pictureDelta,3600);
assert.equal(measured(rebased).delta,0);
assert.equal(measured(rebased).state,'Same time');
const half=structuredClone(rebased);
shift(half.decks[1],cycle/2-3600);
assert.equal(measured(half).pictureDelta,null);
assert.equal(measured(half).delta,null);
assert.equal(measured({...rebased,pairs:[]}).delta,null);
const [first]=rebased.decks[1].frames;
first[0]++;
first[3]++;
assert.equal(measured(rebased).state,'No consistent picture offset');
assert.equal(measured(rebased).delta,null);
rebased.decks[1].frames[0]=[null,null,null,null,null,'MissingFramePts'];
assert.equal(measured(rebased).delta,0);
assert.equal(measured({...rebased,pairs:[[0,0]]}).delta,null);
shift(rebased.decks[0],7200);
assert.equal(measured(rebased).pictureDelta,-3600);
assert.equal(measured(rebased).delta,7200);
assert.deepEqual(compareCues(parse(doc)),[]);
const prior=withCues([]);
delete prior.transport.cues;
delete prior.transport.cue_errors;
assert.equal(compareCues(parse({...doc,decks:[prior,withCues([a])]}))[0].state,'Unreported A');
const errors=[[110,111,500,'crc'],[112,112,501,'pointer'],[90,114,500,'incomplete']];
const damaged=compareCues(parse({...doc,decks:[withCues([],errors),withCues([])]}));
assert.deepEqual(damaged.map(g=>g.sides[0][0]),errors);
assert.ok(damaged.every(g=>g.delta===null && g.state==='Section error'));
assert.equal(group([signal],[signal]).length,2); // no identity, even at exactly equal times
assert.equal(group([a],[b.with(2,501)])[0].delta,3600); // PID remap is allowed between recordings
assert.equal(group([a],[a])[0].delta,0);
assert.equal(group([b],[a])[0].delta,-3600);
assert.equal(group([out(0,cycle-100)],[out(0,50)])[0].delta,150);
assert.equal(group([out(0,50)],[out(0,cycle-100)])[0].delta,-150);
assert.equal(group([out(0,0)],[out(0,cycle/2)])[0].state,'Ambiguous half-cycle');
assert.equal(group([out(0xffffffff,null)],[out(0xffffffff,8)])[0].state,'No scheduled PTS');
const immediate=out(77,null).with(3,'ImmediateOut').with(9,0);
assert.equal(group([immediate],[a])[0].delta,null);
const [remap]=group([a,a.with(2,501)],[b]);
assert.deepEqual(remap.repeats,[1,0]);
assert.equal(remap.delta,3600);
assert.equal(group([a,b],[])[0].state,'Missing B');
assert.equal(group([a.with(4,88),cancel,a.with(4,88)],[b.with(4,88)])[0].state,'Cancelled');
for (const changed of [a.with(3,'In'),a.with(8,0),a.with(9,0),immediate]) {
    const [g]=group([a],[changed]);
    assert.equal(g.state,'Command changed');
    assert.equal(g.delta,null);
}
for (const changed of [b,a.with(3,'In'),a.with(8,0),a.with(9,0),immediate]) {
    const [g]=group([a,changed],[b]);
    assert.equal(g.state,'Ambiguous');
    assert.equal(g.delta,null);
}
for (const [i,v] of [[0,-1],[0,112],[1,500],[2,502],[3,'unknown'],[4,-1],[4,2**32],[4,null],
        [5,cycle],[5,null],[6,cycle],[7,135001],[7,null],[8,null],[8,-1],[8,cycle],[9,true],[9,2]]) {
    assert.throws(()=>group([a.with(i,v)],[]),/SCTE-35/);
}
for (const row of [null,[],[...a,null],signal.with(4,7),signal.with(8,300).with(9,1),
        cancel.with(8,1).with(9,1),a.with(3,'Cancel'),a.with(3,'ImmediateIn')]) {
    assert.throws(()=>group([row],[]),/SCTE-35/);
}
for (const bad of [null,{},[[0,0,500,'bad']],[[1,0,500,'length']],[[1,1,500,'crc',null]]]) {
    assert.throws(()=>parse({...doc,decks:[withCues([],bad),prior]}),/SCTE-35/);
}
const segment=[1,0,2,'Segment',77,0x34,2**40-1,1,3,1,2,12,10];
const stop=[1,1,2,'Cancel',77,...Array(8).fill(null)];
const unknown=[1,2,99,'Unsupported',...Array(9).fill(null)];
const segmentReport=rows=>{
    const deck=withCues([a,signal]);
    deck.transport.cue_descriptors=rows;
    return compareCues(parse({...doc,decks:[deck,withCues([b])]}));
};
const segmented=segmentReport([segment,stop,unknown]);
assert.deepEqual(segmented[1].descriptors,[segment,stop,unknown]);
assert.equal(segmented[1].delta,null);
assert.equal(segmented[0].delta,3600); // segmentation and splice IDs are separate
for (const row of [segment.with(6,null).with(9,null).with(10,null),stop.with(1,0),
        ...['Components','Length','Identifier'].map(status=>unknown.with(1,0).with(2,2).with(3,status))]) {
    assert.deepEqual(segmentReport([row])[1].descriptors,[row]);
}
for (const [i,v] of [[0,0],[0,2],[1,1],[2,7],[3,'bad'],[4,2**32],[5,0x30],[6,2**40],
        [7,-1],[8,256],[9,null],[10,null],[11,256],[12,-1]]) {
    assert.throws(()=>segmentReport([segment.with(i,v)]),/SCTE-35/);
}
for (const bad of [null,{},[segment,segment],[segment,stop.with(5,2)],
        [segment,stop,unknown.with(4,88)],[[...segment,'private']]]) {
    assert.throws(()=>segmentReport(bad),/SCTE-35/);
}
console.log('PASS picture-relative cue offsets, clock ambiguity, changes, repeats, cancellation and segmentation descriptors.');
}

// The display order differs from the PES order. Two messages share one NAL.
{
    const metadata=structuredClone(doc);
    const [a,b]=metadata.decks;
    const item=(side,i,packet,tag)=>[i,packet,packet*188+10,side.frames[i][1],side.frames[i][3],
        'Avc',4,14,tag];
    a.sei=[item(a,2,1,'Cea608'),[2,1,198,1,3600,'Avc',511,300,'Other'],item(a,1,3,'Cea708')];
    b.sei=[item(b,2,1,'Cea708')];
    assert.deepEqual(parse(metadata).decks,metadata.decks);
    assert.equal(compareSei(a.sei.slice(0,1),b.sei),'Message structure differs');
    assert.equal(compareSei([a.sei[2]],b.sei),'Same message types and sizes');
    assert.equal(compareSei(a.sei,[]),'Messages only on A');
    assert.equal(compareSei(null,b.sei),'No two-sided comparison');
    for(const [k,v] of [[0,1],[1,2],[2,187],[2,189],[3,0],[4,0],[5,'Missing'],[6,137],[7,65537],[8,'invalid']]){
        const corrupt=structuredClone(metadata);
        corrupt.decks[0].sei[0][k]=v;
        assert.throws(()=>parse(corrupt),/SEI/);
    }
    const missing=structuredClone(metadata);
    missing.decks[1].sei[0][0]=null;
    assert.equal(parse(missing).decks[1].sei[0][0],null);
    const tooMany=structuredClone(metadata);
    tooMany.decks[0].sei=Array(257).fill(a.sei[0]);
    assert.throws(()=>parse(tooMany),/SEI/);
}
console.log('PASS SEI packet locations, reordered pictures, caption markers, missing measurements and payload bounds.');

// CEA-608 changes are complete visible screens in display order. Deck B's
// clock starts a second later. The first A picture has a negative timestamp.
{
    const track=(...changes)=>({format:'cea608/1',changes,parity_errors:0,unresolved:0});
    const cc=structuredClone(doc);
    cc.decks[0].captions=track(
        [0,1,[[14,0,0,'LABS']]],[0,2,[[1,2,15,'É♪']]],[1,3,[[3,4,8,'HI']]],
        [3,1,[]],[4,1,[[1,2,2,'A & B']]],[6,4,[[14,31,7,'\u{1D11E}']]]);
    cc.decks[1].captions=track(
        [0,2,[[1,2,1,'É♪']]],[1,1,[[14,0,0,'LA'],[14,2,0,'BS']]],
        [1,3,[[4,4,8,'HI']]],[3,1,[]],[4,1,[[1,2,2,'A + B']]]);
    cc.decks[1].captions.parity_errors=1;
    cc.decks[1].captions.unresolved=2;
    const report=parse(cc);
    const read=captionTimeline(report,1);
    assert.deepEqual(read([0,0]).differences,['Text']);
    assert.equal(read([0,0]).delta,null);
    assert.deepEqual(read([0,0]).next,['pairs',1]);
    assert.deepEqual(read([1,1]).previous,['pairs',0]);
    assert.deepEqual(read([2,2]).differences,['Timing']);
    assert.equal(read([2,2]).delta,3600); // +40 ms against the selected pair
    assert.equal(read([2,2]).screens[0].pts,-3600);
    assert.equal(read([3,3]).delta,0);
    assert.deepEqual(read([3,3]).screens.map(s=>s.cells),[[],[]]);
    assert.deepEqual(read([3,3]).next,['pairs',4]);
    assert.deepEqual(read([4,4]).differences,['Text']);
    assert.equal(read([4,4]).delta,null);
    assert.deepEqual(captionTimeline(report,2)([2,2]).differences,['Style']);
    assert.deepEqual(captionTimeline(report,3)([2,2]).differences,['Placement']);
    const last=captionTimeline(report,4)([6,6]);
    assert.equal(last.screens[0].cells[0].pos,479);
    assert.equal(last.screens[0].cells.length,1);
    assert.equal(last.screens[1].start,null);
    assert.deepEqual(captionTimeline(parse(doc),1)([1,1]).screens,[null,null]);
    const one=captionTimeline(parse({...cc,decks:[cc.decks[0],doc.decks[1]]}),1)([1,1]);
    assert.equal(one.screens[1],null);
    assert.equal(one.delta,null);
    const gap=captionTimeline(parse({...cc,pairs:[[0,0],[2,2],[4,4]]}),1);
    assert.deepEqual(gap([0,0]).next,['1/1/1',0]);
    assert.deepEqual(gap([null,1]).next,['0/3/3',0]);
    assert.deepEqual(gap([3,null]).next,['1/3/3',0]);
    assert.deepEqual(gap([null,3]).previous,['0/3/3',0]);
    assert.deepEqual(gap([4,4]).previous,['1/3/3',0]);
    assert.equal(gap([3,null]).delta,null);
    assert.equal(gap([3,null]).screens[1],null);
    assert.equal(gap([4,4]).next,undefined);
    const missing=structuredClone(cc);
    missing.decks[0].frames[2]=[null,null,null,null,null,'MissingFramePts'];
    assert.equal(captionTimeline(parse(missing),1)([2,2]).delta,null);
    missing.decks[0].frames[1]=[0,null,null,null,null,'NoPes'];
    assert.throws(()=>parse(missing),/CEA-608/);
    const corrupt=captions=>assert.throws(()=>parse({...doc,decks:[{...doc.decks[0],captions},doc.decks[1]]}),/CEA-608/);
    for (const bad of [null,{},[],{...track(),format:'cea708/1'},{...track(),unresolved:-1},
            {...track(),parity_errors:4096*62+1}, {...track(),changes:false},
            track([0,1,[]],[0,1,[]]),track([1,4,[]],[1,2,[]]),track([1,1,[]],[0,2,[]]),
            track([0,0,[]]),track([0,5,[]]),track([7,1,[]]),track([0,1,null])]) corrupt(bad);
    for (const bad of [[0,0,16,'A'],[15,0,0,'A'],[0,-1,0,'A'],[0,31,0,'AB'],[0,0,-1,'A'],
            ...['',null,'\n','\t','\u202e','\u2066','\ud800','\u2028','a\u0301'].map(t=>[0,0,0,t])]) {
        corrupt(track([0,1,[bad]]));
    }
    corrupt(track([1,1,[[0,1,3,'ABC'],[0,3,7,'D']]]));
    corrupt(track([1,1,[[1,0,3,'ABC'],[0,0,7,'D']]]));
    console.log('PASS 608 services, clock wrap and offset, gaps, clear, text/style/placement, missing evidence and input bounds.');
}
