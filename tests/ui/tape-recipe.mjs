// SPDX-License-Identifier: LGPL-2.1-or-later
import assert from 'node:assert/strict';
import {execFileSync} from 'node:child_process';
import {createHash} from 'node:crypto';
import {mkdir, open, readFile, writeFile} from 'node:fs/promises';
import {join} from 'node:path';
import {test} from 'node:test';
import {exportRecipe, resolveRecipe} from '../../lab/videobench/tape-recipe.js';
import {originalProgramSource, packTapeSet, unpackTapeSet, saveProgram, verifyPrograms} from '../../lab/videobench/result-store.js';
import {validBrowserPair} from '../../lab/videobench/experiment.js';
import {packetFinding, setPacketPictureContext} from '../../lab/videobench/packet-finding.js';
import {transportClock} from '../../lab/videobench/transport.js';
import {createPacketMeter, selectTransportVideo, verifiedImportedAVCMap} from '../../lab/videobench/transport-picture.js';

const movie = (bytes, name = 'private.mp4') => new File([bytes], name, {type: 'video/mp4'});
const ssl = value => JSON.parse(JSON.stringify(value));
const cardFor = (decks = 'ab') => ({originalFiles: true, decks, a: '.125', b: '3.25', span: '9.5'});
const rename = (file, name) => new File([file], name, {type: file.type});
const item = (file, id, parent = null) => ({file, id, parent, role: parent === null ? 'source' : 'encode'});

// TAPE_RECIPE_FIXTURES="$(mktemp -d)" node --test tests/ui/tape-recipe.mjs
const fixtureDir = process.env.TAPE_RECIPE_FIXTURES;
test('generate portable picker fixtures for browser and native integration', {skip: !fixtureDir}, async () => {
    const changedDir = join(fixtureDir, 'changed');
    await mkdir(changedDir);
    const files = [];
    for (const [side, source] of [['a', 'testsrc2'], ['b', 'smptebars']]) {
        const name = side + '.mp4';
        const path = join(fixtureDir, name);
        execFileSync('ffmpeg', ['-nostdin', '-v', 'error', '-n', '-f', 'lavfi', '-i',
            `${source}=size=160x96:rate=24`, '-t', '2', '-an', '-c:v', 'libx264', '-threads', '1',
            '-profile:v', 'baseline', '-pix_fmt', 'yuv420p', '-movflags', '+faststart', path]);
        files.push(await readFile(path));
    }
    // A top-level free box keeps both B files playable after changing one byte.
    const bBytes = Buffer.concat([files[1], Buffer.from([0, 0, 0, 9, 0x66, 0x72, 0x65, 0x65, 0])]);
    const changed = Buffer.from(bBytes);
    changed[changed.length - 1] = 1;
    await writeFile(join(fixtureDir, 'b.mp4'), bBytes);
    await writeFile(join(changedDir, 'b.mp4'), changed, {flag: 'wx'});

    const a = movie(files[0], 'a.mp4'), b = movie(bBytes, 'b.mp4');
    const media = {a, b}, card = {...cardFor(), a: '0.25', b: '0.5', span: '1.125'};
    packTapeSet(card, media, [item(a, 1), item(b, 2, 1)]);
    const manifest = await exportRecipe(card, media);
    const json = JSON.stringify(manifest, null, 2) + '\n';
    const pick = async (dir, name) => {
        const handle = await open(join(dir, name), 'r');
        try { return movie(await handle.readFile(), name); }
        finally { await handle.close(); }
    };
    const pickedB = await pick(fixtureDir, 'b.mp4');
    const pickedA = await pick(fixtureDir, 'a.mp4');
    const opened = await resolveRecipe(JSON.parse(json), [pickedB, pickedA]);
    assert.equal(opened.media.a, pickedA);
    assert.equal(opened.media.b, pickedB);
    assert.deepEqual(await exportRecipe(opened.card, opened.media), manifest);
    const changedB = await pick(changedDir, 'b.mp4');
    await assert.rejects(resolveRecipe(JSON.parse(json), [changedB, pickedA]), /tape slot b\./);

    const correctedMedia = {a: pickedA, b: changedB};
    const correctedCard = {...cardFor(), a: card.a, b: '0.625', span: card.span};
    packTapeSet(correctedCard, correctedMedia, [item(pickedA, 1), item(changedB, 2, 1)]);
    const correctedRecipe = ssl(await exportRecipe(correctedCard, correctedMedia));
    await assert.rejects(resolveRecipe(correctedRecipe, [pickedB, pickedA]), /tape slot b\./);
    const corrected = await resolveRecipe(correctedRecipe, [changedB, pickedA]);
    assert.equal(corrected.media.b, changedB);
    assert.equal(corrected.card.b, '0.625');
    assert.deepEqual(unpackTapeSet(corrected.card, corrected.media),
        [item(pickedA, 1), item(changedB, 2, 1)]);
    assert.deepEqual(await exportRecipe(corrected.card, corrected.media), correctedRecipe);

    await writeFile(join(fixtureDir, 'recipe.json'), json, {flag: 'wx'});
});

