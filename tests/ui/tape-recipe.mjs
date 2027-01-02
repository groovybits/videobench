// SPDX-License-Identifier: LGPL-2.1-or-later
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {test} from 'node:test';
import {exportRecipe, resolveRecipe} from '../../lab/videobench/tape-recipe.js';
import {packTapeSet, unpackTapeSet, saveProgram, verifyPrograms} from '../../lab/videobench/result-store.js';
import {validBrowserPair} from '../../lab/videobench/experiment.js';
import {createPacketMeter} from '../../lab/videobench/transport-picture.js';

const movie = (bytes, name = 'private.mp4') => new File([bytes], name, {type: 'video/mp4'});
const ssl = value => JSON.parse(JSON.stringify(value));
const cardFor = (decks = 'ab') => ({originalFiles: true, decks, a: '.125', b: '3.25', span: '9.5'});
const rename = (file, name) => new File([file], name, {type: file.type});
const item = (file, id, parent = null) => ({file, id, parent, role: parent === null ? 'source' : 'encode'});

test('local pair, picker take ancestry, framing and delivery track indices', async () => {
    const a = movie('a'), b = movie('b'), old = movie('other');
    const media = {a, b, quality: new Blob(['secret'])};
    const values = {codec: 'h264', container: 'mp4', pixel: 'yuv420p', size: '1280x720',
        fps: 'source', scan: 'progressive', profile: 'auto', mode: 'vbr', bitrate: '8000',
        audio: 'aac', audioRate: '192', audioHz: '48000', channels: '2', videoIndex: '1', audioIndex: '2',
        gop: '60', bframes: '0', speed: 'medium', tune: 'none', refs: '0', lookahead: '0',
        sceneThreshold: '0', maxrate: '0', bufsize: '0', scaler: 'lanczos', range: 'source',
        color: 'source', cropLeft: '24', cropRight: '0', cropTop: '0', cropBottom: '0',
        trimStart: '0', trimLength: '0'};
    const card = {...cardFor(), title: 'secret', localNotes: ['secret'], report: {pairs: [[11, 22]]},
        vmaf: {mean: 99}, selection: {quality: 'secret'}, url: 'https://invalid.example/private', poster: new ArrayBuffer(1),
        delivery: {version: 1, preset: 0, values: {...values, captions: 'text', path: '/private/path'}}};
    packTapeSet(card, media, [{...item(a, 8), camera: true}, item(old, 19, 8), item(b, 24, 19)]);
    const recipe = await exportRecipe(card, media);
    const json = JSON.stringify(recipe);
    assert.doesNotMatch(json, /private|secret|poster|pairs|report|vmaf|quality|captions|path|camera/);
    assert.deepEqual(recipe.files[0], {bytes: 1, sha256: createHash('sha256').update('a').digest('hex'), ts: false});
    const a2 = rename(a, 'master.mp4'), b2 = rename(b, 'current.mp4'), old2 = rename(old, 'older.mp4');
    const restored = await resolveRecipe(ssl(recipe), [old2, b2, a2, movie('unused')]);
    assert.deepEqual(restored.media, {a: a2, b: b2, v0: old2});
    assert.deepEqual(unpackTapeSet(restored.card, restored.media),
        [item(a2, 8), item(old2, 19, 8), item(b2, 24, 19)]);
    assert.deepEqual(restored.card.delivery.values, values);
    assert.deepEqual([restored.card.a, restored.card.b, restored.card.span], ['0.125', '3.25', '9.5']);
    const damaged = ssl(recipe);
    damaged.delivery.values.cropTop = '-4';
    await assert.rejects(resolveRecipe(damaged, [old2, b2, a2]), /cropTop/);
    assert(!('report' in restored.card));
    assert(!('vmaf' in restored.card));
    assert.equal(card.delivery.values.captions, 'text');
});

