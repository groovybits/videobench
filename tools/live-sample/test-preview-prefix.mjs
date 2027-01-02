import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtemp, readFile, writeFile, appendFile, open, rm } from 'node:fs/promises';
import { openAsBlob } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { previewPrefix } from './preview-prefix.mjs';

const dir = await mkdtemp(join(tmpdir(), 'preview-prefix-'));
const run = (cmd, args) => { const r = spawnSync(cmd, args, { encoding: 'utf8' }); assert.equal(r.status, 0, r.stderr || String(r.error)); };
try {
    const source = join(dir, 'generated.mp4'), recording = join(dir, 'recording.mp4'), output = join(dir, 'preview.mp4');
    run('ffmpeg', ['-hide_banner','-loglevel','error','-f','lavfi','-i','testsrc2=size=160x90:rate=10',
        '-f','lavfi','-i','sine=frequency=440:sample_rate=48000','-t','4','-c:v','libx264','-g','10',
        '-pix_fmt','yuv420p','-c:a','aac','-movflags','empty_moov+frag_keyframe+default_base_moof+skip_trailer',source]);
    const bytes = await readFile(source), mdats = [];
    for (let p = 0; p < bytes.length;) { const n = bytes.readUInt32BE(p); assert(n >= 8 && p + n <= bytes.length); if (bytes.toString('ascii', p + 4, p + 8) === 'mdat') mdats.push(p + n); p += n; }
    assert(mdats.length >= 3);
    // Generated storage-backed recording remains open while the separate preview is made.
    const cut = mdats[1] + 12;
    await writeFile(recording, bytes.subarray(0, cut));
    const writer = await open(recording, 'a');
    const destination = {
        async createWritable() {
            const f = await open(output, 'w');
            return { write: data => f.writeFile(new Uint8Array(data)), close: () => f.close(), abort: () => f.close() };
        },
        async getFile() { return new File([await openAsBlob(output)], 'preview.mp4', { type: 'video/mp4' }); }
    };
    const signal = new AbortController().signal;
    const reads = [];
    class TrackedBlob extends Blob {
        slice(start, end) { reads.push(end - start); return super.slice(start, end); }
    }
    const snapshot = new TrackedBlob([await openAsBlob(recording)]);
    const file = await previewPrefix(snapshot, { signal, destination });
    assert(file instanceof File); assert.equal(file.size, mdats[1]);
    assert(reads.length > 1 && Math.max(...reads) < snapshot.size);
    await writer.write(bytes.subarray(cut));
    // Decode while the recording handle is still open, after it has grown.
    run('ffmpeg', ['-hide_banner','-v','error','-xerror','-i',output,'-map','0:v:0','-map','0:a:0','-f','null','-']);
    assert.deepEqual(Buffer.from(await file.arrayBuffer()), bytes.subarray(0, mdats[1]));
    await writer.close();
    await assert.rejects(previewPrefix(snapshot, { destination }), TypeError);
    const controller = new AbortController(); controller.abort();
    await assert.rejects(previewPrefix(snapshot, { destination, signal: controller.signal }), { name: 'AbortError' });
    const during = new AbortController(); let aborted = false;
    const cancelDestination = { ...destination, async createWritable() { return {
        async write() { during.abort(); }, async close() { throw Error('must not close'); }, async abort() { aborted = true; }
    }; } };
    await assert.rejects(previewPrefix(await openAsBlob(recording), { destination: cancelDestination, signal: during.signal }), { name: 'AbortError' });
    assert(aborted);
    console.log('preview-prefix: generated storage-backed A/V, growing writer, decode and cancellation passed');
} finally { await rm(dir, { recursive: true, force: true }); }
