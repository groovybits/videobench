import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { openAsBlob } from 'node:fs';
import { mkdtemp, readFile, writeFile, open, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fragmentPrefix } from '../tools/live-sample/fragment-prefix.mjs';
import { previewPrefix } from '../tools/live-sample/preview-prefix.mjs';

const dir = await mkdtemp(join(tmpdir(), 'recorded-prefix-timing-'));
function run(command, args) {
    const result = spawnSync(command, args, { encoding: 'utf8' });
    assert.equal(result.status, 0, `${command}: ${result.stderr || result.error}`);
    return result.stdout;
}
try {
    const source = join(dir, 'source.mp4'), recording = join(dir, 'recording.mp4');
    const output = join(dir, 'prefix.mp4');
    run('ffmpeg', ['-hide_banner', '-loglevel', 'error', '-f', 'lavfi', '-i', 'testsrc2=size=160x90:rate=10',
        '-f', 'lavfi', '-i', 'sine=frequency=440:sample_rate=48000', '-t', '4', '-c:v', 'libx264',
        '-g', '10', '-pix_fmt', 'yuv420p', '-c:a', 'aac',
        '-movflags', 'empty_moov+frag_keyframe+default_base_moof+skip_trailer', source]);
    const bytes = await readFile(source), mdats = [];
    for (let p = 0; p < bytes.length;) {
        const size = bytes.readUInt32BE(p);
        assert(size >= 8 && p + size <= bytes.length);
        if (bytes.toString('ascii', p + 4, p + 8) === 'mdat') mdats.push(p + size);
        p += size;
    }
    assert(mdats.length >= 3);
    const boundary = mdats[1], cut = boundary + 12;
    const partial = bytes.subarray(0, cut);
    await writeFile(recording, partial);
    const writer = await open(recording, 'a');
    try {
        assert.equal(fragmentPrefix(partial), boundary);
        const destination = {
            async createWritable() {
                const f = await open(output, 'w');
                return { write: data => f.writeFile(new Uint8Array(data)), close: () => f.close(), abort: () => f.close() };
            },
            async getFile() { return new File([await openAsBlob(output)], 'prefix.mp4', { type: 'video/mp4' }); }
        };
        const preview = await previewPrefix(await openAsBlob(recording), { destination, signal: new AbortController().signal });
        assert.deepEqual(await readFile(recording), partial);
        assert.equal(preview.size, boundary);
        assert.deepEqual(await readFile(output), bytes.subarray(0, boundary));
        await writer.write(bytes.subarray(cut));
        assert.deepEqual(await readFile(recording), bytes);
        const probe = JSON.parse(run('ffprobe', ['-v', 'error', '-show_entries', 'stream=index,codec_type:packet=stream_index,dts', '-show_packets', '-show_streams', '-of', 'json', output]));
        for (const type of ['video', 'audio']) {
            const streams = probe.streams.filter(stream => stream.codec_type === type);
            assert.equal(streams.length, 1);
            const packets = probe.packets.filter(packet => packet.stream_index === streams[0].index);
            assert(packets.length > 1, `${type} needs multiple packets`);
            let previous;
            for (const packet of packets) {
                assert.notEqual(packet.dts, undefined, `${type} packet missing DTS`);
                const dts = BigInt(packet.dts);
                if (previous !== undefined) assert(dts > previous, `${type} DTS is not strictly increasing`);
                previous = dts;
            }
        }
        run('ffmpeg', ['-hide_banner', '-v', 'error', '-xerror', '-i', output, '-map', '0:v:0', '-map', '0:a:0', '-f', 'null', '-']);
        console.log('recorded-prefix-timing: partial tail discarded, A/V DTS monotonic, decoded, recording continued intact');
    } finally { await writer.close(); }
} finally { await rm(dir, { recursive: true, force: true }); }
