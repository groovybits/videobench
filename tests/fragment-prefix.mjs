import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, readFileSync, writeFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fragmentPrefix } from '../tools/live-sample/fragment-prefix.mjs';

const dir = mkdtempSync(join(tmpdir(), 'fragment-prefix-'));
function run(cmd, args) {
    const result = spawnSync(cmd, args, { encoding: 'utf8' });
    assert.equal(result.status, 0, `${cmd}: ${result.stderr || result.error}`);
}
try {
    const input = join(dir, 'generated.mp4'), output = join(dir, 'prefix.mp4');
    run('ffmpeg', ['-hide_banner','-loglevel','error','-f','lavfi','-i','testsrc2=size=160x90:rate=10',
        '-f','lavfi','-i','sine=frequency=440:sample_rate=48000','-t','3',
        '-c:v','libx264','-g','10','-pix_fmt','yuv420p','-c:a','aac',
        '-movflags','empty_moov+frag_keyframe+default_base_moof+skip_trailer', input]);
    const bytes = readFileSync(input), boxes = [];
    for (let p = 0; p < bytes.length;) {
        const size = bytes.readUInt32BE(p); assert(size >= 8 && p + size <= bytes.length);
        boxes.push({ type: bytes.toString('ascii',p+4,p+8), start:p, end:p+size }); p += size;
    }
    const moofs = boxes.filter(x => x.type === 'moof'), mdats = boxes.filter(x => x.type === 'mdat');
    assert(moofs.length >= 3 && moofs.length === mdats.length);
    assert.equal(fragmentPrefix(bytes), bytes.length);
    const cut = bytes.subarray(0, mdats[1].end + 12);
    assert.equal(fragmentPrefix(cut), mdats[1].end);
    writeFileSync(output, cut.subarray(0, fragmentPrefix(cut)));
    run('ffmpeg', ['-hide_banner','-v','error','-xerror','-i',output,'-map','0:v:0','-map','0:a:0','-f','null','-']);
    assert.equal(fragmentPrefix(bytes.subarray(0, mdats[1].end - 1)), mdats[0].end);
    assert.equal(fragmentPrefix(bytes.subarray(0, mdats[0].end + 3)), mdats[0].end);
    assert.throws(() => fragmentPrefix(bytes.subarray(0, mdats[0].end - 1)));
    assert.throws(() => fragmentPrefix(Buffer.from('not an mp4')));
    assert.throws(() => fragmentPrefix(new Uint8Array(64 * 1024 * 1024 + 1)));
    const mutate = (at, value) => { const copy = Buffer.from(bytes); copy.writeUInt32BE(value, at); return copy; };
    assert.throws(() => fragmentPrefix(mutate(0, 4)));
    assert.throws(() => fragmentPrefix(mutate(moofs[1].start, 4)));
    assert.throws(() => fragmentPrefix(mutate(moofs[1].start, 0xffffffff)));
    const firstMfhd = bytes.indexOf('mfhd', moofs[0].start);
    assert.throws(() => fragmentPrefix(mutate(firstMfhd + 8, 2)));
    const mfhd = bytes.indexOf('mfhd', moofs[1].start);
    assert.throws(() => fragmentPrefix(mutate(mfhd + 8, 999)));
    const trun = bytes.indexOf('trun', moofs[0].start);
    assert.throws(() => fragmentPrefix(mutate(trun + 12, 1)));
    const tfdt = bytes.indexOf('tfdt', moofs[1].start);
    const brokenClock = Buffer.from(bytes); brokenClock[tfdt + 11] ^= 1;
    assert.throws(() => fragmentPrefix(brokenClock));
    const gap = Buffer.concat([bytes.subarray(0, mdats[0].end), Buffer.from('0000000866726565','hex'), bytes.subarray(mdats[0].end)]);
    assert.throws(() => fragmentPrefix(gap));
    console.log('fragment-prefix: generated audio/video, truncated decode and rejection checks passed');
} finally { rmSync(dir, { recursive:true, force:true }); }
