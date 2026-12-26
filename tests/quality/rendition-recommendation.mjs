// SPDX-License-Identifier: LGPL-2.1-or-later
import assert from 'node:assert/strict';
import {compareRenditions} from '../../lab/videobench/experiment.js';

const base={samples:70,matched:70,shared:70,width:1280,height:720,hasAudio:true,hasCaptions:false};
const rows=[
    {evidence:{...base,fileBytes:1048576,elapsedMs:200,commonMse:3}},
    {evidence:{...base,fileBytes:2097152,elapsedMs:150,commonMse:1}}
];
const choose=(priority,changes={},limits={})=>compareRenditions(
    [{evidence:{...rows[0].evidence,...changes}},rows[1]],{shape:'wide',priority,...limits}).winner;
assert.equal(choose('size'),0);
assert.equal(choose('time'),1);
assert.equal(choose('error'),1);
assert.equal(choose('error',{}, {maxMiB:1}),0);
assert.equal(choose('error',{commonMse:1.0000001}),null);
assert.equal(choose('time',{elapsedMs:null}),null);
assert.equal(choose('size',{}, {needCaptions:true}),null);
assert.equal(choose('time',{shared:60}),null);
assert.equal(choose('size',{matched:69}),null);
assert.equal(choose('size',{samples:60,matched:60,shared:60}),null);
assert.equal(choose('size',{commonMse:NaN}),null);
assert.equal(choose('other'),null);
assert.equal(compareRenditions([{...rows[0],warnings:true},rows[1]],{shape:'wide',priority:'size'}).winner,null);
console.log('PASS size, time, shared error, limits, ties and incomplete previews');
