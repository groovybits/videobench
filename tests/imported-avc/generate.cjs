// SPDX-License-Identifier: LGPL-2.1-or-later
const assert = require('node:assert/strict');
const {execFileSync} = require('node:child_process');
const {mkdirSync, readFileSync, writeFileSync} = require('node:fs');
const {join} = require('node:path');

const count = 24, packet = 188, program = 202, pid = 512, alternate = 256;
const output = join(__dirname, '../../.test-imported-avc');
const file = bytes => new File([bytes], 'import.ts', {type: 'video/mp2t'});
const source = (...args) => execFileSync('ffmpeg', ['-nostdin', '-v', 'error',
    '-f', 'lavfi', '-i', 'testsrc2=size=320x180:rate=24:duration=1,setparams=range=tv:color_primaries=bt709:color_trc=bt709:colorspace=bt709',
    ...args, '-c:v', 'libx264', '-threads:v', '1', '-bf', '2', '-x264-params', 'b-adapt=0:slices=1',
    '-f', 'mpegts', 'pipe:1']);

function probe(bytes, ...args) {
    return JSON.parse(execFileSync('ffprobe', ['-v', 'error', '-show_programs',
        ...args, '-of', 'json', 'pipe:0'], {input: bytes}));
}

// Same source, multiplex, picture selection and inserted fault as imported-mux-event.cjs.
function generate() {
    const reference = source('-mpegts_service_id', '101');
    // The alternate video carries PCR, leaving the selected video without PCR.
    const mux = source('-map', '0:v', '-map', '0:v', '-streamid', '0:512', '-streamid', '1:256',
        '-program', 'program_num=202:st=0:st=1');
    const {packets} = probe(mux, '-show_packets', '-select_streams', 'v:0');
    const pictures = packets.map(p => ({pts: Number(p.pts), offset: Number(p.pos)}))
        .sort((a, b) => a.pts - b.pts);
    assert.equal(pictures.length, count);
    const bin = offset => Math.floor(offset * 96 / (mux.length + packet));
    const sample = pictures.findIndex(({offset}, i) => i >= 8 && bin(offset) === bin(offset + packet) &&
        !pictures.some(other => other.offset === offset + packet));
    assert(sample >= 8);
    const {pts, offset} = pictures[sample];
    const at = offset + packet;
    assert.equal(mux.readUInt16BE(offset + 1) & 8191, pid);
    assert(mux[offset + 1] & 64);
    // Adaptation only, unchanged CC, invalid PCR reserved bits. All PES bytes are preserved.
    const fault = Buffer.alloc(packet, 255);
    fault.set([0x47, pid >> 8, pid & 255, 0x20 | (mux[offset + 3] & 15), 183, 0x10, 0, 0, 0, 0, 0, 0]);
    const damaged = Buffer.concat([mux.subarray(0, at), fault, mux.subarray(at)]);
    return {reference, damaged, at, sample, pts};
}

function checkProgram(bytes, number, pcr, videoPIDs) {
    const {programs} = probe(bytes);
    assert.deepEqual(programs.map(p => [p.program_id, p.pcr_pid,
        p.streams.filter(s => s.codec_name === 'h264').map(s => Number(s.id))]),
    [[number, pcr, videoPIDs]]);
}

async function verify({reference, damaged, at, sample, pts}) {
    const {createPacketMeter, selectTransportVideo, verifiedImportedAVCMap} =
        await import('../../lab/videobench/transport-picture.js');
    const {packetFinding, setPacketPictureContext} = await import('../../lab/videobench/packet-finding.js?v=studio023');
    const {transportClock} = await import('../../lab/videobench/transport.js');
    const decoder = new WebAssembly.Module(readFileSync(
        require.resolve('../../lab/videobench/engine/decoder.wasm')));

    async function map(bytes, program, pid, singleVideoInput = false) {
        const input = file(bytes);
        const selected = singleVideoInput ? input : await selectTransportVideo(input, program, pid);
        if (!singleVideoInput) {
            const {skippedPackets, omittedSEI, tail} = selected.transportTrim;
            assert.deepEqual([skippedPackets, omittedSEI, tail], [0, 0, 0]);
        }
        const video = new Uint8Array(await selected.arrayBuffer());
        const e = new WebAssembly.Instance(decoder, {env: {read_at(offset, dest, size) {
            new Uint8Array(e.memory.buffer, dest, size).set(video.subarray(offset, offset + size));
            return size;
        }}}).exports;
        e._initialize();
        assert.equal(e.video_open_ts_preview(video.length), 0);
        const decodedTimes = [];
        try {
            let next;
            while ((next = e.video_next()) > 0) decodedTimes.push(e.video_time_us());
            assert.equal(next, 0);
        } finally { e.video_close(); }
        assert.equal(decodedTimes.length, count);
        const evidence = await verifiedImportedAVCMap(input, {program, pid, decodedTimes, singleVideoInput});
        assert.equal(evidence?.picturePackets.length, count);
        return {input, evidence, times: decodedTimes.map(t => t - decodedTimes[0])};
    }

    checkProgram(reference, 101, 256, [256]);
    checkProgram(damaged, program, alternate, [pid, alternate]);
    const scan = bytes => {
        const meter = createPacketMeter(bytes.length);
        meter.push(bytes);
        return meter.finish();
    };
    assert.equal(scan(reference).errors.reduce((a, b) => a + b, 0), 0);
    const report = scan(damaged);
    assert.equal(report.errors.reduce((a, b) => a + b, 0), 1);
    const events = report.firstFaults.filter(Boolean);
    assert.deepEqual(events.map(e => [e.packet, e.pid, e.kind]), [[at / packet, pid, 'invalid']]);

    const a = await map(reference, 101, 256, true);
    const b = await map(damaged, program, pid);
    const control = await map(damaged, program, alternate);
    assert.deepEqual(b.times, a.times);
    assert.deepEqual(control.times, a.times);
    assert.deepEqual(b.evidence.picturePackets[sample].slice(1), [pts, at - packet]);

    // Exercise finding behavior with known one-to-one pairs. The UI run checks actual matching.
    const result = {
        sequences: [a, b].map(deck => deck.times.map(timeUs => ({timeUs}))),
        metadata: [{decoded: true}, {decoded: true}],
        pairs: b.times.map((_, i) => ({reference: i, candidate: i})),
    };
    function finding(deck) {
        const clock = transportClock(deck.evidence, {rebaseAbsolutePTS: true});
        assert(clock);
        setPacketPictureContext(result, {clock, file: deck.input}, 'b');
        return packetFinding('b', {data: report, file: deck.input, program}, result);
    }
    assert.equal(finding(b)?.pair, sample);
    const outside = finding(control);
    assert.equal(outside?.pair, null);
    assert.match(outside.text, /Outside the selected video PID/);
    return {
        bytes: [reference.length, damaged.length], mappedSamples: count,
        event: {program, pid, packet: at / packet, byte: at, kind: 'malformed'},
        picture: {sample: sample + 1, packet: at / packet - 1, byte: at - packet, pts90k: pts,
            seconds: (b.times[sample] / 1e6).toFixed(3)},
        alternateVideoPID: alternate,
    };
}

async function main() {
    const clips = generate();
    const proof = await verify(clips);
    mkdirSync(output, {recursive: true});
    for (const [name, bytes] of [['reference.ts', clips.reference], ['packet-event.ts', clips.damaged]]) {
        const path = join(output, name);
        writeFileSync(path, bytes);
        console.log(path);
    }
    console.log(JSON.stringify(proof));
}
main().catch(error => { console.error(error); process.exitCode = 1; });
