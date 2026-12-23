// Run with the output directory of transport/prove_carriage.py --save.
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {join} from 'node:path';
import {carriageLabel,parseTransport} from '../lab/videobench/transport.js';

const raw=readFileSync(join(process.argv[2],'carriage.json'),'utf8');
const data=parseTransport(raw);
const [a,b]=data.decks.map(deck=>deck.transport.carriage);
assert.deepEqual([a.length,b.length],[8,2]);
assert.match(carriageLabel(a[0]),/eng · Page 888/);
assert.match(carriageLabel(a[1]),/fra · Page 123/);
assert.match(carriageLabel(a[2]),/VBI teletext · spa · Page 299/);
assert.match(carriageLabel(b[0]),/eng · Page 889/);
assert.match(carriageLabel(a[5]),/Empty ancillary/);
assert.match(carriageLabel(a[7]),/Invalid VBI/);
for (const change of [
    r=>r[0][0]++,r=>r[0][1]=256,r=>r[0][1]=0,r=>r[0][2]='Unknown',
    r=>r[0][3]='ENG',r=>r[0][3]='aa',r=>r[0][4]=32,r=>r[0][5]=0,r=>r[0][6]=100,
    r=>r[0].push(12),r=>r[4][6]=0,r=>r[2]=null
]) {
    const doc=JSON.parse(raw);
    change(doc.decks[0].transport.carriage);
    assert.throws(()=>parseTransport(JSON.stringify(doc)),/transport counters/);
}
console.log('PASS PMT descriptor associations, multiple languages, page labels and 12 invalid edits');
