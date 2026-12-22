// SPDX-License-Identifier: LGPL-2.1-or-later
// Compare the six raw browser reports and the recorded case-level evidence.
const assert = require('node:assert/strict');
const {readFileSync} = require('node:fs');
const {join} = require('node:path');
const evidence = require('./boundary-results.json');
const folder = process.argv[2];
assert(folder, 'Pass a folder with the six reports described in BOUNDARY.md');
for (const setting of ['standard','stress']) {
    for (const engine of ['chromium','firefox','webkit']) {
        const file = join(folder,setting+'-'+engine+'.json');
        const report = JSON.parse(readFileSync(file,'utf8'));
        assert.equal(report.engine,engine);
        assert.equal(report.stress,setting==='stress');
        assert.equal(report.cases.length,10);
        assert.deepEqual(report.cases,evidence[setting].cases,file);
        console.log(setting,engine,report.version,'matches all recorded case counts and holes');
    }
    for (const direction of ['forward','reverse']) {
        const rows = evidence[setting].cases.map(item=>item[direction]);
        const total = k=>rows.reduce((n,row)=>n+row[k],0);
        assert.equal(total('eligible'),4811);
        for (const key of ['lost','retryLost','wrong','uncertain','wrongBefore','uncertainBefore']) {
            assert.equal(total(key),0);
        }
        console.log(direction,total('prior'),'to',total('correct'),'of',total('eligible'));
    }
}