test('local pair, picker take ancestry, framing and delivery track indices', async () => {
    const a = movie('a', 'generated-original.mp4'), b = movie('b'), old = movie('other');
    Object.defineProperty(a, 'webkitRelativePath', {value: 'generated-folder/generated-original.mp4'});
    const media = {a, b, quality: new Blob(['secret'])};
    const values = {codec: 'h264', container: 'mp4', pixel: 'yuv420p', size: '1280x720',
        fps: 'source', scan: 'progressive', profile: 'auto', mode: 'vbr', bitrate: '8000',
        audio: 'aac', audioRate: '192', audioHz: '48000', channels: '2', videoIndex: '1', audioIndex: '2',
        gop: '60', bframes: '0', speed: 'medium', tune: 'none', refs: '0', lookahead: '0',
        sceneThreshold: '0', maxrate: '0', bufsize: '0', scaler: 'lanczos', range: 'source',
        color: 'source', cropLeft: '24', cropRight: '0', cropTop: '0', cropBottom: '0',
        trimStart: '0', trimLength: '0'};
    const card = {...cardFor(), title: 'secret', localDirectory: '/generated-directory',
        localNotes: ['generated-note'], report: {pairs: [[11, 22]]},
        vmaf: {mean: 99}, selection: {quality: 'secret'}, url: 'https://invalid.example/private', poster: new ArrayBuffer(1),
        delivery: {version: 1, preset: 0, values: {...values, captions: 'text', path: '/private/path'}}};
    packTapeSet(card, media, [{...item(a, 8), camera: true}, item(old, 19, 8), item(b, 24, 19)]);
    const recipe = await exportRecipe(card, media);
    const json = JSON.stringify(recipe);
    assert.doesNotMatch(json, /private|secret|poster|pairs|report|vmaf|quality|captions|path|camera/);
    assert.doesNotMatch(json, /generated-folder|generated-original|generated-directory|generated-note|localDirectory|localNotes/);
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

test('duplicate originals retain separate slots and ancestry through reordered picks', async () => {
    const a = movie('0123', 'original.mp4'), duplicate = rename(a, a.name);
    const reordered = movie('0213', 'Reordered.mp4');
    const media = {a, b: a}, card = cardFor();
    packTapeSet(card, media, [item(a, 1), item(duplicate, 2), item(reordered, 3, 2)]);
    const recipe = ssl(await exportRecipe(card, media));
    assert.deepEqual(recipe.slots, {a: 0, b: 0, v0: 1, v1: 2});
    const fingerprint = bytes => ({bytes: bytes.length, sha256: createHash('sha256').update(bytes).digest('hex'), ts: false});
    assert.deepEqual(recipe.files, [fingerprint('0123'), fingerprint('0123'), fingerprint('0213')]);

    const first = rename(a, 'one.mp4'), second = rename(duplicate, 'two.mp4');
    const relinked = rename(reordered, 'renamed-version.mp4');
    const decoy = movie('0231', relinked.name);
    await assert.rejects(resolveRecipe(recipe, [relinked, first, first]), /slot v0/);
    await assert.rejects(resolveRecipe(recipe, [decoy, second, first]), /slot v1/);
    for (const picks of [[decoy, relinked, second, first], [first, relinked, second]]) {
        const {card: restored, media: files} = await resolveRecipe(recipe, picks);
        assert.equal(files.a, files.b);
        assert.notEqual(files.a, files.v0);
        assert.deepEqual(new Set([files.a, files.v0]), new Set([first, second]));
        assert.equal(files.v1, relinked);
        assert.deepEqual(unpackTapeSet(restored, files), [item(files.a, 1), item(files.v0, 2), item(relinked, 3, 2)]);
        assert.deepEqual(await exportRecipe(restored, files), recipe);
    }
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

test('same-name originals relink in reverse order and preserve the selected B take’s parent', async () => {
    const a = movie('AAAA', 'take.mp4'), b = movie('BBBB', 'take.mp4');
    const encode = movie('CCCC', 'take.mp4');
    const media = {a, b: encode}, card = cardFor();
    packTapeSet(card, media, [item(a, 1), item(b, 2), item(encode, 3, 2)]);
    const recipe = await exportRecipe(card, media);
    const hash = bytes => createHash('sha256').update(bytes).digest('hex');
    assert.equal(recipe.files[recipe.slots.a].sha256, hash('AAAA'));
    assert.equal(recipe.files[recipe.slots.v0].sha256, hash('BBBB'));
    assert.equal(recipe.files[recipe.slots.b].sha256, hash('CCCC'));
    const pickedA = rename(a, 'take.mp4'), pickedB = rename(b, 'take.mp4');
    const pickedEncode = rename(encode, 'take.mp4'), decoy = movie('DDDD', 'take.mp4');
    const restored = await resolveRecipe(ssl(recipe), [decoy, pickedEncode, pickedB, pickedA]);
    assert.equal(restored.media.a, pickedA);
    assert.equal(restored.media.b, pickedEncode);
    assert.equal(restored.media.v0, pickedB);
    assert.deepEqual(unpackTapeSet(restored.card, restored.media),
        [item(pickedA, 1), item(pickedB, 2), item(pickedEncode, 3, 2)]);
    await assert.rejects(resolveRecipe(ssl(recipe), [decoy, pickedEncode, pickedA]), /tape slot v0\./);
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

test('export refuses private fields attached to portable picture fit arrays', async () => {
    const media = {a: movie('generated A'), b: movie('generated B')};
    const pictureFit = {target: [1280, 720], kernel: 'lanczos',
        a: {range: 'full', crop: [24, 0, 0, 0]}, b: {range: 'auto', crop: [0, 0, 0, 0]}};
    const card = {...cardFor(), pictureFit};
    const clean = await exportRecipe(card, media);

    for (const [field, rows] of [
        ['localDirectory', fit => fit.target],
        ['path', fit => fit.a.crop],
        ['toJSON', fit => fit.b.crop]
    ]) {
        const fit = structuredClone(pictureFit);
        rows(fit)[field] = '/generated/private';
        await assert.rejects(exportRecipe({...card, pictureFit: fit}, media), /Invalid picture fit settings/);
        await assert.rejects(resolveRecipe({...clean, pictureFit: fit}, [media.a, media.b]), /Invalid picture fit settings/);
    }
    assert.deepEqual(await exportRecipe(card, media), clean);
});

test('portable relinking leaves the previous score and its historical note on the local card', async () => {
    const a = movie('generated reference'), b = movie('generated comparison');
    const history = {vmaf: {mean: 87.25}, localNotes: ['VMAF · 87.25 · previous comparison']};
    const card = {...cardFor(), ...structuredClone(history)};
    const recipe = ssl(await exportRecipe(card, {a, b}));
    assert.deepEqual(recipe, await exportRecipe(cardFor(), {a, b}));

    const linked = await resolveRecipe(recipe, [b, a]);
    assert.equal(linked.media.b, b);
    for (const field of Object.keys(history)) {
        assert.equal(Object.hasOwn(linked.card, field), false);
        assert.deepEqual(card[field], history[field]);
        await assert.rejects(resolveRecipe({...recipe, [field]: history[field]}, [a, b]), /Invalid tape recipe manifest/);
    }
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

test('opening a prior B1 recipe carries forward a deliberate B2 choice', async () => {
    const a = movie('generated master'), b1 = movie('generated B1'), b2 = movie('generated B2');
    const media = {a, b: b1, other: b2};
    const card = {...cardFor(), b: '0.25', run: {
        format: 'groovy-webcodecs/1', version: '1.2.3', active: 0, sourceBytes: a.size,
        tracks: [[b1, '0.25', 1000], [b2, '0.5', 2000]].map(([file, cue, targetKbps]) =>
            ({cue, targetKbps, codec: 'avc1.640028', width: 640, height: 480, frames: 12, bytes: file.size}))
    }};
    packTapeSet(card, media, [item(a, 1), item(b1, 2, 1), item(b2, 3, 2)]);
    const recipe = ssl(await exportRecipe(card, media));
    const picked = [rename(b2, 'second.mp4'), rename(a, 'master.mp4'), rename(b1, 'first.mp4')];
    const linked = await resolveRecipe(recipe, picked, {preferredB: b2});
    assert.equal(linked.media.a, picked[1]);
    assert.equal(linked.media.b, picked[0]);
    assert.equal(linked.media.other, picked[2]);
    assert.equal(linked.card.run.active, 1);
    assert.deepEqual([linked.card.a, linked.card.b, linked.card.span], ['0.125', '0.5', '9.5']);
    assert.deepEqual(linked.card.run.tracks.map(track => track.targetKbps), [1000, 2000]);
    assert.deepEqual(unpackTapeSet(linked.card, linked.media), [item(picked[1], 1), item(picked[2], 2, 1), item(picked[0], 3, 2)]);
    const reopened = await resolveRecipe(await exportRecipe(linked.card, linked.media), picked);
    assert.deepEqual(reopened, linked);
    const unrelated = movie('generated XX');
    assert.equal(unrelated.size, b2.size);
    for (const preferredB of [undefined, unrelated]) {
        const saved = await resolveRecipe(recipe, picked, {preferredB});
        assert.equal(saved.media.b, picked[2]);
        assert.equal(saved.card.run.active, 0);
        assert.equal(saved.card.b, '0.25');
    }
    await assert.rejects(resolveRecipe(recipe, picked.slice(1), {preferredB: b2}), /slot other/);

    // Both encodes match before the resolver discovers the missing A reference.
    const beforeRecipe = ssl(recipe);
    const withoutReference = [picked[0], picked[2]];
    await assert.rejects(
        resolveRecipe(recipe, withoutReference, {preferredB: b2}),
        /Missing or mismatched selected file for tape slot a\./
    );
    assert.deepEqual(recipe, beforeRecipe);
    assert.deepEqual(withoutReference, [picked[0], picked[2]]);
    assert.deepEqual(linked, reopened);
    assert.deepEqual(await resolveRecipe(recipe, picked, {preferredB: b2}), reopened);

    const ambiguous = ssl(recipe);
    ambiguous.files[ambiguous.slots.other] = {...ambiguous.files[ambiguous.slots.b]};
    const duplicate = rename(b1, 'duplicate.mp4');
    const saved = await resolveRecipe(ambiguous, [picked[1], picked[2], duplicate], {preferredB: duplicate});
    assert.equal(saved.card.run.active, 0);

    const fitted = {...recipe, pictureFit: {target: [1280, 720], kernel: 'lanczos',
        a: {range: 'full', crop: [24, 0, 0, 0]}, b: {range: 'limited', crop: [16, 0, 0, 0]}}};
    const switched = await resolveRecipe(fitted, picked, {preferredB: b2});
    assert.deepEqual(switched.card.pictureFit, {...fitted.pictureFit, b: {range: 'auto', crop: [0, 0, 0, 0]}});
});

test('interrupted relink keeps the current Tape Set selected and can be retried', async t => {
    const oldA = movie('generated current A'), oldB = movie('generated current B');
    const current = {card: cardFor(), media: {a: oldA, b: oldB}};
    packTapeSet(current.card, current.media, [item(oldA, 1), item(oldB, 2, 1)]);
    const savedCurrent = await exportRecipe(current.card, current.media);

    const a = movie('generated replacement A'), b = movie('generated replacement B');
    const card = {...cardFor(), b: '4.25'}, media = {a, b};
    packTapeSet(card, media, [item(a, 3), item(b, 4, 3)]);
    const recipe = await exportRecipe(card, media);
    const picks = [rename(b, 'new-b.mp4'), rename(a, 'new-a.mp4')];

    let selected = current;
    const relink = async signal => { selected = await resolveRecipe(ssl(recipe), picks, {signal}); };
    const attempt = new AbortController();
    const pending = relink(attempt.signal);
    attempt.abort();
    await assert.rejects(pending, {name: 'AbortError'});
    assert.equal(selected, current);
    assert.equal(selected.media.b, oldB);
    assert.deepEqual(await exportRecipe(selected.card, selected.media), savedCurrent);

    await relink(new AbortController().signal);
    assert.equal(selected.media.a, picks[1]);
    assert.equal(selected.media.b, picks[0]);
    assert.equal(selected.card.b, '4.25');
    assert.deepEqual(await exportRecipe(selected.card, selected.media), recipe);

    const digest = crypto.subtle.digest.bind(crypto.subtle);
    const started = Promise.withResolvers();
    const release = Promise.withResolvers();
    t.mock.method(crypto.subtle, 'digest', async (...args) => {
        started.resolve();
        await release.promise;
        return digest(...args);
    }, {times: 1});

    const staleAttempt = new AbortController();
    const stale = relink(staleAttempt.signal);
    try {
        await Promise.race([started.promise, stale]);
        selected = await resolveRecipe(ssl(savedCurrent), [oldB, oldA]);
        staleAttempt.abort();
    } finally {
        release.resolve();
    }
    await assert.rejects(stale, {name: 'AbortError'});
    assert.equal(selected.media.b, oldB);
    assert.deepEqual(await exportRecipe(selected.card, selected.media), savedCurrent);
});

test('a freshly saved recipe describes the current pair after replacing B and editing the range', async () => {
    const a = movie('generated A', 'master.mp4');
    const oldB = movie('generated B1', 'take.mp4');
    const newB = movie('generated B2', oldB.name);
    const saved = ssl(await exportRecipe(cardFor(), {a, b: oldB}));
    const current = {...cardFor(), a: '0.5', b: '1.25', span: '2.75'};
    const fresh = ssl(await exportRecipe(current, {a, b: newB}));

    const pickedA = rename(a, 'relinked-master.mp4');
    const pickedB = rename(newB, 'relinked-take.mp4');
    const reopened = await resolveRecipe(fresh, [oldB, pickedB, pickedA]);
    assert.deepEqual(reopened.media, {a: pickedA, b: pickedB});
    assert.deepEqual([reopened.card.a, reopened.card.b, reopened.card.span], ['0.5', '1.25', '2.75']);
    await assert.rejects(resolveRecipe(fresh, [oldB, pickedA]), /slot b\./);

    const previous = await resolveRecipe(saved, [pickedB, pickedA, oldB]);
    assert.equal(previous.media.b, oldB);
    assert.deepEqual([previous.card.a, previous.card.b, previous.card.span], ['0.125', '3.25', '9.5']);
});

test('the current-pair recipe needs only A and the chosen third B original', async () => {
    const a = movie('generated A', 'master.mp4');
    const first = movie('generated B1', 'take.mp4');
    const second = movie('generated B2', 'take.mp4');
    const third = movie('generated B3', 'take.mp4');
    const variants = [{file: first}, {file: second}, {file: null}, {file: third}];
    // Save recipe reads the current decks, independent of the variant list.
    const media = {a, b: variants[3].file};
    const recipe = ssl(await exportRecipe(cardFor(), media));
    assert.deepEqual(recipe.slots, {a: 0, b: 1});
    assert.equal(recipe.files.length, 2);
    assert.equal(recipe.files[recipe.slots.b].sha256, createHash('sha256').update('generated B3').digest('hex'));

    const pickedA = rename(a, 'a.mp4'), pickedB = rename(third, 'b.mp4');
    const reopened = await resolveRecipe(recipe, [pickedB, pickedA]);
    assert.equal(reopened.media.a, pickedA);
    assert.equal(reopened.media.b, pickedB);
    assert.deepEqual([reopened.card.a, reopened.card.b, reopened.card.span], ['0.125', '3.25', '9.5']);
    assert.deepEqual(await exportRecipe(reopened.card, reopened.media), recipe);
    await assert.rejects(resolveRecipe(recipe, [pickedB]), /tape slot a\./);
    await assert.rejects(resolveRecipe(recipe, [first, pickedA, second]), /tape slot b\./);
});

test('portable comparisons restore the selected B, deck cues and range after reordered relinking', async () => {
    const a = movie('generated A'), selected = movie('generated earlier B'), other = movie('generated later B');
    const card = {...cardFor(), a: '0.125', b: '0.375', span: '1.5', run: {
        format: 'groovy-webcodecs/1', version: '1.2.3', active: 0, sourceBytes: a.size,
        tracks: [[selected, '0.375', 1000], [other, '0.625', 2000]].map(([file, cue, targetKbps]) =>
            ({cue, targetKbps, codec: 'avc1.640028', width: 640, height: 480, frames: 12, bytes: file.size}))
    }};
    const media = {a, b: selected, other};
    packTapeSet(card, media, [item(a, 1), item(selected, 2, 1), item(other, 3, 1)]);
    const exported = await exportRecipe(card, media);
    const recipe = ssl(exported);
    // A producer can write the same decimal seconds with different precision.
    recipe.a = '.125';
    recipe.b = '.375';
    recipe.span = '1.500';
    recipe.run.tracks[0].cue = '.375';
    recipe.run.tracks[1].cue = '0.6250';
    const files = [rename(other, 'later.mp4'), rename(a, 'a.mp4'), rename(selected, 'earlier.mp4')];
    const restored = await resolveRecipe(recipe, files);
    assert.equal(restored.media.b, files[2]);
    assert.equal(restored.card.run.active, 0);
    assert.deepEqual([restored.card.a, restored.card.b, restored.card.span], ['0.125', '0.375', '1.5']);
    assert.deepEqual(restored.card.run.tracks.map(track => track.cue), ['0.375', '0.625']);
    assert.deepEqual(unpackTapeSet(restored.card, restored.media), [item(files[1], 1), item(files[2], 2, 1), item(files[0], 3, 1)]);
    assert.deepEqual(await exportRecipe(restored.card, restored.media), exported);
    recipe.run.tracks[0].cue = '.376';
    await assert.rejects(resolveRecipe(recipe, files), /settings or cues/);
    recipe.run.tracks[0].cue = '';
    await assert.rejects(resolveRecipe(recipe, files), /track settings/);
});

test('fractional-rate Tape Sets retain exact analysis ends and source order after relinking', async () => {
    const a = movie('generated fractional-rate A'), b = movie('generated fractional-rate B');
    const source = movie('generated source for B');
    const pickedA = rename(a, 'relinked-a.mp4'), pickedB = rename(b, 'relinked-b.mp4');
    const pickedSource = rename(source, 'relinked-source.mp4');
    for (const [numerator, endsMs] of [
        [24000, [9016258, 9016383]],
        [30000, [7213005, 7213105]],
        [60000, [3606503, 3606553]]
    ]) {
        const rate = numerator / 1001;
        const frames = [216001, 216004, 173]; // A start, B start, analysis length.
        // Match the client's saved cue precision at these frame positions.
        const offsets = frames.map(frame => (frame / rate).toFixed(3));
        const media = {a, b};
        const card = {...cardFor(), a: offsets[0], b: offsets[1], span: offsets[2]};
        // Saved order differs from deck slots, numeric IDs and picker order.
        packTapeSet(card, media, [item(source, 19), item(b, 4, 19), item(a, 8)]);
        const original = await exportRecipe(card, media);
        let recipe = original;
        for (let pass = 0; pass < 3; pass++) {
            const linked = await resolveRecipe(ssl(recipe), [pickedB, pickedA, pickedSource]);
            const {a: startA, b: startB, span} = linked.card;
            assert.deepEqual([startA, startB, span], offsets);
            const ms = value => Math.round(Number(value) * 1000);
            assert.deepEqual([startA, startB].map(start => ms(start) + ms(span)), endsMs);
            assert.deepEqual([startA, startB].map(start => Math.round((Number(start) + Number(span)) * rate)),
                [frames[0] + frames[2], frames[1] + frames[2]]);
            assert.deepEqual(unpackTapeSet(linked.card, linked.media),
                [item(pickedSource, 19), item(pickedB, 4, 19), item(pickedA, 8)]);
            recipe = await exportRecipe(linked.card, linked.media);
            assert.deepEqual(recipe, original);
        }
    }
});

test('unsafe path references are rejected before any recordings are needed', async () => {
    const a = movie('generated A'), b = movie('generated B'), media = {a, b}, card = cardFor();
    packTapeSet(card, media, [item(a, 1), item(b, 2, 1)]);
    const recipe = await exportRecipe(card, media);
    for (const path of ['../take.mp4', '/generated/take.mp4', 'C:\\generated\\take.mp4', 'file:///generated/take.mp4']) {
        const slots = {...recipe.slots, [path]: recipe.slots.b};
        await assert.rejects(resolveRecipe(ssl({...recipe, slots}), []), /manifest/);

        const member = ssl(recipe);
        member.members[1].key = path;
        await assert.rejects(resolveRecipe(member, []), /member or file slot/);

        const transport = {a: {program: 101, pid: 256, source: path}};
        await assert.rejects(resolveRecipe(ssl({...recipe, transport}), []), /source slot/);

        const fingerprint = ssl(recipe);
        fingerprint.files[0].path = path;
        await assert.rejects(resolveRecipe(fingerprint, []), /file fingerprint/);
    }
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
async function program202Tape() {
    const video = Buffer.alloc(188, 255);
    video.set([0x47, 0x42, 0, 0x30, 7, 0x50, 0, 0, 0, 0, 0x7e, 0,
        0, 0, 1, 0xe0, 0, 0, 0x80, 0, 0, 0, 0, 1, 0xb3], 0);
    const mux = new File([psi(0, 0, 1, [0, 101, 0xf0, 0, 0, 202, 0xf0, 1]),
        psi(4096, 2, 101, [0xe1, 0, 0xf0, 0, 2, 0xe1, 0, 0xf0, 0]),
        psi(4097, 2, 202, [0xe2, 0, 0xf0, 0, 2, 0xe2, 0, 0xf0, 0]), video], 'import.ts');
    const preview = await selectTransportVideo(mux, 202, 512);
    const a = movie('generated A');
    const selection = {file: mux, program: 202, pid: 512};
    const receipt = await saveProgram({file: mux, video: preview, selection, options: [selection]}, preview);
    const saved = {...cardFor(), transport: {b: receipt}};
    const media = {a, b: preview};
    packTapeSet(saved, media, [{...item(mux, 1), program: 202, pid: 512}]);
    return {video, mux, preview, a, receipt, saved, media};
}

test('relink keeps separate original and prepared fingerprints for program 202', async () => {
    const {video, mux, preview, a, receipt, saved, media} = await program202Tape();
    const recipe = ssl(await exportRecipe(saved, media));
    const pickedMux = rename(mux, 'renamed-original.ts');
    const pickedPreview = rename(preview, 'renamed-preview.ts');
    const linked = await resolveRecipe(recipe, [pickedPreview, pickedMux, a]);
    const [member] = unpackTapeSet(linked.card, linked.media);
    assert.equal(member.file, pickedMux);
    assert.equal(linked.media.b, pickedPreview);
    assert.deepEqual(linked.card.transport.b, receipt);
    assert.deepEqual(await exportRecipe(linked.card, linked.media), recipe);

    const sourceIndex = recipe.slots[recipe.transport.b.source];
    const playedIndex = recipe.slots.b;
    assert.notEqual(sourceIndex, playedIndex);
    const duplicate = ssl(recipe);
    duplicate.files[playedIndex] = duplicate.files[sourceIndex];
    await assert.rejects(resolveRecipe(duplicate, []), /distinct fingerprints/);
    for (const [index, error] of [[sourceIndex, /Invalid tape member program or video PID/], [playedIndex, /matching TS file/]]) {
        const wrongType = ssl(recipe);
        wrongType.files[index].ts = false;
        await assert.rejects(resolveRecipe(wrongType, []), error);
    }

    const changed = new Uint8Array(await mux.arrayBuffer());
    changed[changed.length - 1] ^= 1;
    await assert.rejects(resolveRecipe(recipe, [a, preview, new File([changed], mux.name)]), /slot v0\./);

    // The picture packet and video PID are identical. Only the service differs.
    const otherService = new File([psi(0, 0, 1, [0, 101, 0xf0, 1]),
        psi(4097, 2, 101, [0xe2, 0, 0xf0, 0, 2, 0xe2, 0, 0xf0, 0]), video], preview.name);
    assert.equal(otherService.size, preview.size);
    assert.deepEqual(await otherService.slice(376).arrayBuffer(), await preview.slice(376).arrayBuffer());
    await assert.rejects(resolveRecipe(recipe, [a, mux, otherService]), /slot b\./);
    const wrongProgram = ssl(recipe);
    wrongProgram.files[playedIndex].sha256 = createHash('sha256')
        .update(Buffer.from(await otherService.arrayBuffer())).digest('hex');
    await assert.rejects(resolveRecipe(wrongProgram, [a, mux, otherService]), /exactly the saved program and video PID/);
});

test('saved recipe downloads require the original program 202 multiplex and derive its B preview', async () => {
    const {mux, preview, a, receipt, saved, media} = await program202Tape();
    const recipe = await exportRecipe(saved, media);
    const digest = bytes => createHash('sha256').update(bytes).digest();
    const fingerprints = await Promise.all([mux, preview].map(async file => digest(Buffer.from(await file.arrayBuffer()))));
    const [source, played] = [recipe.transport.b.source, 'b'].map(slot => recipe.files[recipe.slots[slot]]);
    assert.deepEqual([source.bytes, played.bytes], [752, 564]);
    assert.deepEqual([source.sha256, played.sha256], fingerprints.map(hash => hash.toString('hex')));
    assert.notEqual(source.sha256, played.sha256);
    assert.deepEqual([receipt.kind, receipt.sourceBytes, receipt.playedBytes], ['selected-video', 752, 564]);
    assert.deepEqual([receipt.sourceHash, receipt.playedHash],
        fingerprints.map(hash => digest(Buffer.concat([Buffer.alloc(32), hash])).toString('hex')));

    // Reopen an earlier recipe with separate selected-video and original slots, with just the two originals.
    const local = await resolveRecipe(ssl(recipe), [mux, a]);
    assert.deepEqual(await local.media.b.arrayBuffer(), await preview.arrayBuffer());
    assert.deepEqual(local.card.transport.b, receipt);
    const wrongView = ssl(recipe);
    wrongView.files[recipe.slots.b].sha256 = '0'.repeat(64);
    await assert.rejects(resolveRecipe(wrongView, [mux, a]), /slot b\./);
    await assert.rejects(resolveRecipe(ssl(recipe), [preview, a]), /slot v0\./);
    const options = {originalTransport: true};
    const originalRecipe = ssl(await exportRecipe(saved, media, options));
    assert.deepEqual(originalRecipe.files, [recipe.files[recipe.slots.a], source]);
    assert.equal(originalRecipe.slots[originalRecipe.transport.b.source], originalRecipe.slots.b);
    assert.equal(media.b, preview);
    assert.equal(unpackTapeSet(saved, media)[0].file, mux);
    await assert.rejects(resolveRecipe(originalRecipe, [a, preview]), /slot b\./);
    const changed = new Uint8Array(await mux.arrayBuffer());
    changed[changed.length - 1] ^= 1;
    const alteredMux = new File([changed], mux.name);
    await assert.rejects(resolveRecipe(originalRecipe, [a, alteredMux]), /slot b\./);
    await assert.rejects(exportRecipe(saved, {...media, v0: alteredMux}, options), /missing or changed/);
    const previewBytes = new Uint8Array(await preview.arrayBuffer());
    previewBytes[previewBytes.length - 1] ^= 1;
    const alteredPreview = new File([previewBytes], preview.name);
    await assert.rejects(exportRecipe(saved, {...media, b: alteredPreview}, options), /missing or changed/);

    const directRecipe = {...originalRecipe, slots: {a: 0, b: 1}, transport: {b: {...recipe.transport.b, source: 'b'}}};
    delete directRecipe.members;
    const picked = rename(mux, 'moved.ts');
    for (const manifest of [originalRecipe, directRecipe]) {
        const relinked = await resolveRecipe(manifest, [picked, a]);
        assert.deepEqual(relinked.card.transport.b, receipt);
        assert.deepEqual([relinked.card.a, relinked.card.b, relinked.card.span], ['0.125', '3.25', '9.5']);
        assert.deepEqual(await relinked.media.b.arrayBuffer(), await preview.arrayBuffer());
        const [member] = unpackTapeSet(relinked.card, relinked.media);
        assert.equal(member.file, picked);
        assert.deepEqual([member.program, member.pid], [202, 512]);
        assert(await verifyPrograms(relinked.card, relinked.media, createPacketMeter));
        assert.deepEqual(await exportRecipe(relinked.card, relinked.media), recipe);
        assert.deepEqual(await exportRecipe(relinked.card, relinked.media, options), originalRecipe);
    }
});

test('local TS receipts are rebuilt using the mux and played selection', async () => {
    const pmt = psi(4096, 2, 101, [0xe1, 0, 0xf0, 0, 0x1b, 0xe1, 0, 0xf0, 0]);
    const second = psi(4097, 2, 202, [0xe2, 0, 0xf0, 0, 0x24, 0xe2, 0, 0xf0, 0]);
    const a = new File([psi(0, 0, 1, [0, 101, 0xf0, 0]), pmt], 'played.ts');
    const pat = psi(0, 0, 1, [0, 101, 0xf0, 0, 0, 202, 0xf0, 1]);
    const payload = Buffer.alloc(188, 0x55);
    payload.set([0x47, 0x02, 0x00, 0x10]); // Payload on the second program's video PID.
    const original = new File([pat, pmt, second, payload], 'source.ts');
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
    payload[payload.length - 1] ^= 1;
    const altered = new File([pat, pmt, second, payload], selected[0].name);
    assert.equal(altered.size, original.size);
    await assert.rejects(resolveRecipe(ssl(recipe), [altered, selected[1]]), /tape slot v0\./);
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

test('two B variants relink their own service and audio from one verified multiplex', async () => {
    const variants = [
        {program: 101, pid: 256, listenPid: 257, encoderAudioPid: 258},
        {program: 202, pid: 512, listenPid: 513, encoderAudioPid: 514}
    ];
    const stream = (type, pid) => [type, 0xe0 | (pid >> 8), pid & 255, 0xf0, 0];
    const packets = variants.flatMap(({program, pid, listenPid, encoderAudioPid}, index) => {
        const video = Buffer.alloc(188, 255);
        video.set([0x47, 0x40 | (pid >> 8), pid & 255, 0x30, 7, 0x50, 0, 0, 0, 0, 0x7e, 0,
            0, 0, 1, 0xe0, 0, 0, 0x80, 0, 0, 0, 0, 1, 0xb3]);
        return [psi(4096 + index, 2, program, [0xe0 | (pid >> 8), pid & 255, 0xf0, 0,
            ...stream(2, pid), ...stream(4, listenPid), ...stream(15, encoderAudioPid)]), video];
    });
    const mux = new File([psi(0, 0, 1, [0, 101, 0xf0, 0, 0, 202, 0xf0, 1]), ...packets], 'source.ts');
    const pickedMux = rename(mux, 'moved.ts');
    const a = movie('generated A');
    const selections = variants.map(({program, pid}) => ({file: mux, program, pid}));
    const previews = await Promise.all(selections.map(({program, pid}) => selectTransportVideo(mux, program, pid)));
    assert.equal(previews[0].size, previews[1].size);

    for (const [index, expected] of variants.entries()) {
        const other = 1 - index;
        const b = previews[index];
        const receipt = await saveProgram({file: mux, video: b, selection: selections[index], options: selections,
            listenPid: expected.listenPid, encoderAudioPid: expected.encoderAudioPid}, b);
        const card = {...cardFor(), transport: {b: receipt}};
        const media = {a, b};
        const members = selections.map((selection, i) => ({...item(mux, i + 1), ...selection}));
        packTapeSet(card, media, members);
        const recipe = ssl(await exportRecipe(card, media));
        assert.deepEqual(recipe.transport.b, {...expected, source: 'v0'});
        const pickedB = rename(b, 'selected.ts');
        const files = [rename(previews[other], pickedB.name), pickedMux, pickedB, a];
        const linked = await resolveRecipe(recipe, files);
        assert.equal(linked.media.b, pickedB);
        assert.deepEqual(linked.card.transport.b, receipt);
        assert.deepEqual(unpackTapeSet(linked.card, linked.media),
            members.map(member => ({...member, file: pickedMux})));
        assert(await originalProgramSource(pickedMux, linked.card.transport.b));
        assert(await verifyPrograms(linked.card, linked.media, createPacketMeter));
        assert.deepEqual(await exportRecipe(linked.card, linked.media), recipe);

        for (const key of ['listenPid', 'encoderAudioPid']) {
            const crossed = ssl(recipe);
            crossed.transport.b[key] = variants[other][key];
            await assert.rejects(resolveRecipe(crossed, files), /audio PID/);
        }
        const missingContext = ssl(recipe);
        missingContext.members.splice(index, 1);
        await assert.rejects(resolveRecipe(missingContext, [a]), /original TS program is missing from the tape members/);
    }
});

test('packet jump after relink uses the saved B video PID and original recording', async () => {
    const program = 202, pid = 512, packetSize = 188;
    const clean = execFileSync('ffmpeg', ['-nostdin', '-v', 'error', '-f', 'lavfi', '-i',
        'testsrc2=size=320x180:rate=24:duration=1',
        '-filter_complex', '[0:v]split[alternate][shift];[shift]setpts=PTS+2/TB[main]',
        '-map', '[main]', '-map', '[alternate]', '-c:v', 'libx264', '-threads:v', '1',
        '-bf', '2', '-x264-params', 'b-adapt=0:slices=1',
        '-streamid', '0:512', '-streamid', '1:513', '-program', 'program_num=202:st=0:st=1',
        '-f', 'mpegts', 'pipe:1']);
    const {frames} = JSON.parse(execFileSync('ffprobe', ['-v', 'error', '-select_streams', 'v:0',
        '-show_frames', '-show_entries', 'frame=pts,pkt_pos', '-of', 'json', 'pipe:0'], {input: clean}));
    const pictures = frames.map(({pts, pkt_pos}) => ({pts: Number(pts), byte: Number(pkt_pos)}));
    const bin = byte => Math.floor(byte * 96 / (clean.length + packetSize));
    const index = pictures.findIndex(({byte}, i) => i > 0 && bin(byte) === bin(byte + packetSize) &&
        pictures.every((other, j) => i === j || bin(other.byte + (other.byte > byte ? packetSize : 0)) !== bin(byte)));
    assert(index > 0, 'Fixture needs one mapped picture in the fault bin');
    const {byte, pts} = pictures[index], faultByte = byte + packetSize;
    const fault = Buffer.alloc(packetSize, 255);
    fault.set([0x47, pid >> 8, pid & 255, 0x20 | (clean[byte + 3] & 15), 183, 0x10, 0, 0, 0, 0, 0, 0]);
    const take = packet => new File([clean.subarray(0, faultByte), packet, clean.subarray(faultByte)], 'take.ts');
    const original = take(fault);
    const padding = Buffer.alloc(packetSize, 255);
    padding.set([0x47, 0x1f, 0xff, 0x10]);
    const other = take(padding);
    const b = await selectTransportVideo(original, program, pid);
    const selection = {file: original, program, pid};
    const receipt = await saveProgram({file: original, video: b, selection, options: [selection]}, b);
    const card = {...cardFor('b'), transport: {b: receipt}}, media = {b};
    packTapeSet(card, media, [{...item(other, 1), program, pid}, {...item(original, 2), program, pid}]);
    const recipe = ssl(await exportRecipe(card, media, {originalTransport: true}));
    const picked = rename(original, 'moved.ts'), decoy = rename(other, picked.name);
    assert.equal(recipe.files.length, 2);
    const linked = await resolveRecipe(recipe, [decoy, picked]);
    const restored = linked.card.transport.b;
    assert.deepEqual([restored.program, restored.pid, restored.sourceHash], [program, pid, receipt.sourceHash]);
    const members = unpackTapeSet(linked.card, linked.media);
    assert.equal(members[1].file, picked);
    assert.deepEqual([members[1].program, members[1].pid], [program, pid]);
    assert(await originalProgramSource(members[1].file, restored));
    assert.equal(await originalProgramSource(members[0].file, restored), false);

    const map = await verifiedImportedAVCMap(members[1].file, {program: restored.program, pid: restored.pid,
        decodedTimes: pictures.map(picture => Math.round(picture.pts * 100 / 9))});
    assert(map, 'Expected original AVC packet positions');
    const clock = transportClock(map, {rebaseAbsolutePTS: true});
    const meter = createPacketMeter(picked.size);
    meter.push(new Uint8Array(await picked.arrayBuffer()));
    const job = {file: picked, data: meter.finish(), program: restored.program, videoPID: restored.pid};
    const result = {sequences: [[], map.times.map(timeUs => ({timeUs}))],
        metadata: [null, {decoded: map.times.length}], pairs: [{candidate: index}]};
    setPacketPictureContext(result, {file: members[1].file, clock});
    const jump = packetFinding('b', job, result);
    assert.deepEqual([jump.byte, jump.pid, jump.pair], [faultByte, pid, 0]);
    assert.match(jump.text, new RegExp('PTS ' + pts));
    assert.equal(packetFinding('b', {...job, file: decoy}, result).pair, null);
    assert.equal(packetFinding('b', {...job, videoPID: 513}, result).pair, null);
    setPacketPictureContext(result, null);
    assert.equal(packetFinding('b', job, result).pair, null);

    const unmapped = ssl(recipe);
    unmapped.members.pop();
    await assert.rejects(resolveRecipe(unmapped, [decoy, picked]), /original TS program is missing/);
    const wrongPid = ssl(recipe);
    wrongPid.transport.b.pid = 513;
    await assert.rejects(resolveRecipe(wrongPid, [decoy, picked]), /original TS program is missing/);
    await assert.rejects(resolveRecipe(recipe, [decoy, b]), /missing or mismatched selected file.*b\./i);
});
