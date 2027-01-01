// SPDX-License-Identifier: LGPL-2.1-or-later
'use strict';
const assert=require('node:assert/strict');
const {readFileSync}=require('node:fs');
const {runInNewContext}=require('node:vm');

// Exercise the panel formatter without starting the player.
const source=readFileSync(require.resolve('../../lab/videobench/bench.js'),'utf8');
const status=runInNewContext('('+source.match(/function deliveryRasterStatus\([\s\S]*?\n}/)[0]+')');
const av1={codec:'av1'};
const software='A · AV1 Main · Software encoding · ';
assert.equal(status(software+'Auto fit included · 1280 × 540.',av1),
    'A · AV1 Main · Auto fit · 1280 × 540 · Software encoding (max 1280 × 720).');
assert.equal(status(software+'406 × 720.',{...av1,fit720:true},'First 10 s.'),
    'AV1 Main · Fit up to 720p · 406 × 720 · Software encoding (max 1280 × 720). First 10 s.');
assert.equal(status('A · AV1 Main · 1920 × 1080.',av1),
    'A · AV1 Main · 1920 × 1080 · Device encoder.');
assert.equal(status('A · HEVC Main · 640 × 360.',{codec:'hevc',fit720:true}),
    'A · HEVC Main · Fit up to 720p · 640 × 360 · Device encoder.');
assert.equal(status('A · HEVC Main · Software encoding · 640 × 360.',{codec:'hevc'}),
    'A · HEVC Main · 640 × 360 · Software encoding (max 1280 × 720).');
assert.equal(status('Checked during recording.',av1),'Checked during recording.');
assert.equal(status('A · H.264 · 640 × 360.',{},'First 10 s.'),'First 10 s.');
