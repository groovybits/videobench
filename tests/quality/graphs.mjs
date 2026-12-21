// Offline data checks for the plots. The native FFmpeg combinations are in check.mjs.
import {strict as assert} from 'node:assert';
import {activityCSV, parseQualityReport, parseSignalsReport} from '../../lab/videobench/quality.js';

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
const native = {vmaf_alias:'neg', frames:[
  {frameNum:0,metrics:{neg:78, v1:90, legacy:80, vmaf:78}},
  {frameNum:1,metrics:{neg:77, v1:82, legacy:82, vmaf:77}},
]};
const traces = parseQualityReport(JSON.stringify(native)).series;
assert.deepEqual(traces.map(t => t.key), ['neg','v1','legacy']);
assert.deepEqual(traces.map(t => t.mean), [77.5,86,81]);
native.frames[1].metrics.vmaf = 79;
assert.throws(() => parseQualityReport(JSON.stringify(native)));
assert.deepEqual(parse([{neg:92, v1:96, legacy:94}]).rows.map(t => t.key), ['neg','v1','legacy']);
assert.throws(() => parse([{neg:10}, {neg:null}]));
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

// Version 2 has independent, timestamped whole-picture and local pHash changes.
const blank = {activity_bits:null, activity_pct:null, activity_peak_bits:null,
  activity_peak_pct:null, activity_tiles:0, activity_gap:null};
const change = {activity_bits:1, activity_pct:1.5625, activity_peak_bits:64,
  activity_peak_pct:100, activity_tiles:6, activity_gap:null};
const steps = [0,40,80,180,220,220,260];
const v2 = steps.map((time_ms,i) => ({...first, time_ms, pts_ms:time_ms-5,
  delta_ms:i ? time_ms-steps[i-1] : null, ...change}));
for (const [i,gap] of [[0,'first'],[3,'interval'],[5,'clock']]) {
  Object.assign(v2[i],blank,{activity_gap:gap});
}
Object.assign(v2[2],blank);
const parseV2 = frames => parseSignalsReport(JSON.stringify({
  videobench_signals:2, decks:[{...a,frames},{...a,frames:v2.slice(0,5)}],
}));
const [one,two] = parseV2(v2);
assert(!one.timed && two.timed);
assert.equal(one.series.filter(row => row.activity).length,2);
assert.deepEqual(one.series[0].values,[null,1,null,null,1,null,1]);
assert.equal(one.series[0].low,0);
assert.equal(one.series[0].high,64);
assert.equal(one.series[1].mean,64);
assert.equal(activityCSV(one.activity).split('\r\n')[2],'1,35,40,40,1,1.5625,64,100,6,');
assert.equal(activityCSV(one.activity).split('\r\n')[4],'3,175,180,100,,,,,0,interval');
for (const [i,patch] of [[0,change],[1,{activity_bits:-1}],[1,{activity_peak_bits:65}],
  [1,{activity_pct:1}],[1,{activity_peak_pct:'100'}],[1,{activity_tiles:0}],
  [1,{activity_tiles:10}],[1,{activity_peak_bits:1.5}],[1,{activity_gap:undefined}],
  [1,{activity_gap:'=formula'}],[1,{pts_ms:12}],[1,{time_ms:40.0001}],
  [3,change],[5,change],[2,{activity_bits:0}],[1,{activity_peak_bits:null}]]
) assert.throws(() => parseV2(v2.map((f,j) => j === i ? {...f,...patch} : f)));
assert.throws(() => signals({...a,frames:v2},a));
console.log('PASS activity v2, clocks, inactive tiles, fixed scale, CSV and gaps.');
