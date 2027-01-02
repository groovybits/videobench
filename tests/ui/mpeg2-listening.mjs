// SPDX-License-Identifier: LGPL-2.1-or-later
// From the checkout root, with Node 22.12+ and FFmpeg:
// python3 tests/ui/mpeg2-profiles.py generate --matrix acceptance --jobs 1
// node tests/ui/mpeg2-listening.mjs .scratch/mpeg2-playback-21/reference.json
// TEST_WASM and TEST_MONITOR may point to local builds of the two engine files.
import assert from 'node:assert/strict';
import {spawnSync} from 'node:child_process';
import {readFileSync} from 'node:fs';
import {dirname, join} from 'node:path';
import {pathToFileURL} from 'node:url';

const reference = process.argv[2] ?? '.scratch/mpeg2-playback-21-verified/reference.json';
const matrix = JSON.parse(readFileSync(reference));
assert.equal(matrix.schema, 'videobench.mpeg2-playback.v1');
const engine = 'lab/videobench/engine/';
const {transportMonitorPCM:transportPCM} = await import(pathToFileURL(process.env.TEST_MONITOR ?? engine + 'transport-pcm.js'));
const decoder = await WebAssembly.compile(readFileSync(process.env.TEST_WASM ?? engine + 'decoder.wasm'));
const rate = 48000;

async function openMonitor(bytes) {
    const {exports: e} = await WebAssembly.instantiate(decoder, {env: {
        read_at(offset, dest, count) {
            if (offset < 0 || count <= 0 || count > 131072 || offset + count > bytes.length ||
                dest < 0 || dest + count > e.memory.buffer.byteLength) return -1;
            new Uint8Array(e.memory.buffer, dest, count).set(bytes.subarray(offset, offset + count));
            return count;
        }
    }});
    e._initialize();
    return options => transportPCM(e, {size: bytes.length, startUs: 0, ...options});
}

function checkTone(samples, channel, hz) {
    // A half-second interior window contains whole cycles of both fixture tones.
    let re = 0, im = 0, energy = 0;
    for (let i = rate / 4; i < 3 * rate / 4; i++) {
        const phase = 2 * Math.PI * hz * i / rate;
        const sample = samples[2 * i + channel];
        re += sample * Math.cos(phase);
        im += sample * Math.sin(phase);
        energy += sample * sample;
    }
    const fraction = 2 * (re * re + im * im) / (rate / 2 * energy);
    assert.ok(fraction > 0.99, `channel ${channel} expected ${hz} Hz, energy fraction ${fraction}`);
}

function decodeReference(file, c, firstPTS) {
    // Check the listening mix with FFmpeg's own matrix implementation.
    // Normalize each channel independently, excluding the low-frequency track.
    const pan=c.audio_channels===6
        ? 'pan=stereo|c0<c0+0.70710678*c2+0.70710678*c4|c1<c1+0.70710678*c2+0.70710678*c5,'
        : '';
    const {status, error, stdout, stderr} = spawnSync('ffmpeg', [
        '-nostdin', '-nostats', '-copyts', '-threads', '1', '-i', file,
        '-map', '0:' + c.audio_selector, '-af', pan+'asettb=1/48000,ashowinfo', '-f', 's16le', '-'
    ]);
    if (error) throw error;
    assert.equal(status, 0, stderr.toString().slice(-500));
    let frames = 0;
    for (const [, pts, count] of stderr.toString().matchAll(/ashowinfo.*? pts:(-?\d+).*? nb_samples:(\d+)/g)) {
        assert.equal(Number(pts), Math.round(firstPTS * rate / 90000) + frames, file + ' decoded PTS');
        frames += Number(count);
    }
    assert.ok(frames > 0);
    assert.equal(stdout.length, frames * 4);
    return new Int16Array(stdout.buffer, stdout.byteOffset, stdout.length / 2);
}

