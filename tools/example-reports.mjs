// Regenerate the numeric examples from the public fixture generator. Never read user files.
import assert from 'node:assert/strict';
import {execFileSync} from 'node:child_process';
import {readFileSync, copyFileSync, rmSync, writeFileSync} from 'node:fs';
import {fileURLToPath} from 'node:url';
import {join} from 'node:path';
import {qualityCommand, parseQualityReport, parseSignalsReport} from '../lab/videobench/quality.js';
const root = fileURLToPath(new URL('../', import.meta.url));
const dir = execFileSync('sh', [join(root,'tests/ui/fixtures.sh'),'quality'], {encoding:'utf8'}).trimEnd();
try {
  const files=['reference.mp4','encode.mp4'];
  for (const [i,file] of files.entries()) copyFileSync(join(dir,i?'b.mp4':'a.mp4'),join(dir,file));
  const cmd = qualityCommand(new Set(['VMAF','SSIM','PSNR','CAMBI']));
  execFileSync('/bin/sh', ['-c',cmd], {cwd:dir,timeout:60000});
  const log = readFileSync(join(dir,'alignment.log'),'utf8');
  const pairs = [...log.matchAll(/pair=(\d+) reference=(\d+) candidate=(\d+)/g)].map(m=>m.slice(1).map(Number));
  assert.deepEqual(pairs, Array.from({length:47}, (_,i) => [i,i<15?i:i+1,i]));
  const report = readFileSync(join(dir,'quality.json'),'utf8');
  const {series} = parseQualityReport(report);
  const frames = pairs.map(([frameNum]) => ({frameNum,
    metrics:Object.fromEntries(series.map(r=>[r.key,r.values[frameNum]]))}));
  assert.equal(series.length,10);
  const signals = execFileSync('python3', ['-B',join(root,'tools/inspect_video.py'),...files],
    {encoding:'utf8',cwd:dir,timeout:60000});
  const decks = parseSignalsReport(signals);
  assert.deepEqual(decks.map(d=>d.count),[48,47]);
  const samples={'quality.json':{frames}, 'signals.json':JSON.parse(signals)};
  const out = '// Synthetic test pattern. Regenerate with node tools/example-reports.mjs.\n'+
              'export const examples = '+JSON.stringify(samples)+';\n';
  if (process.argv.includes('--write'))
    writeFileSync(join(root,'lab/videobench/example-reports.js'),out);
  console.log('47 verified pairs,',series.length,'quality traces,',decks.map(d=>d.series.length),'deck traces.');
} finally {
  rmSync(dir,{recursive:true,force:true});
}
