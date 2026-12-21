// Offline data checks for the plots. The native FFmpeg combinations are in check.mjs.
import {strict as assert} from 'node:assert';
import {parseQualityReport, parseSignalsReport} from '../../lab/videobench/quality.js';

const parse = values => parseQualityReport(JSON.stringify({
  frames:values.map((metrics, frameNum) => ({frameNum, metrics})),
  pooled_metrics:{vmaf:{mean:0}}, // Ignore supplied summaries.
}));
const quality = parse([1, 3, 3].map(x => ({
  vmaf:100-x, psnr_y:50-x, psnr_cb:48-x, psnr_cr:51-x, float_ssim:1-x/100,
  cambi:x, cambi_source:0.25, cambi_full_reference:x-.25, ignored:'<script>',
})));
assert.equal(quality.count, 3);
assert.deepEqual(quality.rows.map(r => r.key),
  ['vmaf','psnr_y','psnr_cb','psnr_cr','float_ssim','cambi_full_reference']);
assert.equal(quality.series.length, 8);
for (const row of quality.series) {
  assert.equal(row.worst, row.key === 'cambi_source' ? 0 : 1);
  assert.equal(row.value, row.values[row.worst]);
  assert.equal(row.mean, row.values.reduce((a,b) => a+b, 0)/3);
}
assert.deepEqual(quality.series[0].values, [99,97,97]);
assert.deepEqual(parse([{cambi:.25}]).rows.map(r => r.key), ['cambi']);
assert.equal(parse([{cambi_source:2}]).series[0].value, 2);
for (const bad of [
  [{cambi:1}, {cambi_source:2}], [{cambi:0}, {cambi:null}], [{cambi_source:'<script>'}],
  [{cambi_full_reference:1, cambi_source:2}, {cambi_full_reference:2}],
]) assert.throws(() => parse(bad));

const first = {
  pts_ms:-5,time_ms:0,delta_ms:null,jitter_ms:null,block:null,
  black_pct:0, black:0, frozen:0, y:64, u:128, v:128, y_bits:7, u_bits:1, v_bits:1,
  y_diff:0, u_diff:0, v_diff:0,
};
const a = {
  format:'yuv420p', bits:8, color_range:'tv', color_space:'bt709',
  median_delta_ms:40, max_jitter_ms:11, nonpositive_deltas:0, truncated:false,
  frames:[first, {...first, pts_ms:24, time_ms:29, delta_ms:29, jitter_ms:-11, frozen:1,
    block:3, black:1, black_pct:99, y_bits:1},
    {...first, pts_ms:75, time_ms:80, delta_ms:51, jitter_ms:11, block:7}],
};
const b = {format:'yuv420p10le', bits:10, truncated:true,
  frames:[{...first, y:1023, y_bits:10, u_diff:null}]};
const signals = (...decks) => parseSignalsReport(JSON.stringify({videobench_signals:1, decks}));
const [left, right] = signals(a, b);
assert.deepEqual(left.pts, [-5,24,75]);
assert.deepEqual(left.times, [0,29,80]);
assert.equal(left.series.length, 16);
assert.equal(left.fps,25);
assert.equal(left.changed,2);
assert.equal(right.fps,null);
assert.deepEqual(left.series.find(r => r.key === 'fps').values,[null,1e6/29000,1e6/51000]);
const metric = key => left.series.find(r => r.key === key);
assert.equal(metric('frozen').mean, 1/3);
assert.equal(metric('black_pct').value, 99);
assert.equal(metric('jitter_ms').value, -11);
assert.equal(metric('y_bits').value, 1);
assert.equal(metric('delta_ms').mean, 40);
assert.deepEqual(metric('block').values,[null,3,7]);
assert.equal(metric('block').mean, 5);
assert.equal(right.truncated, true);
assert.equal(right.count, 1);
assert(!right.series.some(row => row.key === 'block'));
assert.equal(right.series.find(row => row.key === 'y').high, 1023);
assert.throws(() => signals(a));
assert.throws(() => signals(a,b,b));
assert.throws(() => parseSignalsReport(' '.repeat(4*1024*1024+1)));
assert.throws(() => parseSignalsReport('{"videobench_signals":2,"decks":[]}'));
for (const change of [
  {bits:10}, {format:'<b>frame</b>'}, {color_range:'<img>'}, {truncated:1}, {frames:[]},
  {frames:Array(2049).fill(first)}, {nonpositive_deltas:3}, {max_jitter_ms:'infinite'},
  {unexpected:true},
]) assert.throws(() => signals(a, {...a,...change}));
for (const change of [
  {time_ms:1}, {delta_ms:0}, {black_pct:101}, {black:2}, {frozen:false}, {y:256}, {block:-1},
  {u_bits:9}, {v_bits:1.5}, {v_diff:'<span>'}, {pts_ms:null}, {y_diff:undefined}, {other:0},
]) assert.throws(() => signals(a, {...a, frames:[{...first,...change}]}));
console.log('PASS metric curves, CAMBI inputs, two independent clocks, sparse extrema and invalid reports.');
