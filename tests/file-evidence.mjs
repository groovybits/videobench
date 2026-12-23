// SPDX-License-Identifier: LGPL-2.1-or-later
// Run with node tests/file-evidence.mjs <directory created by prove_tracks.py --save>.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { parseTransport, trackStart, nearestAudio, nearestPicture } from '../lab/videobench/transport.js';

const text=readFileSync(join(process.argv[2],'tracks.json'),'utf8');
const data=parseTransport(text);
const [a,b]=data.decks;
assert.equal(data.pairs.length,25);
for (let i=0;i<2;i++) {
    const tracks=[a.audio[i],b.audio[i]];
    const start=trackStart(data,tracks);
    assert.equal(start[2],10800);
    assert.deepEqual(start.slice(0,2),tracks.map((t,s)=>t[4][0][1]-data.decks[s].frames[0][3]));
    assert.equal(nearestAudio(a,tracks[0],0).ticks,start[0]);
    assert.equal(nearestAudio(b,tracks[1],null),null);
    assert.equal(trackStart(data,[tracks[0],null]),null);
    assert.equal(trackStart({...data,pairs:[]},tracks),null);
}
const wrap=2**33, firstPid=a.audio[0][0];
const probe={...a,frames:[[5,3,564,5,null,'Packet']]};
const track=[firstPid,'mp2',48000,1,[[10,wrap-1],[11,11]]];
assert.deepEqual(nearestAudio(probe,track,0),{packet:10,pts:wrap-1,ticks:-6});
const blocked=structuredClone(probe);
blocked.transport.events.push([6,firstPid,'cc',1]);
assert.equal(nearestAudio(blocked,track,0),null);
assert.equal(trackStart({...data,decks:[blocked,b]},[track,b.audio[0]]),null);
assert.equal(nearestAudio(probe,[firstPid,'mp2',48000,1,[[10,wrap/2+5]]],0),null);
assert.equal(nearestPicture(a,0).id,0);
assert.equal(nearestPicture({frames:[[0,null,null,null,null,'NoPes']]},0),null);
const old=JSON.parse(text);
for (const d of old.decks) {
    assert(d.tables_detail.some(r=>r[3]===2 && r[6][0]===d.program));
    delete d.audio;
    delete d.tables_detail;
}
assert.deepEqual(parseTransport(JSON.stringify(old)).pairs,data.pairs);
for (const edit of [
    d=>d.audio[0][0]=d.pid,
    d=>d.audio[1][0]=d.audio[0][0],
    d=>d.audio[0][1]='<script>',
    d=>d.audio[0][4][0][0]=d.frames[0][1],
    d=>d.audio[0][4][0][1]=wrap,
    d=>d.audio[1][4][0][0]=d.audio[0][4][0][0],
    d=>d.audio[1][4][1][1]=d.audio[1][4][0][1],
    d=>d.tables_detail[0][5]='crc',
    d=>d.tables_detail[0][5]='bogus',
    d=>d.tables_detail[0][1]=d.bytes/188,
    d=>d.tables_detail.find(r=>r[3]===2)[6]=[d.program+1],
    d=>d.tables_detail[0][4]=32,
]) {
    const broken=JSON.parse(text);
    edit(broken.decks[0]);
    assert.throws(()=>parseTransport(JSON.stringify(broken)),/track or table evidence/);
}
console.log('PASS two source clocks, 120 ms offset on both tracks, wrap, faults, stale or malformed fields and older reports');
