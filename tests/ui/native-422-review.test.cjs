// SPDX-License-Identifier: LGPL-2.1-or-later
'use strict';

const assert = require('node:assert/strict');
const {execFileSync} = require('node:child_process');
const {readFileSync} = require('node:fs');
const {resolve} = require('node:path');
const {test} = require('node:test');

const root = resolve(__dirname, '../..');
const bench = readFileSync(resolve(root, 'lab/videobench/bench.js'), 'utf8');
const strict = process.argv.includes('--require-422');
const runtime = strict || process.platform === 'darwin' ?
    execFileSync(process.execPath, ['desktop/macos/tests/delivery/movie-b.mjs', '--emit-runtime'],
        {cwd: root, encoding: 'utf8', maxBuffer: 4 * 1024 * 1024}) : null;

function section(start, end, source = bench) {
    const first = source.indexOf(start);
    const last = source.indexOf(end, first + start.length);
    assert(first >= 0 && last > first, start);
    return source.slice(first, last);
}

// Execute the shipped single-delivery gate and receipt reader. These synthetic
// payloads test the bridge envelope and immutable File bytes, not video decode.
const {deliveryToBReason, nativeDeliveryMovies} = Function(
    section('function deliveryToBReason(', '// Separate terminal step') +
    section('function unpack(', '// Use the scoring reader') +
    section('function nativeDeliveryMovies(', '// A paused or offscreen media element') +
    '\nreturn {deliveryToBReason, nativeDeliveryMovies};'
)();

const limit = 48 * 1024 * 1024;
const originalBytes = Buffer.from([0, 1, 2, 253, 254, 255]);
const playbackBytes = Buffer.from([255, 254, 253, 2, 1, 0]);
function receipt(name, bytes, modified) {
    return {name, size: bytes.length, modified, mime: 'video/mp4', base64: bytes.toString('base64')};
}

const original = receipt('output.mp4', originalBytes, 1000);
const av1Settings = {container: 'mp4', codec: 'av1', pixel: 'yuv420p', scan: 'progressive', audio: 'aac'};
const av1Pair = {...receipt('output (AV1 playback).mp4', playbackBytes, 2000), original};
const profiles = [
    {codec: 'h264', profile: 'high422'},
    {codec: 'hevc', profile: 'main422-10'}
];
const settings422 = {...av1Settings, pixel: 'yuv422p10le'};
const pair422 = {...av1Pair, name: 'output (4-2-2 playback).mp4'};
const handoff = 'A153B016-CC11-4CEF-851F-A8DC12B5FB94';

function nativeReader(pair, {changeOriginal, abortOriginal} = {}) {
    const calls = [], inputs = new Set();
    const control = new AbortController();
    const document = {
        createElement(tag) {
            assert.equal(tag, 'input');
            return {dataset: {}, remove() { inputs.delete(this); }};
        },
        body: {append(input) { inputs.add(input); }}
    };
    const desktop = {
        async postMessage(request) {
            calls.push(request.part);
            const [input] = inputs;
            assert.equal(inputs.size, 1);
            assert.deepEqual(request, {
                op: 'openDeliveryHandoff', token: handoff, part: request.part, id: input.dataset.deliveryHandoff
            });
            assert.equal(input.id, 'native-delivery-handoff');
            if (request.part === 'original' && abortOriginal) {
                control.abort();
                return true;
            }
            const info = request.part === 'original' ? pair.original : pair;
            const name = request.part === 'original' && changeOriginal ? 'changed.mp4' : info.name;
            input.files = [new File([Buffer.from(info.base64, 'base64')], name,
                {type: info.mime, lastModified: info.modified})];
            input.onchange();
            return true;
        }
    };
    const read = Function('desktop', 'document',
        section('function deliveryToBReason(', '// Separate terminal step', runtime) +
        section('function matchesSavedFile(', 'async function pickMPEG2Review(', runtime) +
        section('async function openDeliveryFile(', '// A paused or offscreen media element', runtime) +
        '\nreturn nativeDeliveryMovies;'
    )(desktop, document);
    const {base64, original: nested, ...movie} = pair;
    const metadata = {...movie, handoff};
    if (nested) {
        const {base64, ...original} = nested;
        metadata.original = original;
    }
    return {read: settings => read(metadata, settings, control.signal), calls, inputs};
}

async function matches(file, info, bytes) {
    assert(file instanceof File);
    assert.equal(file.name, info.name);
    assert.equal(file.size, info.size);
    assert.equal(file.lastModified, info.modified);
    assert.equal(file.type, info.mime);
    assert.deepEqual(Buffer.from(await file.arrayBuffer()), bytes);
}