async function compare(blob, ref, c, offset, endUs) {
    assert.equal(blob.type, 'audio/wav');
    const wav = Buffer.from(await blob.arrayBuffer());
    assert.equal(wav.toString('ascii', 0, 4), 'RIFF');
    assert.equal(wav.toString('ascii', 8, 16), 'WAVEfmt ');
    assert.equal(wav.readUInt16LE(20), 1);
    assert.equal(wav.readUInt16LE(22), 2);
    assert.equal(wav.readUInt32LE(24), rate);
    assert.equal(wav.readUInt16LE(34), 16);
    assert.equal(wav.readUInt32LE(40), wav.length - 44);
    const pcm = new Int16Array(wav.buffer, wav.byteOffset + 44, (wav.length - 44) / 2);
    // Trim pre-picture samples, preserve silence for late starts and stop at
    // picture end or the last available audio sample, whichever comes first.
    const frames = Math.min(Math.ceil(endUs * rate / 1e6), offset + ref.length / 2);
    assert.equal(pcm.length, 2 * frames, 'monitor tail');
    for (let ch = 0; ch < 2; ch++) {
        if (c.audio_channels===2) {
            checkTone(ref, ch, c.audio_tones_hz[ch]);
            checkTone(pcm, ch, c.audio_tones_hz[ch]);
        }
        let error = 0, energy = 0;
        for (let i = 0; i < frames; i++) {
            const actual = pcm[i * 2 + ch];
            if (i < offset) {
                assert.equal(actual, 0, 'nonzero before audio PTS');
                continue;
            }
            const expected = ref[(i - offset) * 2 + ch];
            energy += expected ** 2;
            error += (actual - expected) ** 2;
        }
        // Compare at the specified PTS without searching for a better alignment.
        const rms = Math.sqrt(error / energy);
        assert.ok(rms < 0.01, `channel ${ch} relative RMS error ${rms}`);
    }
    return frames;
}

const covered = new Set();
for (const [name, c] of Object.entries(matrix.cases)) {
    if (!['mp2', 'ac3'].includes(c.audio_codec)) continue;
    const file = join(dirname(reference), c.file);
    const monitor = await openMonitor(readFileSync(file));
    const program = c.selected_program;
    const videoPID = Number(c.selected_video_pid), audioPID = Number(c.selected_audio_pid);
    const streams = c.programs.find(p => p.program_id === program).streams;
    const video = streams.find(s => Number(s.pid) === videoPID);
    const audio = streams.find(s => Number(s.pid) === audioPID);
    assert.equal(video.codec, 'mpeg2video');
    assert.equal(audio.codec, c.audio_codec);
    assert.equal(video.time_base, '1/90000');
    assert.equal(audio.time_base, '1/90000');
    const originUs = Math.round(video.start_pts * 1e6 / 90000);
    const [num, den = 1] = c.rate.split('/').map(Number);
    const endUs = Math.round(c.video_pts.length * den * 1e6 / num);
    const options = {program, videoPID, audioPID, originUs, endUs};
    const reject = overrides => assert.throws(() => monitor({...options, ...overrides}),
        /Could not open the selected MP2 or AC-3 PID/, name + JSON.stringify(overrides));
    if (c.audio_channels===6) covered.add('surround');
    else assert.equal(c.audio_channels, 2);
    const other = c.programs.find(p => p.program_id !== program);
    reject({program: other?.program_id ?? 65535});
    reject({videoPID: other ? Number(other.streams[0].pid) : 8190});
    reject({audioPID: other ? Number(other.streams[1].pid) : 8190});
    if (other) covered.add('cross-service');
    const offset = Math.round((audio.start_pts - video.start_pts) * rate / 90000);
    if (c.expected_audio_offset_ms) {
        assert.equal(Math.sign(offset), Math.sign(c.expected_audio_offset_ms));
        covered.add(offset > 0 ? 'lag' : 'lead');
    }
    const ref = decodeReference(file, c, audio.start_pts);
    const {wave,sourceChannels} = monitor(options);
    assert.equal(sourceChannels,c.audio_channels);
    const frames = await compare(wave, ref, c, offset, endUs);
    covered.add(c.audio_codec);
    console.log(name, 'offset', offset, 'frames', frames);
}
for (const key of ['mp2', 'ac3', 'lead', 'lag', 'cross-service', 'surround'])
    assert.ok(covered.has(key), 'missing coverage for ' + key);