test('shared File slots preserve aliases, distinct equal-byte takes stay distinct', async () => {
    const a = movie('x'), take = movie('x');
    const media = {a, b: a}, card = cardFor();
    packTapeSet(card, media, [item(a, 1), item(take, 2, 1)]);
    const recipe = await exportRecipe(card, media);
    assert.deepEqual(recipe.slots, {a: 0, b: 0, v0: 1});
    await assert.rejects(resolveRecipe(recipe, [a, a]), /slot v0/);
    const resolved = await resolveRecipe(recipe, [take, a]);
    assert.equal(resolved.media.a, resolved.media.b);
    assert.notEqual(resolved.media.a, resolved.media.v0);
    assert.deepEqual(unpackTapeSet(resolved.card, resolved.media).map(t => t.parent), [null, 1]);
});

test('saved recipe relinks one shared deck file and multiple derived versions', async () => {
    const original = movie('generated original');
    const first = movie('generated original version one');
    const second = movie('generated original version two');
    const card = cardFor(), media = {a: original, b: original};
    packTapeSet(card, media, [item(original, 1), item(first, 2, 1), item(second, 3, 1)]);
    const saved = ssl(await exportRecipe(card, media));
    assert.equal(saved.slots.a, saved.slots.b);
    assert.equal(saved.files.length, 3);
    const pickedOriginal = rename(original, 'original.mp4');
    const pickedFirst = rename(first, 'first.mp4');
    const pickedSecond = rename(second, 'second.mp4');
    const restored = await resolveRecipe(saved, [pickedSecond, pickedOriginal, pickedFirst]);
    assert.equal(restored.media.a, pickedOriginal);
    assert.equal(restored.media.b, pickedOriginal);
    assert.deepEqual(unpackTapeSet(restored.card, restored.media),
        [item(pickedOriginal, 1), item(pickedFirst, 2, 1), item(pickedSecond, 3, 1)]);
});

test('same-name different-content files relink in reverse order and recall B', async () => {
    const a = movie('AAAA', 'take.mp4'), b = movie('BBBB', 'take.mp4');
    const media = {a, b}, card = cardFor();
    packTapeSet(card, media, [item(a, 1), item(b, 2, 1)]);
    const recipe = await exportRecipe(card, media);
    const hash = bytes => createHash('sha256').update(bytes).digest('hex');
    assert.equal(recipe.files[recipe.slots.a].sha256, hash('AAAA'));
    assert.equal(recipe.files[recipe.slots.b].sha256, hash('BBBB'));
    const pickedA = rename(a, 'take.mp4'), pickedB = rename(b, 'take.mp4');
    const restored = await resolveRecipe(ssl(recipe), [pickedB, pickedA]);
    assert.equal(restored.media.a, pickedA);
    assert.equal(restored.media.b, pickedB);
    assert.deepEqual(unpackTapeSet(restored.card, restored.media), [item(pickedA, 1), item(pickedB, 2, 1)]);
});

test('earlier B stays selected with its parent, cue and delivery fit and tracks', async () => {
    const a = movie('master'), earlier = movie('earlier'), later = movie('later');
    const media = {a, b: earlier};
    const values = {codec: 'hevc', container: 'mp4', pixel: 'yuv420p', size: 'fit720',
        fps: 'source', scan: 'progressive', audio: 'aac', videoIndex: '1', audioIndex: '2',
        gop: '60', bframes: '0', scaler: 'bicubic', range: 'source', color: 'source',
        cropLeft: '24', cropRight: '0', cropTop: '0', cropBottom: '0', trimStart: '0', trimLength: '0'};
    const card = {...cardFor(), b: '1.25', delivery: {version: 1, preset: 0, values},
        report: {private: true}};
    packTapeSet(card, media, [item(a, 7), item(earlier, 11, 7), item(later, 19, 11)]);
    const recipe = await exportRecipe(card, media);
    const linked = await resolveRecipe(ssl(recipe), [later, a, earlier]);
    assert.equal(linked.media.b, earlier);
    assert.equal(linked.card.b, '1.25');
    assert.deepEqual(unpackTapeSet(linked.card, linked.media),
        [item(a, 7), item(earlier, 11, 7), item(later, 19, 11)]);
    assert.deepEqual(linked.card.delivery.values, values);
    assert(!('report' in linked.card));
});

