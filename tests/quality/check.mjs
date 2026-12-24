// Native, offline integration checks against the generated media in ../ui.
import {strict as assert} from 'node:assert';
import {mkdtempSync, readFileSync, rmSync, symlinkSync, existsSync} from 'node:fs';
import {fileURLToPath} from 'node:url';
import {dirname, join} from 'node:path';

import {execFileSync, spawnSync} from 'node:child_process';
import {qualityCommand, parseQualityReport} from '../../lab/videobench/quality.js';

const here = dirname(fileURLToPath(import.meta.url));
const bin = process.env.PATH;
const samples = execFileSync('sh',[join(here,'../ui/fixtures.sh'),'quality-short'],{encoding:'utf8'}).trim();
const switches = ['VMAF', 'PSNR', 'SSIM', 'CAMBI'];
const metrics = [['neg', 'v1', 'legacy'], ['psnr_y','psnr_cb','psnr_cr'], ['float_ssim'], ['cambi_full_reference']];
try {
  for (let mask = 0; mask < 16; mask++) {
    const cwd = mkdtempSync(join(here, '.test-'));
    try {
      symlinkSync(join(samples,'a.mp4'), join(cwd, 'reference.mp4'));
      symlinkSync(join(samples,'b.mp4'), join(cwd, 'encode.mp4'));
      const model = 'vmaf_v1.0.16_3d0h.json';
      if (mask === 1) {
        const missing = spawnSync('/bin/sh', ['-c', qualityCommand(new Set(['VMAF']))], {cwd});
        assert.notEqual(missing.status, 0);
        assert.equal(existsSync(join(cwd, 'alignment.log')), false);
      }
      symlinkSync(join(samples, model), join(cwd, model));
      const chosen = switches.filter((_, i) => mask & (1 << i));
      const command = qualityCommand(new Set(chosen));
      assert.match(command, /-noauto_conversion_filters/);
      assert.equal(command.match(/-protocol_whitelist file -f mov -enable_drefs 0 -use_absolute_path 0 -i (reference|encode)\.mp4/g)?.length, 2);
      // The exact fixed POSIX snippet offered by the copy button. No user inputs.
      const result = spawnSync('/bin/sh', ['-c', command], {cwd, env: {PATH: bin}, timeout: 60000});
      assert.equal(result.status, 0, result.stderr.toString());
      const log = readFileSync(join(cwd, 'alignment.log'), 'utf8');
      assert.equal(result.status, 0, log);
      const pairs = [...log.matchAll(/pair=(\d+) reference=(\d+) candidate=(\d+)/g)].map(m=>m.slice(1).map(Number));
      assert.deepEqual(pairs, Array.from({length:11}, (_, i) => [i, i < 5 ? i : i+1, i]));
      const file = join(cwd, 'quality.json');
      assert.equal(existsSync(file), !!mask);
      if (mask) {
        const text = readFileSync(file, 'utf8');
        const {count, rows} = parseQualityReport(text);
        const {pooled_metrics} = JSON.parse(text);
        assert.equal(count, 11);
        assert.deepEqual(rows.map(r => r.key), metrics.filter((_,i) => mask & (1 << i)).flat());
        for (const r of rows) {
          assert.ok(Math.abs(pooled_metrics[r.key].mean - r.mean) < 1e-6);
          assert.equal(pooled_metrics[r.key][r.key === 'cambi_full_reference' ? 'max' : 'min'], r.value);
        }
        console.log(mask, count, 'pairs', rows.map(r => r.key + '=' + r.mean.toFixed(r.precision)).join(' '));
      } else console.log(mask, '11 pairs, alignment only');
    } finally {
      rmSync(cwd, {recursive:true});
    }
  }
} finally {
  rmSync(samples, {recursive:true});
}
assert.equal(qualityCommand(new Set(['untrusted'])), qualityCommand(new Set()));
const frame = {frameNum:0, metrics:{vmaf:77, unknown:'<tag>'}};
const parseFrames = rows => parseQualityReport(JSON.stringify({frames:rows}));
assert.equal(parseFrames([frame]).rows.length, 1);
// The native VMAF reader accepts 4,096 pairs and 16 MiB. The separate Tools
// importer retains its 4 MiB file cap, exercised in tests/ui/stress.cjs.
const atLimit = Array.from({length:4096}, (_,frameNum) => ({frameNum, metrics:{vmaf:1}}));
assert.equal(parseFrames(atLimit).count, 4096);
const fullText = JSON.stringify({frames:[frame]}).padEnd(16 * 1024 * 1024);
assert.equal(parseQualityReport(fullText).count, 1);
assert.throws(() => parseQualityReport(fullText + ' '), /Invalid or incomplete/);
for (const bad of [
  [], [null], [false], [{frameNum:1, metrics:{vmaf:1}}],
  [{frameNum:0, metrics:{vmaf:'<tag>'}}], [{frameNum:0, metrics:{vmaf:1e20}}],
  [{frameNum:0, metrics:{unknown:0}}], [frame, {frameNum:1, metrics:{float_ssim:1}}],
  [...atLimit, {frameNum:4096, metrics:{vmaf:1}}],
]) assert.throws(() => parseFrames(bad));
for (const bad of ['not json','null','{"frames":[{"frameNum":0,"metrics":{"vmaf":1e400}}]}']) {
  assert.throws(() => parseQualityReport(bad));
}
console.log('PASS 16 command combinations, exact alignment maps and parser checks.');
