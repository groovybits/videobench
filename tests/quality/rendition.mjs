// SPDX-License-Identifier: LGPL-2.1-or-later
import assert from 'node:assert/strict';
import {renditionCheck, draftCaption} from '../../lab/videobench/experiment.js';

const input=Object.freeze({width:1920,height:1080,fileBytes:1048576,elapsedMs:250.5,
    hasAudio:true,hasCaptions:true,matched:24,samples:24,commonMse:0});
const goal=Object.freeze({shape:'wide',needAudio:true,needCaptions:true,maxMiB:1});
const assess=(changes={},options={})=>renditionCheck({...input,...changes},{...goal,...options});
const text=result=>result.lines.join('\n');

for (const [shape,width,height,ratio] of [['wide',1920,1080,'16:9'],['square',720,720,'1:1'],['vertical',1080,1920,'9:16']]) {
    const result=assess({width,height},{shape});
    assert(result.ready);
    assert(result.lines.every(s=>typeof s==='string'));
    for (const pattern of [width+' × '+height,ratio,'1.00 MiB','Audio · Present','Captions · Present',
        '24 / 24','MSE · 0 on common pictures','250.5 ms','Local review only']) assert(text(result).includes(pattern));
    assert(!assess({width:width+1,height},{shape}).ready);
    const approved='Approved 🎬\n\n<notes> staying intact';
    assert.equal(draftCaption('  '+approved.replaceAll('\n','\r\n')+'  ',shape),approved);
}
for (const shape of ['unknown','__proto__',null,1]) {
    assert(!assess({},{shape}).ready);
    assert.equal(draftCaption('hello',shape),'');
}
for (const value of [undefined,{},42,'  ']) assert.equal(draftCaption(value,'wide'),'');
for (const changes of [{width:0},{height:null},{height:100.2},{fileBytes:0},{fileBytes:1048577},
    {hasAudio:false},{hasAudio:1},{hasCaptions:undefined},{matched:23},{matched:25},{samples:0},
    {matched:0,samples:0},{commonMse:undefined},{commonMse:Infinity},{commonMse:-1},{commonMse:65026}]) {
    const result=assess(changes);
    assert(!result.ready);
    assert.match(text(result),/Check ·/);
}
for (const maxMiB of [0,-1,Infinity,'1',NaN]) assert(!assess({},{maxMiB}).ready);
assert(assess({fileBytes:1048577},{maxMiB:null}).ready);
assert.match(text(assess({fileBytes:1048577})),/Over the limit/);
assert.match(text(assess({matched:99999,samples:100000})),/<100% · 1 unpaired/);
assert.match(text(assess({matched:0})),/MSE · Unknown/);
const optional=assess({hasAudio:false,hasCaptions:null,elapsedMs:null},{needAudio:false,needCaptions:false});
assert(optional.ready);
assert.match(text(optional),/Audio · Absent\nCaptions · Unknown/);
assert.match(text(optional),/Encode time · Unknown/);
assert(!renditionCheck().ready);
assert.deepEqual(renditionCheck(input,goal),assess());
console.log('PASS three shapes, byte limit, stream requirements, shared error, gaps, unknowns and approved text');