test('picture fit controls round trip without measurements and reject invalid settings', async () => {
    const a = movie('master'), b = movie('copy'), media = {a, b};
    const fit = {target: [1280, 720], kernel: 'lanczos',
        a: {range: 'full', crop: [24, 2, 0, 4]}, b: {range: 'limited', crop: [0, 6, 8, 0]}};
    const card = {...cardFor(), pictureFit: fit, picture: {graph: 'unverified'}, report: {pairs: [1]}};
    const recipe = await exportRecipe(card, media);
    assert.deepEqual(recipe.pictureFit, fit);
    const linked = await resolveRecipe(ssl(recipe), [b, a]);
    assert.deepEqual(linked.card.pictureFit, fit);
    assert(!('picture' in linked.card) && !('report' in linked.card));
    const reference = ssl(recipe);
    reference.pictureFit.target = [];
    assert.deepEqual((await resolveRecipe(reference, [a, b])).card.pictureFit.target, []);
    for (const change of [
        f => f.target = [4096, 4096], f => f.target = [32, 4096],
        f => f.target = [1279, 720], f => f.a.crop[0] = 3,
        f => f.b.crop[1] = 8194, f => f.a.range = 'unknown',
        f => f.kernel = 'nearest', f => f.a.graph = 'secret'
    ]) {
        const damaged = ssl(recipe);
        change(damaged.pictureFit);
        await assert.rejects(resolveRecipe(damaged, [a, b]), /picture fit/);
        await assert.rejects(exportRecipe({...card, pictureFit: damaged.pictureFit}, media), /picture fit/);
    }
    const old = ssl(recipe);
    delete old.pictureFit;
    assert(!('pictureFit' in (await resolveRecipe(old, [a, b])).card));
});

test('both browser encodes preserve order and cues while dropping all saved measurements', async () => {
    const a = movie('master'), low = movie('low'), high = movie('high');
    const track = (file, cue, targetKbps) => ({cue, targetKbps, codec: 'avc1.640028', width: 640,
        height: 480, frames: 12, copiedAudio: file === high, bytes: file.size,
        report: {pairs: []}, graph: 'private', measurement: {},
        sha256: 'private', elapsedMs: 100});
    const card = {...cardFor(), run: {format: 'groovy-webcodecs/1', version: '1.2.3', active: 1,
        sourceBytes: a.size, sourceSHA256: 'private', tracks: [track(low, '1.5', 1000), track(high, '3.25', 2000)]}};
    const media = {a, b: high, other: low, quality1: new Blob(['private'])};
    packTapeSet(card, media, [item(a, 1), item(low, 2, 1), item(high, 3, 1)]);
    const recipe = await exportRecipe(card, media);
    assert.doesNotMatch(JSON.stringify(recipe.run), /report|graph|measurement|sha256|elapsedMs/i);
    const resolved = await resolveRecipe(ssl(recipe), [low, high, a]);
    assert(validBrowserPair(resolved.card));
    assert.equal(resolved.card.run.active, 1);
    assert.deepEqual(resolved.card.run.tracks.map(t => [t.cue, t.bytes, t.report]),
        [['1.5', low.size, null], ['3.25', high.size, null]]);
    assert.deepEqual(resolved.card.run.tracks.map(t => t.copiedAudio), [false, true]);
    const legacy = ssl(recipe);
    delete legacy.run.tracks[0].copiedAudio;
    assert.equal((await resolveRecipe(legacy, [low, high, a])).card.run.tracks[0].copiedAudio, undefined);
    const invalid = ssl(recipe);
    invalid.run.tracks[1].copiedAudio = 'true';
    await assert.rejects(resolveRecipe(invalid, [low, high, a]), /track settings/);
    assert.equal(resolved.media.b, high);
    assert.equal(resolved.media.other, low);
    const scored = ssl(recipe);
    scored.run.tracks[1].measurement = {vmaf: 99};
    await assert.rejects(resolveRecipe(scored, [low, high, a]), /track settings/);
    await assert.rejects(resolveRecipe(recipe, [a, high, new File([low], 'low.mp4')]), /slot other/);
});

