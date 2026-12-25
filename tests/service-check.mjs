// SPDX-License-Identifier: LGPL-2.1-or-later
// Run node tests/service-check.mjs. Synthetic text-worker results only.
import assert from 'node:assert/strict';
import {compareServices} from '../lab/videobench/tape-text.js';

const scan=(...tracks)=>({tracks,warnings:[]});
const secret='PRIVATE';
const cue=(pts,text=secret)=>({pts,text,rows:text?[{row:1,col:0,style:7,text}]:[]});
const clear=pts=>cue(pts,'');
const cc=(id='CC1',cues=[cue(10),clear(20)])=>({
    kind:id.startsWith('CC')?'608':'708',id,label:secret,cues,issues:[]
});
const page=(pid,page=888)=>({...cc(),kind:'teletext',id:'TTX-'+pid+'-'+page,pid,page,language:'eng'});
const source=scan(cc());
function check(a,b,expected='check') {
    const rows=compareServices(a,b);
    assert.equal(rows.length,1);
    const [row]=rows;
    assert.equal(row.state,expected);
    assert.doesNotMatch(JSON.stringify(row),/PRIVATE|4863|TTX-|eng|fra/);
    return row;
}

// A pending or failed reader is distinct from a complete scan with no text.
for (const pending of [null,{tracks:null,warnings:[]},{tracks:[]}]) {
    assert.deepEqual(compareServices(source,pending),[]);
    assert.deepEqual(compareServices(pending,source),[]);
}
assert.deepEqual(compareServices(scan(),scan()),[]);
assert.deepEqual(check(source,scan(),'missing'),{
    service:'CC1',a:'1 cue · 1 clear',b:'—',state:'missing',note:'No service found on B.'
});
assert.match(check(scan(),source).note,/Only seen on B/);
check(scan(cc('CC1',[])),scan());
check(source,scan(cc('CC1',[clear(20)])));
check(scan(page(4863)),scan({...page(14),cues:[],issues:[secret]}));

// Independent numbering survives remuxes, reordered tracks and delayed
// screens. Repeated text is valid for sequence checks even without anchors.
const ids=['CC1','CC2','CC3','CC4','S1','S10','S63'];
const a=scan(...ids.map(id=>cc(id)),page(4863),page(4863,100));
const b=scan(page(250,100),page(251),...ids.map(id=>cc(id,[cue(800),clear(910)])));
const rows=compareServices(a,b);
assert.deepEqual(rows.map(r=>r.service),[
    'CC1','CC2','CC3','CC4','708 S1','708 S10','708 S63','Page 888','Page 100'
]);
assert(rows.every(r=>r.state==='same'));
assert.deepEqual(compareServices(scan(cc('CC2'),cc('S2')),scan(cc('S2'),cc('CC3'))).map(r=>r.state),
    ['missing','same','check']);
const twice=scan(cc('S1',[cue(10),clear(20),cue(30),clear(40)]));
assert.equal(check(twice,scan(cc('S1',[cue(90),clear(100),cue(120),clear(140)])),'same').a,
    '2 cues · 2 clears');
assert.match(check(twice,scan(cc('S1',[cue(10),cue(20),clear(30),clear(40)]))).note,/order/);
assert.match(check(source,scan(cc('CC1',[cue(10)]))).note,/count/);
assert.match(check(source,scan(cc('CC1',[cue(10,'different'),clear(20)]))).note,/Wording/);
for (const change of [{row:2},{col:3},{style:1},{text:'other run'}]) {
    const target=scan(cc());
    Object.assign(target.tracks[0].cues[0].rows[0],change);
    assert.match(check(source,target).note,/Layout or style/);
}
assert.match(check(scan(page(4863)),scan({...page(14),language:'fra'})).note,/language/);

// Never infer a clear or a missing service from an interruption, even
// when both readers lost the same screen. Never expose warning details.
const loss={...clear(20),issue:secret};
const interrupted=scan(cc('CC1',[cue(10),loss]));
assert.equal(check(source,interrupted).b,'1 cue · 0 clears');
assert.equal(check(source,scan(cc('CC1',[{...cue(10),issue:secret}]))).b,'0 cues · 0 clears');
check(interrupted,interrupted);
check(interrupted,scan());
for (const uncertain of [{...source,warnings:[secret]},scan({...cc(),issues:[secret]})]) {
    check(uncertain,source);
    check(source,uncertain);
    check(uncertain,scan());
}
check(source,{tracks:[],warnings:[secret]});
const duplicated=scan(page(14),page(4863));
assert.match(check(scan(page(123)),duplicated).note,/Multiple tracks/);
check(duplicated,scan());
check(duplicated,duplicated);

const invalid=scan(cc('CC1 '+secret),cc('CC5'),cc('S0'),cc('S64'),cc('S1 '+secret),
    page(14,99),page(14,900),page(14,secret),{...cc(),kind:secret});
assert.deepEqual(compareServices(invalid,scan()),[]);
console.log('PASS selected service comparison, interruptions, warnings and privacy');
