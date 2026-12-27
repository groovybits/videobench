// SPDX-License-Identifier: LGPL-2.1-or-later
// Display-layer fixtures only. No media, scoring, models, or network.
import assert from 'node:assert/strict';
import {measurementRows,reportSections} from '../../lab/videobench/gsi-browser.js';

const quality={count:33,referenceCount:33,candidateCount:33,means:{neg:80.1},
    metrics:[['PSNR Y · dB','34.33'],['PRIVATE','123']]};
const data={
    quality,
    result:{metadata:[{width:1280,height:720,name:'PRIVATE'}]},
    mux:{b:{packets:200,errors:[1,0,0],url:'PRIVATE'}},
    captions:{a:{changes:0},b:{changes:3,teletext:true,text:'PRIVATE'}}
};
const rows=measurementRows(data);
const sections=reportSections(rows);
assert.equal(sections.length,4);
for (const [id,title,tab,text] of [
    ['quality.neg','Picture quality','vmaf',/VMAF NEG · 80\.1/],
    ['quality.psnr_y','Picture quality','vmaf',/PSNR Y · 34\.33 dB/],
    ['transport.b','Transport','ts',/MPEG-TS B · 1 mux error.*200 packets.*packet section 1 of 3/],
    ['text.a','Captions','ts',/Captions A · 0 changes/],
    ['text.b','Captions','ts',/Teletext B · 3 changes/],
    ['format.a','Dimensions','streams',/Picture A · 1280 × 720 px/]
]) {
    const row=rows.find(row=>row.id===id);
    assert.equal(row.source.tab,tab);
    if (tab==='ts') assert.equal(row.source.side,id.at(-1));
    const section=sections.find(section=>section.title===title);
    assert.match(section.evidence,text);
    assert.ok(rows.some(row=>row.id===section.id && row.source.tab===tab));
}
assert.doesNotMatch(JSON.stringify([rows,sections]),/PRIVATE/);
assert.deepEqual(reportSections(measurementRows({
    quality:{...quality,means:{neg:NaN}},
    result:{metadata:[{width:1280}]},
    mux:{b:{packets:200,errors:[]}},
    captions:{a:{changes:null},b:{changes:-1}}
})),[]);
assert.deepEqual(reportSections(measurementRows({})),[]);
console.log('PASS quality, packet scans, captions, teletext and size evidence, missing values and privacy');
