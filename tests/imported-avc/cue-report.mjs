// SPDX-License-Identifier: LGPL-2.1-or-later
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { mkdtempSync, mkdirSync, openAsBlob, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import generator from './generate.cjs';
import { sectionCRC } from '../../lab/videobench/file-ts/psi.mjs';
import { createPacketMeter, scanMetadata, selectTransportVideo, verifiedImportedAVCMap } from '../../lab/videobench/transport-picture.js';
import { setPacketPictureContext } from '../../lab/videobench/packet-finding.js?v=studio023';
import { mountPacketMonitor, mountTransport, parseTransport, seiCaptionComparison, transportClock, verifyTransport, verifyTransportEvidence } from '../../lab/videobench/transport.js';

const packet = 188, pmt = 4096, cuePID = 500, otherCuePID = 501, target = 8;
const goodEvent = 8001, badEvent = 8002;
const pidOf = (bytes, offset) => bytes.readUInt16BE(offset + 1) & 8191;
const clip = (program, pid) => generator.source('-mpegts_service_id', String(program),
    '-mpegts_pmt_start_pid', String(pmt), '-streamid', '0:' + pid);

function withCRC(body, corrupt = false) {
    const crc = Buffer.alloc(4);
    crc.writeUInt32BE((sectionCRC(body) ^ Number(corrupt)) >>> 0);
    return Buffer.concat([body, crc]);
}

function addCueStream(bytes, pmtPID, pid) {
    // Extend each copy of the generated single-packet PMT. PES offsets stay fixed.
    const stream = Buffer.from('860000f006050443554549', 'hex'); // CUEI
    stream.writeUInt16BE(0xe000 | pid, 1);
    for (let offset = 0; offset < bytes.length; offset += packet) {
        if (pidOf(bytes, offset) !== pmtPID) continue;
        assert.equal(bytes[offset + 3] & 0x30, 0x10);
        assert.equal(bytes[offset + 4], 0);
        const start = offset + 5;
        const end = start + 3 + (bytes.readUInt16BE(start + 1) & 4095);
        assert(end + stream.length <= offset + packet);
        assert.equal(sectionCRC(bytes.subarray(start, end)), 0);
        const body = Buffer.concat([bytes.subarray(start, end - 4), stream]);
        body.writeUInt16BE(0xb000 | (body.length + 1), 1);
        withCRC(body).copy(bytes, start);
    }
}

function splice(pid, pts, cc, event, corrupt = false) {
    // Timed program splice_insert with no break duration or descriptors.
    const body = Buffer.from('fc302000000000000000fff00f0500001f427fcffffffff8f8000101010000', 'hex');
    body.writeUInt32BE(event, 14);
    body[20] = 0xfe | Math.floor(pts / 2 ** 32);
    body.writeUInt32BE(pts >>> 0, 21);
    const bytes = Buffer.alloc(packet, 255);
    bytes.set([0x47, 0x40 | (pid >> 8), pid & 255, 0x10 | cc, 0]);
    bytes.set(withCRC(body, corrupt), 5);
    return bytes;
}

function probe(bytes, pid, ...args) {
    return JSON.parse(execFileSync('ffprobe', ['-v', 'error', '-select_streams', 'i:' + pid,
        ...args, '-of', 'json', 'pipe:0'], {input: bytes}));
}

function frames(bytes, pid) {
    const {packets} = probe(bytes, pid, '-show_packets', '-show_entries', 'packet=pts,dts,pos');
    return packets.map(p => {
        const offset = Number(p.pos), pts = Number(p.pts);
        assert.equal(pidOf(bytes, offset), pid);
        assert(bytes[offset + 1] & 64);
        return [pts, offset / packet, offset, pts, Number(p.dts), 'Packet'];
    }).sort((a, b) => a[0] - b[0]);
}

function deck(bytes, program, pid, pictures, expectedPrograms = [[program, pid, []]]) {
    const meter = createPacketMeter(bytes.length);
    meter.push(bytes);
    const scan = meter.finish();
    assert.equal(scan.errors.reduce((sum, count) => sum + count, 0), 0);
    assert.deepEqual(scan.programs.map(item => [item.program,
        item.streams.find(stream => stream.kind === 'video')?.pid,
        item.streams.filter(stream => stream.kind === 'cue').map(stream => stream.pid)]), expectedPrograms);
    // Decode the final bytes, including the altered PMT and cue packets.
    const {frames: decoded} = probe(bytes, pid, '-show_frames', '-show_entries', 'frame=pts');
    assert.deepEqual(decoded.map(frame => Number(frame.pts)), pictures.map(row => row[0]));
    const pcr = [], totals = new Map();
    for (let offset = 0; offset < bytes.length; offset += packet) {
        const pid = pidOf(bytes, offset);
        if (!totals.has(pid)) totals.set(pid, [pid, 0, 0, 0, 0]);
        const row = totals.get(pid);
        row[1]++;
        if ((bytes[offset + 3] & 32) && bytes[offset + 4] >= 7 && (bytes[offset + 5] & 16)) {
            const base = bytes.readUInt32BE(offset + 6) * 2 + (bytes[offset + 10] >> 7);
            const extension = bytes.readUInt16BE(offset + 10) & 511;
            pcr.push([offset / packet, pid, base * 300 + extension]);
            row[3]++;
        }
    }
    return [{bytes: bytes.length, sha256: createHash('sha256').update(bytes).digest('hex'),
        program, pid, frames: pictures, transport: {
            pids: [...totals.values()].sort((a, b) => a[0] - b[0]),
            events: [], tables: [], pcr, rates: [], window: null, cues: [],
        }}, scan];
}

const a = clip(101, 256);
const videoB = generator.source('-map', '0:v', '-map', '0:v',
    '-mpegts_pmt_start_pid', String(pmt), '-streamid', '0:256', '-streamid', '1:512',
    '-program', 'program_num=101:st=0', '-program', 'program_num=202:st=1');
const aFrames = frames(a, 256), bFrames = frames(videoB, 512);
const otherFrames = frames(videoB, 256);
assert.equal(aFrames.length, 24);
assert.deepEqual(bFrames.map(row => row[0]), aFrames.map(row => row[0]));
assert.deepEqual(otherFrames.map(row => row[0]), bFrames.map(row => row[0]));
const [pts, picturePacket, pictureByte] = bFrames[target];
assert.notEqual(otherFrames[target][2], pictureByte);
const otherPacket = videoB.length / packet, cuePacket = otherPacket + 1, badPacket = cuePacket + 1;
addCueStream(videoB, pmt, otherCuePID);
addCueStream(videoB, pmt + 1, cuePID);
const other = splice(otherCuePID, pts, 0, goodEvent);
const good = splice(cuePID, pts, 0, goodEvent);
const bad = splice(cuePID, pts, 1, badEvent, true);
const b = Buffer.concat([videoB, other, good, bad]);
// Earlier selection has the same size and video but a different digest.
const previous = Buffer.concat([videoB, other, splice(cuePID, pts, 0, goodEvent, true), bad]);
const [reference] = deck(a, 101, 256, aFrames);
const muxPrograms = [[101, 256, [otherCuePID]], [202, 512, [cuePID]]];
const [candidate, scan] = deck(b, 202, 512, bFrames, muxPrograms);
const [alternate] = deck(b, 101, 256, otherFrames, muxPrograms);
const valid = [cuePacket, cuePacket, cuePID, 'Out', goodEvent, pts, 0, pts, null, null];
const foreign = [otherPacket, otherPacket, otherCuePID, ...valid.slice(3)];
const corrupt = [badPacket, badPacket, cuePID, 'Out', badEvent, pts, 0, pts, null, null];
candidate.transport.cues = [foreign, valid, corrupt];
alternate.transport.cues = candidate.transport.cues;
const alternateEvidence = scanMetadata(b, scan, alternate);
assert.deepEqual(alternateEvidence.cues, [{packet: otherPacket, id: goodEvent, kind: 'Out', pts}],
    'The CRC failure belongs only to the selected cue program');
assert.deepEqual([...alternateEvidence.cuePictures], [foreign],
    'The other cue is valid when its own program is selected');
const evidence = scanMetadata(b, scan, candidate);
assert.deepEqual(evidence?.cues, [
    {packet: cuePacket, id: goodEvent, kind: 'Out', pts},
    {packet: badPacket, error: 'CRC mismatch'},
]);
assert.deepEqual([...evidence.cuePictures], [valid], 'Only the selected program’s CRC-valid cue can navigate');

candidate.transport.cues = [foreign, valid];
candidate.transport.cue_errors = [[badPacket, badPacket, cuePID, 'crc']];
const report = JSON.stringify({format: 'videobench.transport/1', decks: [reference, candidate],
    pairs: aFrames.map((_, i) => [i, i])});
const parsed = parseTransport(report);
const referenceFile = new File([a], 'reference.ts');
let verifiedCues;
assert(await verifyTransport(parsed, [referenceFile, new File([b], 'candidate.ts')], undefined, (side, bytes) => {
    if (side !== 1) return;
    const meter = createPacketMeter(bytes.length);
    meter.push(bytes);
    verifiedCues = scanMetadata(bytes, meter.finish(), parsed.decks[side])?.cuePictures;
}));
const [foreignRow, selectedRow] = parsed.decks[1].transport.cues;
assert.equal(verifiedCues?.has(foreignRow), false);
assert.equal(verifiedCues?.has(selectedRow), true);
await assert.rejects(verifyTransport(parsed, [referenceFile, new File([previous], 'previous.ts')]),
    /Recording B does not match the report/);

const [previousDeck] = deck(previous, 101, 256, otherFrames, muxPrograms);
previousDeck.transport.cues = [foreign];
const previousReport = JSON.stringify({format: 'videobench.transport/1',
    decks: [reference, previousDeck], pairs: parsed.pairs});

async function checkReportSwitch(folder, captionReport, captionInputs, captionDecks) {
    async function saved(name, bytes, pickerName = name) {
        const path = join(folder, name);
        writeFileSync(path, bytes, {flag: 'wx'});
        return new File([await openAsBlob(path)], pickerName);
    }
    const cleanFile = await saved('reference.ts', a);
    const oldFile = await saved('previous.ts', previous, 'recording.ts');
    const newFile = await saved('candidate.ts', b, 'recording.ts');
    const oldReport = await saved('previous.json', previousReport);
    const newReport = await saved('cue.json', report);

    class Element {
        constructor(tag) { this.tag = tag; }
        children = [];
        dataset = {};
        style = {};
        files = [];
        value = '';
        get length() { return this.children.length; }
        get valueAsNumber() { return Number(this.value); }
        get selectedIndex() { return this.children.findIndex(node => node.value === this.value); }
        stepUp() { this.value = Math.min(this.valueAsNumber + 1, this.max); }
        append(...nodes) { this.children.push(...nodes.flatMap(node => node.tag === 'fragment' ? node.children : [node])); }
        before(...nodes) { this.append(...nodes); }
        after(node) { this.next = node; }
        replaceChildren(...nodes) { this.children = nodes; this.value = ''; }
        add(option) { if (!this.length) this.value = option.value; this.append(option); }
        click() { if (!this.disabled) this.onclick?.(); }
        showModal() { this.open = true; }
        focus() {}
        scrollIntoView() {}
        setAttribute() {}
        contains() { return false; }
        addEventListener() {}
        querySelector() { return this.heading ??= new Element('h3'); }
        querySelectorAll() { return this.values ??= Array.from({length: 8}, () => new Element('dd')); }
        getContext() { return {fillRect() {}, strokeRect() {}, fillText() {}, getImageData() {}, putImageData() {}}; }
    }
    const nodes = new Map();
    const el = id => {
        if (!nodes.has(id)) nodes.set(id, new Element());
        return nodes.get(id);
    };
    const find = (node, text, tag) =>
        node.tag === tag && node.textContent === text ? node :
            node.children.map(child => find(child, text, tag)).find(Boolean);
    const document = {getElementById: id => id === 'ts-arrival-file' ? null : el(id.slice(3)),
        addEventListener() {}, createElement: tag => new Element(tag),
        createDocumentFragment: () => new Element('fragment')};
    const globals = {document: globalThis.document, Option: globalThis.Option};
    Object.assign(globalThis, {document, Option: class { constructor(label, value) { this.value = value; } }});
    try {
        const review = mountTransport(() => {});
        const wait = async text => {
            for (let i = 0; i < 100 && el('status').textContent !== text; i++) await delay(10);
            assert.equal(el('status').textContent, text);
        };
        const open = async file => {
            el('file').files = [file];
            el('file').onchange();
            await wait('Report only · Recordings unverified');
        };
        const verify = async file => {
            el('a').files = [cleanFile];
            el('b').files = [file];
            el('b').onchange();
            await wait('Both recordings match the report digests.');
        };
        const cue = (text, tag = 'button') => {
            const control = find(el('counters').children.find(node => node.id === 'ts-cues'), text, tag);
            assert.ok(control, text);
            return control;
        };
        const assertPicture = (program, pid, row) => {
            assert.equal(el('label').textContent, `Pair ${target + 1} of ${aFrames.length}`);
            assert.equal(el('deck-1').heading.textContent, `B · Picture ${target}`);
            assert.deepEqual(el('deck-1').values.slice(0, 5).map(v => v.textContent),
                [program, pid, row[0], row[1], row[2]].map(String));
        };
        const firstPair = `Pair 1 of ${aFrames.length}`;
        assert.equal(oldFile.size, newFile.size);
        await open(oldReport);
        await verify(oldFile);
        const oldJump = cue(`Go to picture ${target} · Program 101 · Exact PTS ${pts}`);
        oldJump.click();
        assertPicture(101, 256, otherFrames[target]);

        await open(newReport);
        el('mode').onchange();
        oldJump.click();
        assert.equal(el('label').textContent, firstPair);
        assert.equal(cue('Cue and picture program evidence unavailable').disabled, true);
        el('a').files = [cleanFile];
        el('b').files = [oldFile];
        el('b').onchange();
        await wait('Recording B does not match the report.');
        assert.equal(cue('Cue and picture program evidence unavailable').disabled, true);

        await verify(newFile);
        assert.deepEqual([review.summary().decks[1].program, review.summary().decks[1].pid], [202, 512]);
        cue(`1/2 · Event ${goodEvent}`, 'span');
        const foreignCue = cue('Cue and picture program evidence unavailable');
        assert.equal(foreignCue.disabled, true);
        foreignCue.click();
        assert.equal(el('label').textContent, firstPair);
        cue('Next record').click();
        cue(`Packet ${cuePacket} · Record 2/2`, 'p');
        cue(`Go to picture ${target} · Program 202 · Exact PTS ${pts}`).click();
        assertPicture(202, 512, bFrames[target]);
        el('mode').onchange();
        cue('▶').click();
        cue('CRC mismatch', 'p');
        cue(`Packet ${badPacket}`, 'p');
        const corruptCue = cue('Section error · no cue time');
        assert.equal(corruptCue.disabled, true);
        corruptCue.click();
        assert.equal(el('label').textContent, firstPair);
        await checkImportedCue(el, find);

        await open(new File([captionReport], 'caption-comparison.json'));
        el('open-sei').click();
        el('a').files = [captionInputs[0]];
        el('b').files = [captionInputs[1]];
        el('b').onchange();
        await wait('Both recordings match the report digests.');
        const compare = find(el('report-sei'), 'Compare verified CC1 changes', 'button');
        assert.ok(compare, 'Both CC1 jumps remain available with two verified markers on A picture 46');
        compare.click();
        assert.equal(el('position').valueAsNumber, 46);
        const sei = el('counters').children.find(node => node.id === 'ts-sei');
        for (const side of [1, 0]) {
            const letter = 'AB'[side], picture = [46, 61][side], deck = captionDecks[side];
            find(sei, 'Go to CC1 change on ' + letter, 'button').click();
            assert.equal(el('position').valueAsNumber, picture);
            const card = el('deck-' + side);
            assert.equal(card.heading.textContent, `${letter} · Picture ${picture}`);
            assert.deepEqual(card.values.slice(0, 6).map(v => v.textContent),
                [deck.program, deck.pid, ...deck.frames[picture].slice(0, 4)].map(String));
        }
    } finally {
        for (const [key, value] of Object.entries(globals)) {
            if (value === undefined) delete globalThis[key];
            else globalThis[key] = value;
        }
    }
}

async function checkImportedCue(el, find) {
    const cleanMux = Buffer.concat([videoB, other, good]);
    const module = new WebAssembly.Module(readFileSync(new URL('../../lab/videobench/engine/decoder.wasm', import.meta.url)));
    const result = {sequences: [], metadata: [{decoded: true}, {decoded: true}],
        pairs: aFrames.map((_, i) => ({reference: i, candidate: i}))};
    const seeks = [];
    const monitor = mountPacketMonitor(null, {getResult: () => result,
        seek(index) { seeks.push(index); monitor.update(index); }});
    async function compare(side, bytes, program, pid) {
        const file = new File([bytes], side + '.ts');
        const selected = await selectTransportVideo(file, program, pid);
        assert(selected.size < file.size);
        const video = Buffer.from(await selected.arrayBuffer());
        if (program === 202) assert.notEqual(frames(video, pid)[target][2], pictureByte);
        const {exports: decoder} = new WebAssembly.Instance(module, {env: {read_at(offset, dest, size) {
            new Uint8Array(decoder.memory.buffer, dest, size).set(video.subarray(offset, offset + size));
            return size;
        }}});
        decoder._initialize();
        assert.equal(decoder.video_open_ts_preview(video.length), 0);
        const decodedTimes = [];
        try {
            let next;
            while ((next = decoder.video_next()) > 0) decodedTimes.push(decoder.video_time_us());
            assert.equal(next, 0);
        } finally { decoder.video_close(); }
        const evidence = await verifiedImportedAVCMap(file, {program, pid, decodedTimes});
        assert.equal(evidence?.picturePackets.length, aFrames.length);
        result.sequences[side === 'a' ? 0 : 1] = evidence.times.map(timeUs => ({timeUs}));
        const clock = transportClock(evidence, {rebaseAbsolutePTS: true});
        assert(clock);
        setPacketPictureContext(result, {file, clock}, side);
        const scanning = monitor.scan(side, file);
        monitor.follow(side, {program, pid});
        await scanning;
    }
    await compare('a', aWithCue, 101, 256);
    await compare('b', cleanMux, 202, 512);
    const panel = el('scan-scte35'), map = el('meter-note').next;
    el('side-a').click();
    const jump = find(panel, `Go to picture ${target} · Program 101 · Exact PTS ${pts}`, 'button');
    assert(jump && !jump.disabled);
    jump.click();
    const [, referencePacket, referenceByte] = aFrames[target];
    assert(map.children.some(node => node.textContent?.trim() ===
        `Sample ${target + 1} · PTS ${pts} · Packet ${referencePacket} · Byte ${referenceByte}`));
    const scrub = map.children.find(node => node.type === 'range');
    assert.equal(scrub.value, String(target + 1));
    el('side-b').click();
    monitor.update(0);
    assert(find(panel, `Packet ${cuePacket} · splice_insert · Out · Event ${goodEvent} · Adjusted PTS ${pts} (90 kHz) · CRC valid`, 'p'));
    const muxJump = find(panel, `Go to picture ${target} · Program 202 · Exact PTS ${pts}`, 'button');
    assert(muxJump && !muxJump.disabled);
    muxJump.click();
    assert(map.children.some(node => node.textContent?.trim() ===
        `Sample ${target + 1} · PTS ${pts} · Packet ${picturePacket} · Byte ${pictureByte}`));
    assert.equal(map.children.find(node => node.type === 'range').value, String(target + 1));
    const picker = el('program');
    picker.value = '101';
    picker.onchange();
    assert(find(panel, `Packet ${otherPacket} · splice_insert · Out · Event ${goodEvent} · Adjusted PTS ${pts} (90 kHz) · CRC valid`, 'p'));
    const inspectOther = find(panel, `Inspect cue packet ${otherPacket} · Exact cue picture unavailable`, 'button');
    assert(inspectOther && !inspectOther.disabled);
    muxJump.click();

    await compare('b', b, 202, 512);
    monitor.update(0);
    inspectOther.click();
    assert.equal(el('finding').hidden, true);
    assert(find(panel, `Packet ${cuePacket} · splice_insert · Out · Event ${goodEvent} · Adjusted PTS ${pts} (90 kHz) · CRC valid`, 'p'));
    assert(find(panel, `Packet ${badPacket} · CRC mismatch`, 'p'));
    const inspectValid = find(panel, `Inspect cue packet ${cuePacket} · Exact cue picture unavailable`, 'button');
    const inspectCorrupt = find(panel, `Inspect cue packet ${badPacket} · CRC mismatch`, 'button');
    assert(inspectValid && inspectCorrupt);
    assert.equal(find(panel, `Go to picture ${target} · Program 202 · Exact PTS ${pts}`, 'button'), undefined);
    inspectValid.click();
    assert.equal(el('finding').textContent.split(' · ').slice(2).join(' · '),
        `Event ${goodEvent} · cue packet ${cuePacket} · byte ${cuePacket * packet} · Program 202 · Adjusted PTS ${pts} (90 kHz). Exact cue picture unavailable.`);
    inspectCorrupt.click();
    assert.equal(el('finding').textContent.split(' · ').slice(2).join(' · '),
        `Cue packet ${badPacket} · byte ${badPacket * packet} · Program 202 · CRC mismatch. Cue picture link unavailable.`);
    jump.click();
    assert.deepEqual(seeks, [target, target]);
    assert.equal(map.children.find(node => node.type === 'range').value, '1');
    console.log('PASS imported cue jump: Program 202, cue packet', cuePacket,
        '→ original picture packet', picturePacket, 'byte', pictureByte, 'PTS', pts,
        '· CRC uncertainty held the playhead while inspecting packets', cuePacket, 'and', badPacket);
}

// libx264 writes unregistered user data in the first access unit of each PID.
// Locate the selected NAL in the original TS, where navigation must point.
function firstSei(bytes, pictures) {
    const [firstPTS, firstPES, firstByte] = pictures[0];
    const signature = Buffer.from('0000010605', 'hex');
    const start = bytes.indexOf(signature, firstByte);
    assert(start >= firstByte && start + signature.length < firstByte + packet);
    const seiByte = start + 3;
    let size = 0, at = start + signature.length;
    while (bytes[at] === 255) { size += 255; at++; }
    assert(at < firstByte + packet);
    size += bytes[at];
    assert(size >= 16);
    return [0, Math.floor(seiByte / packet), seiByte, firstPES, firstPTS, 'Avc', 5, size, 'Unregistered'];
}
const sei = firstSei(b, bFrames);
const aVideo = Buffer.from(a);
addCueStream(aVideo, pmt, cuePID);
const aCuePacket = aVideo.length / packet;
const aWithCue = Buffer.concat([aVideo, splice(cuePID, pts, 0, goodEvent)]);
const aReplacement = Buffer.concat([aVideo, splice(cuePID, pts, 0, goodEvent, true)]);
const [aReport] = deck(aWithCue, 101, 256, aFrames, [[101, 256, [cuePID]]]);
aReport.transport.cues = [[aCuePacket, aCuePacket, ...valid.slice(2)]];
aReport.sei = [firstSei(aWithCue, aFrames)];
const bothReport = JSON.stringify({format: 'videobench.transport/1',
    decks: [aReport, {...candidate, sei: [sei]}], pairs: parsed.pairs});
const both = parseTransport(bothReport);
for (const [left, right, expected] of [
    [aWithCue, b, [true, true]],
    [aWithCue, previous, [true, false]],
    [aReplacement, b, [false, true]],
    [aReplacement, previous, [false, false]],
]) {
    const files = [new File([left], 'a.ts'), new File([right], 'b.ts')];
    const {evidence, errors} = await verifyTransportEvidence(both, files);
    for (const [side, verified] of expected.entries()) {
        const reportDeck = both.decks[side];
        assert.equal(errors[side]?.message, verified ? undefined :
            `Recording ${'AB'[side]} does not match the report.`);
        assert.deepEqual([...evidence[side]?.cuePictures ?? []],
            verified ? [reportDeck.transport.cues.at(-1)] : []);
        assert.deepEqual([...evidence[side]?.seiPictures ?? []], verified ? reportDeck.sei : []);
    }
}
console.log('PASS current recording proof for SCTE-35 and SEI on both decks and either deck alone');
const {transport: referenceCounters, ...seiReference} = reference;
const {transport: candidateCounters, ...seiCandidate} = candidate;
const seiReports = {};
for (const [name, program, pid, linked] of [
    ['sei.json', 202, 512, true],
    ['sei-wrong-pid.json', 202, 256, false],
    ['sei-wrong-program.json', 101, 512, false],
]) {
    const json = JSON.stringify({format: 'videobench.transport/1',
        decks: [seiReference, {...seiCandidate, program, pid, sei: [sei]}], pairs: parsed.pairs});
    const saved = parseTransport(json);
    const originals = [referenceFile, new File([b], 'candidate.ts')];
    let hasLink;
    assert(await verifyTransport(saved, originals, undefined, (side, bytes) => {
        if (side !== 1) return;
        const meter = createPacketMeter(bytes.length);
        meter.push(bytes);
        const deck = saved.decks[1];
        hasLink = scanMetadata(bytes, meter.finish(), deck)?.seiPictures?.has(deck.sei[0]) ?? false;
    }));
    assert.equal(hasLink, linked, name);
    seiReports[name] = json;
}

const output = process.argv[2];
const scratch = mkdtempSync(join(tmpdir(), 'videobench-sei-'));
let captionsA, captionsB;
try {
    execFileSync('python3', ['-B', '-c', `
import sys
from pathlib import Path
from transport.caption_samples import CAPTION, check_captions, pop_on, run

folder = Path(sys.argv[1])
master = folder / 'master.ts'
run('-f', 'lavfi', '-i', 'testsrc2=size=192x112:rate=30:duration=9',
    '-vf', CAPTION['SDR_FILTER'], '-c:v', 'libx264', '-threads:v', '1',
    '-bf', '2', '-x264-params', 'b-adapt=0', '-mpegts_service_id', '101', master)
for side, delay in [('a', 16), ('b', 31)]:
    target = folder / f'captions-{side}.ts'
    CAPTION['inject'](master, target, False, dict(sorted(pop_on(delay).items())), steps=270)
    check_captions(target, delay)
run('-copyts', '-i', folder / 'captions-b.ts', '-map', '0:v', '-c', 'copy',
    '-mpegts_copyts', '1', '-mpegts_service_id', '202', '-mpegts_start_pid', '512',
    folder / 'captions-b-512.ts')
check_captions(folder / 'captions-b-512.ts', 31)
`, scratch]);
    captionsA = readFileSync(join(scratch, 'captions-a.ts'));
    captionsB = readFileSync(join(scratch, 'captions-b-512.ts'));
} finally {
    rmSync(scratch, {recursive: true, force: true});
}

function captionDeck(bytes, program, pid, change) {
    const pictures = frames(bytes, pid);
    const [full] = deck(bytes, program, pid, pictures);
    const {transport, ...saved} = full;
    saved.sei = [change - 14, change].map(id => {
        const [pts, pes, offset] = pictures[id];
        const signature = Buffer.from('0000010604', 'hex');
        const start = bytes.indexOf(signature, offset);
        assert(start >= offset && start + signature.length + 9 < offset + packet);
        const byte = start + 3, size = bytes[start + signature.length];
        assert.equal(bytes.toString('ascii', start + 9, start + 13), 'GA94');
        return [id, pes, byte, pes, pts, 'Avc', 4, size, id === change ? 'CeaMixed' : 'Cea608'];
    }).sort((a, b) => a[2] - b[2]);
    return saved;
}
const captionA = captionDeck(captionsA, 101, 256, 46);
const captionB = captionDeck(captionsB, 202, 512, 61);
// Carry a second field's non-displaying command in a separate SEI NAL on
// A's change picture. The generated packet has adaptation stuffing for it.
const extraMarker = Buffer.from('00000106040eb50031474139340341fffd9420ff80', 'hex');
const multiA = Buffer.from(captionsA);
const [changeA] = captionA.sei.filter(row => row[0] === 46);
const startA = changeA[3] * packet;
const endA = startA + packet;
const payloadA = startA + 5 + multiA[startA + 4];
assert.equal(multiA[endA - 1], 0x80);
assert(multiA.subarray(payloadA - extraMarker.length, payloadA).every(byte => byte === 0xff));
multiA[startA + 4] -= extraMarker.length;
multiA.copy(multiA, payloadA - extraMarker.length, payloadA, endA);
extraMarker.copy(multiA, endA - extraMarker.length);
const multiCaptionA = captionDeck(multiA, 101, 256, 46);
multiCaptionA.sei.push([46, changeA[3], endA - extraMarker.length + 3, changeA[3],
    changeA[4], 'Avc', 4, 14, 'Cea608']);

assert.deepEqual(captionA.frames.map(row => row[0]), captionB.frames.map(row => row[0]));
const captionPairs = captionA.frames.map((_, id) => [id, id]);
const captionFiles = [new File([captionsA], 'captions-a.ts'), new File([captionsB], 'captions-b.ts')];
globalThis.fetch = async url => {
    assert.equal(url.protocol, 'file:');
    assert(url.pathname.endsWith('/caption-core.wasm'));
    return new Response(readFileSync(url));
};
for (const [name, decks, expected] of [
    ['sei-captions.json', [captionA, captionB], [46, 61]],
    ['sei-captions-wrong-pid.json', [captionA, {...captionB, pid: 256}], null],
    ['sei-captions-missing-change.json', [{...captionA, sei: captionA.sei.filter(row => row[0] !== 46)}, captionB], null],
]) {
    const json = JSON.stringify({format: 'videobench.transport/1', decks, pairs: captionPairs});
    const saved = parseTransport(json);
    assert.equal(seiCaptionComparison(saved), null);
    const {evidence, errors} = await verifyTransportEvidence(saved, captionFiles);
    assert(errors.every(error => !error), 'Both recording digests must verify for ' + name);
    const changes = seiCaptionComparison(saved, evidence);
    if (expected) {
        assert.deepEqual(changes.map(({row, text, target}) => [row[0], text, target]),
            expected.map(id => [id, 'FIRST FLASH', ['pairs', id]]));
    } else assert.equal(changes, null, name);
    seiReports[name] = json;
}
const multiDecks = [multiCaptionA, captionB];
const multiReport = JSON.stringify({format: 'videobench.transport/1', decks: multiDecks, pairs: captionPairs});
const multiFiles = [new File([multiA], 'captions-a-two-markers.ts'), captionFiles[1]];
const {evidence: multiEvidence, errors: multiErrors} = await verifyTransportEvidence(parseTransport(multiReport), multiFiles);
assert.deepEqual(multiErrors, []);
assert.equal([...multiEvidence[0].seiPictures].filter(row => row[0] === 46).length, 2);
const reportScratch = mkdtempSync(join(tmpdir(), 'videobench-report-'));
try {
    await checkReportSwitch(reportScratch, multiReport, multiFiles, multiDecks);
    console.log('PASS saved report switches recordings and verified CC1 jumps 46 → 61 → 46 with two markers on A');
} finally {
    rmSync(reportScratch, {recursive: true, force: true});
}
if (output) {
    mkdirSync(output);
    for (const [name, body] of Object.entries({
        'cue.json': report, 'previous.json': previousReport, 'both-metadata.json': bothReport, 'metadata-a.ts': aWithCue,
        'metadata-a-replacement.ts': aReplacement, 'reference.ts': a, 'candidate.ts': b, 'previous.ts': previous,
        'captions-a.ts': captionsA, 'captions-b.ts': captionsB,
        ...seiReports,
    })) writeFileSync(join(output, name), body, {flag: 'wx'});
}
console.log('PASS playable 24-picture pair, program-scoped cue, CRC refusal and prior B digest mismatch',
    {goodEvent, badEvent, program: candidate.program, cuePID, otherCuePID, pts, target, picturePacket, pictureByte});
console.log('PASS saved SEI report links program 202/PID 512 and refuses wrong PID and wrong program', sei);
console.log('PASS verified CC1 FIRST FLASH at A picture 46 and B picture 61; missing change or wrong PID refused');