test('fail closed on unselected, changed, invalid or unsupported inputs', async () => {
    const a = movie('a'), b = movie('b'), media = {a, b, other: null}, card = cardFor();
    packTapeSet(card, media, [item(a, 1), item(b, 2, 1)]);
    const recipe = await exportRecipe(card, media);
    await assert.rejects(resolveRecipe(recipe, [movie('x', a.name), b]), /slot a/);
    await assert.rejects(resolveRecipe(recipe, [a, movie('x', b.name)]), /slot b/);
    await assert.rejects(resolveRecipe(recipe, [a, movie('bb', b.name)]), /slot b/);
    await assert.rejects(resolveRecipe(recipe, [a, b.name]), /local File/);
    await assert.rejects(resolveRecipe(recipe, [a, Object.create(File.prototype)]), /local File/);
    await assert.rejects(resolveRecipe(recipe, [a, new Blob(['b'])]), /local File/);
    for (const [change, error] of [
        [r => { r.format = 'unsupported'; }, /format/],
        [r => { r.url = 'https://invalid.example'; }, /manifest/],
        [r => { r.vmaf = 99; }, /manifest/],
        [r => { r.files[0].sha256 = 'wrong'; }, /fingerprint/],
        [r => { r.slots.v0 = 9; }, /slots/],
        [r => { r.members[1].parent = 2; }, /parent/],
        [r => { r.members[1].key = 'quality'; }, /member or file slot/],
        [r => { r.members[1].captions = []; }, /member or file slot/],
        [r => { r.members[0].camera = true; }, /member or file slot/],
        [r => { r.a = 'Infinity'; }, /A start/],
        [r => { r.span = '0'; }, /analysis length/],
        [r => { r.delivery = {version: 1, preset: 0, values: {captions: 'text'}}; }, /delivery settings/]
    ]) {
        const damaged = ssl(recipe);
        change(damaged);
        await assert.rejects(resolveRecipe(damaged, [a, b]), error);
    }
    await assert.rejects(exportRecipe({...card, originalFiles: false}, media), /local original/);
    await assert.rejects(exportRecipe({...cardFor(), decks: 'b'}, {b: new File([], 'empty.mp4')}), /1 byte/);
    const solo = await resolveRecipe(await exportRecipe({...cardFor('b'), span: ''}, {a: null, b}), [b]);
    assert.equal(solo.card.decks, 'b');
    assert.equal(solo.card.span, '');
});

// Generated PAT/PMT packets, sufficient for checking the restore receipt.
function psi(pid, table, service, body, version = 0) {
    const section = Buffer.from([table, 0xb0, 9 + body.length, service >> 8, service, 0xc1 | version << 1, 0, 0, ...body]);
    let crc = -1;
    for (const byte of section) {
        crc ^= byte << 24;
        for (let bit = 0; bit < 8; ++bit) crc = (crc << 1) ^ (crc < 0 ? 0x04c11db7 : 0);
    }
    const packet = Buffer.alloc(188, 255);
    packet.set([0x47, 0x40 | (pid >> 8), pid, 0x10 | version, 0]);
    packet.set(section, 5);
    packet.writeUInt32BE(crc >>> 0, 5 + section.length);
    return packet;
}
test('local TS receipts are rebuilt using the mux and played selection', async () => {
    const pmt = psi(4096, 2, 101, [0xe1, 0, 0xf0, 0, 0x1b, 0xe1, 0, 0xf0, 0]);
    const second = psi(4097, 2, 202, [0xe2, 0, 0xf0, 0, 0x24, 0xe2, 0, 0xf0, 0]);
    const a = new File([psi(0, 0, 1, [0, 101, 0xf0, 0]), pmt], 'played.ts');
    const original = new File([psi(0, 0, 1, [0, 101, 0xf0, 0, 0, 202, 0xf0, 1]), pmt, second], 'source.ts');
    const selection = {file: original, program: 101, pid: 256};
    const saved = await saveProgram({file: original, video: a, selection, options: [selection]}, a);
    const card = {...cardFor('a'), transport: {a: saved}, packets: {a: {graph: 'private'}}};
    const media = {a};
    packTapeSet(card, media, [{...item(original, 1), program: 101, pid: 256},
        {...item(original, 2), program: 202, pid: 512}]);
    const recipe = await exportRecipe(card, media);
    assert.deepEqual(recipe.transport, {a: {program: 101, pid: 256, source: 'v0'}});
    assert.doesNotMatch(JSON.stringify(recipe), /sourceHash|playedHash|packets|graph|source.ts/);
    const selected = [rename(original, 'mux.ts'), rename(a, 'view.ts')];
    const restored = await resolveRecipe(ssl(recipe), selected);
    assert.deepEqual(restored.card.transport.a, saved);
    assert(await verifyPrograms(restored.card, restored.media, createPacketMeter));
    const changed = ssl(recipe);
    Object.assign(changed.transport.a, {program: 202, pid: 512});
    await assert.rejects(resolveRecipe(changed, selected), /played TS/);
    await assert.rejects(resolveRecipe(recipe, [selected[1]]), /slot v0/);
    await assert.rejects(exportRecipe({...card, videoOnlyDecks: 'a'}, media), /original TS/);
    const direct = await saveProgram({file: a, video: a, selection: {...selection, file: a}, options: [selection]}, a);
    const solo = await resolveRecipe(await exportRecipe({...cardFor('a'), transport: {a: direct}}, {a}), [a]);
    assert(await verifyPrograms(solo.card, solo.media, createPacketMeter));
});

