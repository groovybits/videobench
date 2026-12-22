// SPDX-License-Identifier: LGPL-2.1-or-later
// Compare unrounded per-case results and exact added triples to the fixed trial.
const assert=require('node:assert/strict');
const {readFileSync}=require('node:fs');
const {join}=require('node:path');
const baseline=require('./boundary-results.json');
const folder=process.argv[2];
assert(folder,'Pass a folder with the four raw reports from BOUNDARY.md');
const read=name=>JSON.parse(readFileSync(join(folder,name+'.json'),'utf8'));
const stress=read('chrome-stress-edge').cases;
for(const [engine,setting] of [['chrome','standard'],['chrome','stress'],['firefox','stress'],['webkit','stress']]) {
    const report=read(engine+'-'+setting+'-edge');
    assert.equal(report.engine,engine==='chrome'?'chromium':engine);
    assert.equal(report.stress,setting==='stress');
    if(report.stress) assert.deepEqual(report.cases,stress);
    assert.equal(report.cases.length,10);
    for(const dir of ['forward','reverse']) {
        let total=0;
        for(const [i,item] of report.cases.entries()){
            const {repeated,shifted,added,edge,edgeAdded,...base}=item[dir];
            const old=baseline[setting].cases[i];
            assert.equal(item.name,old.name);
            assert.deepEqual(base,old[dir]);
            for(const run of [repeated,shifted,edge]) {
                assert.equal(run.lost+run.wrong+run.uncertain,0);
                assert.equal(run.correct,run.prior+run.gained);
            }
            assert.equal(repeated.gained,0);
            assert.equal(edge.prior,shifted.correct);
            const forward=dir==='forward',del=item.name==='delete',ins=item.name==='insert';
            const block=Array.from({length:16},(_,k)=>[252+k,300+k]);
            assert.deepEqual(added,report.stress && del && forward?block:[]);
            const extra=ins?[228,288,6]:[228,288,4];
            if(!forward) [extra[0],extra[1]]=[extra[1],extra[0]];
            assert.deepEqual(edgeAdded,report.stress && (ins || (del && !forward))?[extra]:[]);
            total+=edge.correct;
        }
        assert.equal(total,report.stress?4769:4810);
        console.log(engine,report.version,setting,dir,total,'of 4811, no wrong, ambiguous or lost pairs');
    }
}
