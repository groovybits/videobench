// Run with --smoke to exercise the actual POSIX copy commands offline.
import {strict as assert} from 'node:assert';
import {execFileSync, spawnSync} from 'node:child_process';
import {readFileSync, rmSync, statSync, mkdirSync} from 'node:fs';
import {join} from 'node:path';
import {fileURLToPath} from 'node:url';
import {FILTERS,filterCommand,parseFilterList,searchFilterList} from '../../lab/videobench/filters.js';

assert.equal(new Set(FILTERS.map(row => row.id)).size, FILTERS.length);
for (const bad of ['B', undefined + ';echo bad', '__proto__', null, ['a']]) {
  assert.throws(() => filterCommand(bad), RangeError);
  assert.throws(() => filterCommand('hash', bad), RangeError);
}
for (const {id,track} of FILTERS) {
  const a = filterCommand(id);
  const b = filterCommand(id, 'b');
  assert.equal(b, track ? a.replace('reference.mp4','encode.mp4') : a);
  assert.equal(a.match(/-protocol_whitelist file -f mov -enable_drefs 0 -use_absolute_path 0 -i (reference|encode)\.mp4/g)?.length, track ? 1 : 2);
  assert.match(a, /-nostdin -nostats -n /);
  assert.doesNotMatch(a, /https?:|\$|`/);
}
for (const key of ['compare','scenes','psnr','ssim','vmaf','av']) {
  assert.match(filterCommand(key), /(?:framealign|avalign)=file_recovery=1:regional_recovery=1:/);
}
assert.match(filterCommand('ssim'), /\[b\]\[a\]ssim/);
assert.match(filterCommand('vmaf'), /\[b\]\[a\]libvmaf=model=version=vmaf_v0.6.1neg/);
assert.match(filterCommand('av'), /\[0:v:0\]\[1:v:0\]\[0:a:0\]\[1:a:0\]avalign/);
console.log('PASS', FILTERS.length, 'fixed FFmpeg commands, deck mapping and input isolation');
const sample = parseFilterList([
  'Filters:', '  T.. = Timeline support', ' TS. fieldmatch V->V  Restore pictures.',
  ' .. overlay VV->V  <script>this is inert</script>', ' .. audioalign AA->AA  Analyze sound.',
  ' .. sine |->A  Make tone.', ' .. concat N->N  Concatenate clips.', ' .. nullsink V->|  Drop.',
].join('\r\n'));
assert.equal(sample.length,6);
assert.equal(sample[1].description,'<script>this is inert</script>');
assert.equal(searchFilterList(sample,'V','PICTURES')[0].name,'fieldmatch');
assert.equal(searchFilterList(sample,'pair','').length,2);
assert.equal(searchFilterList(sample,'source','tone')[0].name,'sine');
assert.equal(searchFilterList(sample,'sink','')[0].name,'nullsink');
assert.equal(searchFilterList(sample,'N','')[0].name,'concat');
assert.equal(searchFilterList(sample,'A','Invalid term').length,0);
for (const bad of [null, '', 'arbitrary text', 'A'.repeat(262145),'Ä'.repeat(131073),' .. id V->V  abc\n'.repeat(2049)]) {
  assert.throws(() => parseFilterList(bad));
}
if (process.argv.includes('--smoke') || process.argv.includes('--suite')) {
  for (const tool of ['ffmpeg','ffmpeg-phalign']) {
    const raw = execFileSync(tool,['-hide_banner','-filters'],{encoding:'utf8'});
    const rows = parseFilterList(raw);
    assert.deepEqual(rows.map(row => row.name),raw.split('\n').filter(line => line.includes('->')).map(line => line.trim().split(/\s+/)[1]));
    assert.ok(searchFilterList(rows,'V', tool === 'ffmpeg' ? 'blockdetect' : 'framealign').length >= 1);
    console.log('PASS',tool,rows.length,'filters imported');
  }
  const samples = fileURLToPath(new URL('../ui/fixtures.sh', import.meta.url));
  const cwd = execFileSync('sh', [samples], {encoding:'utf8'}).trim();
  try {
    // Replace the unrelated test tones with repeatable shared audio for the two sync graphs.
    for (const [input,output] of [['a.mp4','reference.mp4'],['b.mp4','encode.mp4']]) {
      execFileSync('ffmpeg',['-hide_banner','-loglevel','error','-nostdin','-n','-i',input,'-f','lavfi',
        '-i','anoisesrc=sample_rate=48000:seed=19:duration=2:amplitude=0.3','-c:v','copy','-ac','2','-c:a','aac',output], {cwd});
    }
    function frames(path) {
      const text = execFileSync('ffmpeg', ['-hide_banner','-loglevel','error','-i',path,'-map','0:v:0',
        '-fps_mode','passthrough','-f','framemd5','-'], {cwd,encoding:'utf8'});
      return text.split('\n').filter(line=>line.startsWith('0,')).map(line => line.split(',').at(-1).trim());
    }
    const original = frames('encode.mp4');
    assert.equal(original.length,47);
    for (const {id} of FILTERS) {
      if (process.argv.includes('--suite') && id === 'blend') continue;
      const cmd = filterCommand(id, 'b');
      const {status,stderr,stdout} = spawnSync('/bin/sh', ['-c',cmd], {cwd,encoding:'utf8',timeout:30000});
      assert.equal(status, 0, id + '\n' + stderr.slice(-2000));
      if (cmd.includes(']framealign=')) assert.equal((stderr.match(/pair=\d+ reference=\d+ candidate=/g)||[]).length, 47);
      if (id === 'hash') assert.equal((stderr.match(/lavfi\.phash\.hash=/g)||[]).length,47);
      if (id === 'audio') assert.match(stderr,/lag_samples=0 /);
      if (id === 'av') assert.match(stderr,/av_delta_us=/);
      if (id === 'ssim' || id === 'psnr') assert.match(stdout,/n:47\b/);
      if (id === 'vmaf') {
        const report = JSON.parse(readFileSync(join(cwd,'metrics.json'),'utf8'));
        assert.equal(report.frames.length,47);
        assert.ok(Number.isFinite(report.frames[0].metrics.cambi_full_reference));
        assert.ok(Number.isFinite(report.frames[0].metrics.vmaf));
        assert.notEqual(spawnSync('/bin/sh',['-c',cmd],{cwd}).status,0);
      }
      const output = cmd.match(/ ([a-z]+\.(?:mkv|mp4))$/)?.[1];
      if (output) assert.ok(statSync(join(cwd, output)).size > 1024);
      if (id === 'blocks' || id === 'motion') {
        const overlay = frames(output);
        assert.equal(overlay.length, original.length);
        assert.ok(overlay.some((hash,i) => hash !== original[i]), id + ' must visibly change the decoded picture');
      }
      if (id === 'fps') {
        const converted = frames(output);
        assert.equal(converted.length,59);
        assert.deepEqual([...new Set(converted)],original);
      }
      if (id === 'blend') {
        const slow = frames(output);
        assert.ok(slow.length > original.length && slow.some(hash => !original.includes(hash)));
      }
      console.log('PASS', id);
    }
    const telecine = join(cwd,'telecine');
    mkdirSync(telecine);
    execFileSync('ffmpeg',['-hide_banner','-loglevel','error','-nostdin','-n','-f','lavfi','-i',
      'testsrc2=size=320x180:rate=24000/1001:duration=2','-vf','telecine=first_field=top:pattern=23',
      '-c:v','libx264','-threads','1','reference.mp4'],{cwd:telecine});
    assert.equal(frames('telecine/reference.mp4').length,60);
    execFileSync('/bin/sh',['-c',filterCommand('ivtc')],{cwd:telecine,stdio:'pipe',timeout:30000});
    assert.equal(frames('telecine/film.mkv').length,48);
    console.log('PASS 60 telecine frames → 48 film frames');
  } finally {
    rmSync(cwd, {recursive:true});
  }
}