test('separate listening and encoder PIDs are verified against the original TS map', async () => {
    const video = [0xe1, 0, 0xf0, 0, 2, 0xe1, 0, 0xf0, 0];
    const audio = [4, 0xe1, 1, 0xf0, 0, 15, 0xe1, 2, 0xf0, 0];
    const pat = psi(0, 0, 1, [0, 101, 0xf0, 0, 0, 202, 0xf0, 1]);
    const pmt = psi(4096, 2, 101, [...video, ...audio]);
    const other = psi(4097, 2, 202, [0xe2, 0, 0xf0, 0, 2, 0xe2, 0, 0xf0, 0, 15, 0xe2, 1, 0xf0, 0]);
    const a = new File([psi(0, 0, 1, [0, 101, 0xf0, 0]), psi(4096, 2, 101, video)], 'played.ts');
    const picks = {listenPid: 257, encoderAudioPid: 258};
    async function tape(source, choices = picks) {
        const selection = {file: source, program: 101, pid: 256};
        const saved = await saveProgram({file: source, video: a, selection, options: [selection], ...choices}, a);
        const card = {...cardFor('a'), transport: {a: saved}};
        const media = {a};
        packTapeSet(card, media, [{...item(source, 1), program: 101, pid: 256}]);
        return {card, media};
    }
    const source = new File([pat, pmt, other], 'source.ts');
    const {card, media} = await tape(source);
    const recipe = await exportRecipe(card, media);
    assert.deepEqual(recipe.transport.a, {program: 101, pid: 256, source: 'v0', ...picks});
    assert.deepEqual((await resolveRecipe(recipe, [a, source])).card.transport, card.transport);
    for (const key of Object.keys(picks)) {
        const partial = ssl(recipe);
        delete partial.transport.a[key];
        const {card: restored} = await resolveRecipe(partial, [source, a]);
        const expected = {...card.transport.a};
        delete expected[key];
        assert.deepEqual(restored.transport.a, expected);
    }
    for (const change of [{listenPid: 513}, {encoderAudioPid: 257}, {encoderAudioPid: '258'}, {listenPid: 256}]) {
        const wrong = ssl(recipe);
        Object.assign(wrong.transport.a, change);
        await assert.rejects(resolveRecipe(wrong, [source, a]), /audio PID/);
    }
    const stale = new File([pat, psi(4096, 2, 101, [...video, ...audio.slice(0, 5)]), other,
        psi(4096, 2, 101, [...video, ...audio], 1)], 'stale.ts');
    const previous = await tape(stale, {});
    const staleRecipe = await exportRecipe(previous.card, previous.media);
    Object.assign(staleRecipe.transport.a, picks);
    await assert.rejects(resolveRecipe(staleRecipe, [stale, a]), /audio PID/);
    const ambiguous = new File([pat, pmt, other,
        psi(4096, 2, 101, [...video, ...audio, ...audio.slice(5)], 1)], 'duplicate.ts');
    const duplicate = await tape(ambiguous);
    await assert.rejects(exportRecipe(duplicate.card, duplicate.media), /audio PID/);
});