for (const profile of profiles) {
    const plan = {...settings422, ...profile};
    test(profile.profile + ' allows progressive/deinterlaced MP4 with AAC or no audio', () => {
        for (const scan of ['progressive', 'deinterlace']) {
            for (const audio of ['aac', 'none']) {
                assert.equal(deliveryToBReason({...plan, scan, audio}), '');
            }
        }
        assert.notEqual(deliveryToBReason({...plan, profile: 'auto'}), '');
    });

    test(profile.profile + ' inline receipt preserves both files', async () => {
        const result = nativeDeliveryMovies(pair422, plan);
        await matches(result.movie, pair422, playbackBytes);
        await matches(result.original, original, originalBytes);
        assert.throws(() => nativeDeliveryMovies(original, plan), /Missing or mismatched 10-bit 4:2:2/);
    });

    test(profile.profile + ' native receipt opens both files through its grant', {skip: !runtime}, async () => {
        const {read, calls, inputs} = nativeReader(pair422);
        const result = await read(plan);
        await matches(result.movie, pair422, playbackBytes);
        await matches(result.original, original, originalBytes);
        assert.deepEqual(calls, ['movie', 'original']);
        assert.equal(inputs.size, 0);
    });

    test(profile.profile + ' leaves interlace, PCM, and other containers out of 4:2:2 review', () => {
        for (const edit of [{scan: 'tff'}, {scan: 'bff'}, {audio: 'pcm'},
            {container: 'mov'}, {container: 'ts'}, {container: 'hls'}]) {
            assert.notEqual(deliveryToBReason({...plan, ...edit}), '', JSON.stringify(edit));
        }
    });
}

test('native 4:2:2 requires the exact playback suffix and matching original', {skip: !runtime}, async () => {
    const plan = {...settings422, ...profiles[0]};
    for (const bad of [
        original, {...pair422, original: undefined}, {...pair422, name: 'output (H.264 playback).mp4'},
        {...pair422, original: {...original, name: 'other.mp4'}}
    ]) {
        const {read, calls, inputs} = nativeReader(bad);
        await assert.rejects(read(plan), /Missing or mismatched 10-bit 4:2:2/);
        assert.deepEqual(calls, ['movie']);
        assert.equal(inputs.size, 0);
    }
    await assert.rejects(nativeReader(pair422).read(av1Settings), /Missing or mismatched 10-bit 4:2:2/);
});

test('native 4:2:2 rejects a changed original or aborted handoff', {skip: !runtime}, async () => {
    const plan = {...settings422, ...profiles[0]};
    for (const [options, error] of [
        [{changeOriginal: true}, /changed or is unavailable/],
        [{abortOriginal: true}, {name: 'AbortError'}]
    ]) {
        const {read, calls, inputs} = nativeReader(pair422, options);
        await assert.rejects(read(plan), error);
        assert.deepEqual(calls, ['movie', 'original']);
        assert.equal(inputs.size, 0);
    }
});

test('native AV1 pair and direct MP4 still open through the handoff', {skip: !runtime}, async () => {
    const paired = nativeReader(av1Pair);
    const result = await paired.read(av1Settings);
    await matches(result.movie, av1Pair, playbackBytes);
    await matches(result.original, original, originalBytes);
    assert.deepEqual(paired.calls, ['movie', 'original']);
    const direct = nativeReader(original);
    const single = await direct.read({...av1Settings, codec: 'h264'});
    await matches(single.movie, original, originalBytes);
    assert.equal(single.original, undefined);
    assert.deepEqual(direct.calls, ['movie']);
});

test('existing AV1 controls preserve both files and reject mismatched names and codecs', async () => {
    const result = nativeDeliveryMovies(av1Pair, av1Settings);
    await matches(result.movie, av1Pair, playbackBytes);
    await matches(result.original, original, originalBytes);
    for (const bad of [{...av1Pair, original: undefined}, {...av1Pair, name: 'other.mp4'},
        {...av1Pair, original: {...original, name: 'other.mp4'}}]) {
        assert.throws(() => nativeDeliveryMovies(bad, av1Settings), /Missing or mismatched AV1 delivery/);
    }
    assert.throws(() => nativeDeliveryMovies(av1Pair, {...settings422, ...profiles[0]}),
        /Missing or mismatched 10-bit 4:2:2 delivery/);
});

test('receipt validation rejects malformed MIME, size, timestamp, extension and bytes', () => {
    for (const edit of [{mime: 'video/quicktime'}, {size: 0}, {size: limit + 1}, {modified: 1.5},
        {name: 'output.mov'}, {base64: 'AAAA'}]) {
        assert.throws(() => nativeDeliveryMovies({...original, ...edit}, av1Settings), /incomplete movie/);
        assert.throws(() => nativeDeliveryMovies({...av1Pair, original: {...original, ...edit}}, av1Settings),
            /incomplete movie|Missing or mismatched AV1 delivery/);
    }
    assert.throws(() => nativeDeliveryMovies({...original, size: 5}, av1Settings), /Incomplete output/);
    assert.throws(() => nativeDeliveryMovies({...av1Pair, original: {...original, size: 5}}, av1Settings),
        /Incomplete output/);
    assert.throws(() => nativeDeliveryMovies({...av1Pair, original: {...original, size: limit}}, av1Settings),
        /incomplete movie/);
});
