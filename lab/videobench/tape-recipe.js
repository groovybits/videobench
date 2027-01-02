// SPDX-License-Identifier: LGPL-2.1-or-later
import {packTapeSet, unpackTapeSet, tapeProgram, originalProgramSource, saveProgram, tapeAudioFields} from './result-store.js';
import {validBrowserPair} from './experiment.js';
import {createPacketMeter, selectTransportVideo} from './transport-picture.js';
import {canMonitorTransport} from './engine/transport-pcm.js';

// Declarative controls only; measured picture graphs use a different field.
export function validPictureFit(value) {
    const keys = (v, names) => v && Object.getPrototypeOf(v) === Object.prototype &&
        Reflect.ownKeys(v).length === names.length && names.every(k =>
            Object.hasOwn(v, k) && 'value' in Object.getOwnPropertyDescriptor(v, k));
    const numericArray = (values, length, min, max) => Array.isArray(values) && values.length === length &&
        Reflect.ownKeys(values).length === length + 1 && Array.from({length}, (_, index) => {
            const entry = Object.getOwnPropertyDescriptor(values, index);
            return entry?.enumerable && even(entry.value, min, max);
        }).every(Boolean);
    const even = (n, min, max) => Number.isSafeInteger(n) && n >= min && n <= max && n % 2 === 0;
    if (!keys(value, ['target', 'kernel', 'a', 'b']) ||
        !['bicubic', 'bilinear', 'lanczos'].includes(value.kernel) ||
        !(numericArray(value.target, 0, 32, 4096) || numericArray(value.target, 2, 32, 4096) &&
          value.target[0] * value.target[1] <= 3840 * 2160 &&
          Math.max(value.target[0], value.target[1]) <= 4 * Math.min(value.target[0], value.target[1]))) return false;
    return ['a', 'b'].every(side => keys(value[side], ['range', 'crop']) &&
        ['auto', 'limited', 'full'].includes(value[side].range) && numericArray(value[side].crop, 4, 0, 8192));
}

const format = 'videobench.tape-recipe.v1';
const sides = ['a', 'b'];
const maxBytes = 256 * 1024 ** 2;
const maxFiles = 67; // A, B, alternate B, and up to 64 picker entries.
const slotKey = key => /^(?:a|b|other|v(?:[0-9]|[1-5][0-9]|6[0-3]))$/.test(key);
const integer = (value, min, max = Number.MAX_SAFE_INTEGER) =>
    Number.isSafeInteger(value) && value >= min && value <= max;
const has = Object.hasOwn;
const ts = file => /\.ts$/i.test(file.name);
const trackFields = ['cue', 'codec', 'targetKbps', 'width', 'height', 'frames'];
const portableTrackFields = [...trackFields, 'copiedAudio'];
// Camera provenance is device-local and enables special bench paths.
const memberFields = ['key', 'id', 'role', 'parent', 'program', 'pid'];

function check(ok, reason) {
    if (!ok) throw new Error(reason);
}
function record(value, allowed, required = allowed) {
    return value != null && Object.getPrototypeOf(value) === Object.prototype &&
        Reflect.ownKeys(value).every(key => allowed.includes(key) &&
            'value' in Object.getOwnPropertyDescriptor(value, key)) &&
        required.every(key => has(value, key));
}
function pick(value, fields) {
    return Object.fromEntries(fields.filter(key => has(value, key)).map(key => [key, value[key]]));
}
const pickAudio = value => pick(value, tapeAudioFields);
function fileCheck(file, reason) {
    check(typeof File !== 'undefined' && file instanceof File && Object.getPrototypeOf(file) === File.prototype &&
        !['name', 'size', 'type', 'slice', 'arrayBuffer'].some(key => has(file, key)), reason);
    // An object with File.prototype alone has no native Blob storage.
    let size;
    try { size = file.size; }
    catch { throw new Error(reason); }
    check(integer(size, 1, maxBytes), reason);
}
function time(value, label, min = 0) {
    const seconds = typeof value === 'string' ? Number(value) : NaN;
    check(typeof value === 'string' && value.length <= 32 &&
        /^(?:(?:\d+|\d*\.\d+)(?:e[+-]?\d+)?)?$/i.test(value) &&
        seconds >= min && Number.isSafeInteger(Math.round(seconds * 1e6)) &&
        Math.round(seconds * 1000) / 1000 === seconds, 'Invalid ' + label + '.');
    return String(seconds);
}
async function sha256(file) {
    check(globalThis.crypto?.subtle, 'Tape recipes need Web Crypto in a secure context.');
    let bytes;
    try { bytes = await file.arrayBuffer(); }
    catch { throw new Error('Could not read a selected tape file.'); }
    check(bytes.byteLength === file.size, 'A selected tape file changed while reading.');
    return Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256', bytes)),
        byte => byte.toString(16).padStart(2, '0')).join('');
}

// The saved delivery editor needs its settings together to restore framing and
// stream indices. Keep only typed form values, with captions always omitted.
const deliveryChoices = {
    codec: 'h264 hevc mpeg2 av1 vp9 prores', container: 'mp4 mov ts mxf webm hls',
    fps: 'source 24000/1001 24 25 30000/1001 30 50 60000/1001 60',
    scan: 'progressive deinterlace tff bff', pixel: 'yuv420p yuv420p10le yuv422p yuv422p10le yuv444p yuv444p10le',
    color: 'source bt709 bt601-pal bt601-ntsc bt2020-pq bt2020-hlg', range: 'source limited full',
    keyPlacement: 'force', audio: 'aac mp2 ac3 pcm opus none', mode: 'vbr cbr crf',
    scaler: 'lanczos bicubic bilinear area', speed: 'medium ultrafast superfast veryfast faster fast slow slower veryslow',
    tune: 'none film animation grain fastdecode zerolatency psnr ssim',
    profile: 'auto baseline main high high10 high422 high444 main10 main422-10 main444-8 main444-10 lt standard hq 4444'
};
const deliveryLimits = {
    bitrate: [100, 200000], maxrate: [0, 400000], bufsize: [0, 800000], muxrate: [0, 500000],
    crf: [0, 51], gop: [1, 600], bframes: [0, 8], audioRate: [32, 512], audioHz: [44100, 96000],
    channels: [1, 6], videoPid: [32, 8186], audioPid: [32, 8186], transportId: [1, 65535],
    networkId: [1, 65535], tableVersion: [0, 31], pmtPid: [0, 8186], pcrPeriod: [0, 1000],
    patPeriod: [0, 10000], sdtPeriod: [0, 10000], service: [1, 65535], segment: [1, 30],
    videoIndex: [0, 255], audioIndex: [0, 255], cropLeft: [0, 7680], cropRight: [0, 7680],
    cropTop: [0, 7680], cropBottom: [0, 7680], refs: [0, 16], sceneThreshold: [0, 100],
    lookahead: [0, 250], avSpeed: [0, 8]
};
const deliveryKeys = [...Object.keys(deliveryChoices), ...Object.keys(deliveryLimits), 'size', 'trimStart', 'trimLength'];
const deliveryRequired = ['codec', 'container', 'pixel', 'size', 'fps', 'scan', 'audio', 'videoIndex',
    'gop', 'bframes', 'scaler', 'range', 'color', 'cropLeft', 'cropRight', 'cropTop', 'cropBottom',
    'trimStart', 'trimLength'];
function delivery(value, exporting = false) {
    check(value?.version === 1 && integer(value.preset, 0, 17) && value.values &&
        (exporting || record(value, ['version', 'preset', 'values']) &&
            record(value.values, deliveryKeys, [])), 'Invalid portable delivery settings.');
    const values = pick(value.values, deliveryKeys);
    check(deliveryRequired.every(key => has(values, key)), 'Missing portable delivery settings.');
    for (const [key, setting] of Object.entries(values)) {
        check(typeof setting === 'string', 'Invalid portable delivery setting ' + key + '.');
        let valid;
        if (has(deliveryChoices, key)) valid = deliveryChoices[key].split(' ').includes(setting);
        else if (has(deliveryLimits, key)) {
            valid = /^\d{1,6}$/.test(setting) && integer(Number(setting), ...deliveryLimits[key]);
            if (key.startsWith('crop')) valid &&= Number(setting) % 2 === 0;
        } else if (key === 'size') {
            const [w, h] = setting.split('x').map(Number);
            valid = ['source', 'fit720'].includes(setting) || /^[1-9]\d{1,3}x[1-9]\d{1,3}$/.test(setting) &&
                [w, h].every(n => integer(n, 64, 7680) && n % 2 === 0) && Math.min(w, h) <= 4320;
        } else valid = /^\d{1,6}(?:\.\d{1,3})?$/.test(setting) && Number(setting) <= 86400;
        check(valid, 'Invalid portable delivery setting ' + key + '.');
    }
    return {version: 1, preset: value.preset, values};
}

function prepare(recipe, media) {
    const decks = sides.filter(side => has(media, side)).join('');
    const card = {title: 'Portable tape', originalFiles: true, decks,
        a: time(recipe.a, 'A start'), b: time(recipe.b, 'B start'),
        span: recipe.span === '' ? '' : time(recipe.span, 'analysis length', .001)};
    if (has(recipe, 'pictureFit')) {
        check(validPictureFit(recipe.pictureFit), 'Invalid picture fit settings.');
        card.pictureFit = structuredClone(recipe.pictureFit);
    }
    if (has(recipe, 'members')) {
        card.tapeSet = {format: 'videobench.tape-set.v1', members: []};
        for (const row of recipe.members) {
            card.tapeSet.members.push({...row, bytes: media[row.key].size});
        }
    }
    const members = unpackTapeSet(card, media) ?? [];
    if (has(recipe, 'run') || has(media, 'other')) {
        const run = recipe.run;
        check(record(run, ['version', 'active', 'tracks']) && decks === 'ab' && has(media, 'other') &&
            Array.isArray(run.tracks) && run.tracks.length === 2 &&
            !has(recipe, 'transport') && !has(recipe, 'delivery'), 'Invalid or unsupported two-encode tape.');
        const outputs = run.active === 1 ? [media.other, media.b] : [media.b, media.other];
        check(outputs.every(file => file.type === 'video/mp4' && !ts(file)),
            'Choose both B encodes as video/mp4 files.');
        const tracks = [];
        for (const track of run.tracks) {
            check(record(track, portableTrackFields, trackFields) && track.cue !== '' &&
                (!has(track, 'copiedAudio') || typeof track.copiedAudio === 'boolean'),
                'Invalid two-encode track settings.');
            tracks.push({...track, cue: time(track.cue, 'B take start'),
                bytes: outputs[tracks.length].size, report: null});
        }
        card.run = {format: 'groovy-webcodecs/1', version: run.version, active: run.active,
            sourceBytes: media.a.size, tracks};
        check(validBrowserPair(card), 'Invalid two-encode settings or cues.');
    }
    if (has(recipe, 'delivery')) {
        check(media.a && !has(recipe.transport ?? {}, 'a'), 'Delivery settings require a local movie on A.');
        card.delivery = delivery(recipe.delivery);
    }
    return {card, members};
}

async function scanPrograms(file, audioPrograms = [], signal) {
    const meter = createPacketMeter(file.size, null, true, audioPrograms);
    const chunk = 2048 * 188;
    for (let offset = 0; offset < file.size; offset += chunk) {
        const bytes = await file.slice(offset, offset + chunk).arrayBuffer();
        signal?.throwIfAborted();
        meter.push(new Uint8Array(bytes));
    }
    const {programs} = meter.finish();
    const audio = new Map(audioPrograms.map(program => [program, meter.audioTracks(program, true)]));
    return {programs, audio};
}

export function programAudioPicks(pick, tracks, video) {
    const track = pid => {
        const found = tracks?.filter(t => t.pid === pid);
        return found?.length === 1 ? found[0] : undefined;
    };
    const listen = has(pick, 'listenPid') ? track(pick.listenPid) : undefined;
    const encoder = has(pick, 'encoderAudioPid') ? track(pick.encoderAudioPid) : undefined;
    check((!has(pick, 'listenPid') || listen && canMonitorTransport(video, listen.codec)) &&
        (!has(pick, 'encoderAudioPid') || encoder?.codec === 'AAC'),
    'The saved listening or encoder audio PID is unavailable, ambiguous or unsupported in this program.');
    return {listen, encoder};
}

export async function verifyProgramAudio(file, pick, scan) {
    if (!tapeAudioFields.some(key => has(pick, key))) return;
    const {programs, audio} = scan ?? await scanPrograms(file, [pick.program]);
    const service = programs.find(p => p.program === pick.program);
    const video = service?.streams.find(t => t.kind === 'video' && t.pid === pick.pid);
    check(video, 'The original TS is missing the saved program or video PID.');
    programAudioPicks(pick, audio.get(pick.program), video.codec);
}

async function restorePrograms(recipe, card, media, members, {signal, derive = false} = {}) {
    const picks = recipe.transport;
    if (picks) card.transport = {};

    const scanned = new Map();
    async function scan(file) {
        if (!scanned.has(file)) {
            const audioPrograms = sides.map(side => picks?.[side]).filter(pick =>
                pick && media[pick.source] === file && tapeAudioFields.some(key => has(pick, key)))
                .map(pick => pick.program);
            scanned.set(file, await scanPrograms(file, audioPrograms, signal));
        }
        return scanned.get(file);
    }
    const hasVideo = (program, pid) => program?.streams.some(stream => stream.kind === 'video' && stream.pid === pid);
    async function isPlayedProgram(file, {program, pid}) {
        const [service, ...extra] = (await scan(file)).programs;
        const videos = service?.streams.filter(stream => stream.kind === 'video');
        return !extra.length && service?.program === program && videos?.length === 1 && videos[0].pid === pid;
    }
    const views = {}, selections = [];
    for (const member of members) {
        if (member.program === undefined) continue;
        const found = (await scan(member.file)).programs.find(p => p.program === member.program);
        check(hasVideo(found, member.pid), 'A tape member is missing its selected program or video PID.');
    }
    for (const side of sides) {
        let played = media[side];
        const selected = picks && has(picks, side);
        check(selected ? played && ts(played) : !played || !ts(played),
            'Deck ' + side.toUpperCase() + ' needs a matching TS file and saved program selection.');
        if (!selected) continue;
        const pick = picks[side];
        const source = media[pick.source];
        // An original-backed deck can derive its view only after the mux has matched the manifest.
        if (derive && source === played && !await isPlayedProgram(played, pick)) {
            played = await selectTransportVideo(source, pick.program, pick.pid, signal);
            views[side] = played;
        }
        check(await isPlayedProgram(played, pick),
            'The played TS does not contain exactly the saved program and video PID.');
        const selection = {file: source, program: pick.program, pid: pick.pid};
        if (!members.length && !selections.some(t => t.file === source && t.program === pick.program && t.pid === pick.pid))
            selections.push(selection);
        await verifyProgramAudio(source, pick, await scan(source));
        signal?.throwIfAborted();
        card.transport[side] = await saveProgram({file: source, video: played, selection, options: [selection],
            ...pickAudio(pick)}, played);
        signal?.throwIfAborted();
    }
    if (Object.keys(views).length) {
        // Repack against the new deck files so members still point to their verified originals.
        Object.assign(media, views);
        for (const key of Object.keys(media)) if (key.startsWith('v')) delete media[key];
        delete card.tapeSet;
        packTapeSet(card, media, members.length ? members : selections.map((entry, index) =>
            ({...entry, id: index + 1, role: 'source', parent: null})));
    }
}

/**
 * Export a local saved card and its loaded media as JSON-safe settings and
 * whole-file fingerprints. Slot indices preserve shared File identities.
 * Saved-tape downloads can derive selected playback views from their originals.
 * Saved measurements and historical shelf notes stay with the local card.
 */
export async function exportRecipe(card, media, {originalTransport = false} = {}) {
    check(card?.originalFiles === true && media, 'Choose a saved tape with local original files.');
    check(!has(card, 'videoOnlyDecks'), 'Video-only tapes need the original TS recording to make a recipe.');
    const members = unpackTapeSet(card, media) ?? [];
    let local = {};
    for (const key of Object.keys(media)) {
        const file = media[key];
        if (!slotKey(key) || file == null) continue;
        fileCheck(file, 'Tape slot ' + key + ' needs a local File from 1 byte to 256 MiB.');
        local[key] = file;
    }
    const decks = sides.filter(side => has(local, side)).join('');
    check(decks && decks === card.decks, 'The saved deck selection is missing or incomplete.');
    const recipe = {format, a: time(card.a, 'A start'), b: time(card.b, 'B start'),
        span: card.span === '' ? '' : time(card.span, 'analysis length', .001), slots: {}, files: []};
    if (has(card, 'tapeSet'))
        recipe.members = card.tapeSet.members.map(row => pick(row, memberFields));
    if (has(card, 'run')) {
        const run = card.run;
        check(run?.format === 'groovy-webcodecs/1' && local.a?.size === run.sourceBytes &&
            Array.isArray(run.tracks) && run.tracks.length === 2 && [0, 1].includes(run.active),
        'Invalid or unsupported saved two-encode tape.');
        const outputs = run.active ? [local.other, local.b] : [local.b, local.other];
        check(run.tracks.every((track, index) => track && outputs[index]?.size === track.bytes),
            'A saved B encode is missing or incomplete.');
        const tracks = run.tracks.map(track => ({...pick(track, portableTrackFields), cue: time(track.cue, 'B take start')}));
        recipe.run = {version: run.version, active: run.active, tracks};
    }
    if (has(card, 'delivery')) recipe.delivery = delivery(card.delivery, true);
    if (has(card, 'pictureFit')) {
        check(validPictureFit(card.pictureFit), 'Invalid picture fit settings.');
        recipe.pictureFit = structuredClone(card.pictureFit);
    }
    if (has(card, 'transport')) {
        check(record(card.transport, sides, []) && Object.keys(card.transport).length, 'Invalid saved transport selections.');
        recipe.transport = {};
        const originals = {};
        for (const [side, saved] of Object.entries(card.transport)) {
            check(tapeProgram(saved), 'Invalid saved transport program receipt.');
            const candidates = saved.kind === 'recording' ? [side] :
                (recipe.members ?? []).filter(row => row.program === saved.program && row.pid === saved.pid)
                    .map(row => row.key).filter(key => local[key] !== local[side]);
            let source;
            for (const key of candidates) {
                if (await originalProgramSource(local[key], saved)) {
                    source = key;
                    break;
                }
            }
            check(source && local[side]?.size === saved.playedBytes &&
                await originalProgramSource(local[side], {sourceBytes: saved.playedBytes, sourceHash: saved.playedHash}),
            'The saved TS recording or playback file is missing or changed.');
            recipe.transport[side] = {program: saved.program, pid: saved.pid, source, ...pickAudio(saved)};
            if (originalTransport && saved.kind === 'selected-video') originals[side] = local[source];
        }
        if (Object.keys(originals).length) {
            // Reassign member slots together, including originals shared by both decks.
            local = Object.fromEntries(['a', 'b', 'other'].filter(key => has(local, key))
                .map(key => [key, originals[key] ?? local[key]]));
            const packed = {};
            packTapeSet(packed, local, members);
            recipe.members = packed.tapeSet.members.map(row => pick(row, memberFields));
            for (const side of Object.keys(originals)) recipe.transport[side].source = side;
        }
    }

    const indices = new Map();
    for (const [key, file] of Object.entries(local)) {
        if (!indices.has(file)) {
            indices.set(file, recipe.files.length);
            recipe.files.push({bytes: file.size, sha256: await sha256(file), ts: ts(file)});
        }
        recipe.slots[key] = indices.get(file);
    }
    validateManifest(recipe);
    const restored = prepare(recipe, local);
    await restorePrograms(recipe, restored.card, local, restored.members, {derive: originalTransport});
    return recipe;
}

const recipeFields = ['format', 'a', 'b', 'span', 'slots', 'files', 'members', 'run', 'delivery', 'transport', 'pictureFit'];
const slotFields = ['a', 'b', 'other', ...Array.from({length: 64}, (_, i) => 'v' + i)];

function validateReferences(recipe) {
    const refersToSlot = key => typeof key === 'string' && has(recipe.slots, key);
    if (has(recipe, 'members')) {
        check(Array.isArray(recipe.members) && integer(recipe.members.length, 1, 64), 'Invalid tape member list.');
        for (const row of recipe.members) {
            check(record(row, memberFields, ['key', 'id', 'role', 'parent']) && refersToSlot(row.key),
                'Invalid tape member or file slot.');
            if (has(row, 'program') || has(row, 'pid'))
                check(recipe.files[recipe.slots[row.key]].ts && integer(row.program, 1, 65535) &&
                    integer(row.pid, 1, 8190), 'Invalid tape member program or video PID.');
        }
    }
    if (has(recipe, 'transport')) {
        const picks = recipe.transport;
        check(record(picks, sides, []) && Object.keys(picks).length, 'Invalid transport selections.');
        const required = ['program', 'pid', 'source'];
        for (const pick of Object.values(picks))
            check(record(pick, [...required, ...tapeAudioFields], required) && integer(pick.program, 1, 65535) &&
                integer(pick.pid, 16, 8190) && refersToSlot(pick.source) &&
                tapeAudioFields.every(key => !has(pick, key) || integer(pick[key], 16, 8190) && pick[key] !== pick.pid),
            'Invalid transport program, video PID, source slot or audio PID.');
    }
}

function validateManifest(recipe) {
    check(recipe?.format === format, 'Unsupported tape recipe format.');
    check(record(recipe, recipeFields, recipeFields.slice(0, 6)) && record(recipe.slots, slotFields, []) &&
        Array.isArray(recipe.files) && integer(recipe.files.length, 1, maxFiles), 'Invalid tape recipe manifest.');
    const indices = Object.values(recipe.slots);
    check((has(recipe.slots, 'a') || has(recipe.slots, 'b')) &&
        indices.every(index => integer(index, 0, recipe.files.length - 1)) &&
        new Set(indices).size === recipe.files.length, 'Invalid tape recipe file slots.');
    for (const entry of recipe.files)
        check(record(entry, ['bytes', 'sha256', 'ts']) && integer(entry.bytes, 1, maxBytes) &&
            typeof entry.sha256 === 'string' && /^[0-9a-f]{64}$/.test(entry.sha256) &&
            typeof entry.ts === 'boolean', 'Invalid tape recipe file fingerprint.');
    validateReferences(recipe);
    for (const side of sides) {
        const playedIndex = recipe.slots[side];
        const played = recipe.files[playedIndex];
        const pick = recipe.transport?.[side];
        check(Boolean(played?.ts) === Boolean(pick),
            'Deck ' + side.toUpperCase() + ' needs a matching TS file and saved program selection.');
        if (!pick) continue;
        const sourceIndex = recipe.slots[pick.source];
        const source = recipe.files[sourceIndex];
        check(source.ts, 'The saved program source slot must contain a TS recording.');
        // A shared index explicitly requests the original-backed deck. Two indices
        // represent an original and a prepared view with independent identities.
        check(sourceIndex === playedIndex || source.sha256 !== played.sha256,
            'The original and played TS slots must have distinct fingerprints.');
        // One mux can back several members, each with its own program and video PID.
        check(recipe.members ? recipe.members.some(row => recipe.slots[row.key] === sourceIndex &&
            row.program === pick.program && row.pid === pick.pid) : sourceIndex === playedIndex,
        'The original TS program is missing from the tape members.');
    }
}

/**
 * Resolve using an explicit File array or FileList of up to 67 files.
 * Each distinct manifest entry consumes one File of at most 256 MiB.
 * TS files need a .ts suffix and experiment B files need video/mp4 MIME.
 * A TS deck that references its original mux can derive a selected-video view after relinking.
 * An explicit preferredB File can select the alternate encode by fingerprint
 * once the complete recipe has been verified. It never supplies missing media.
 * Pass an AbortSignal to discard an interrupted attempt before it returns a selection.
 * Return {card, media} for bench.js restore(media, card).
 */
export async function resolveRecipe(recipe, files, {preferredB, signal} = {}) {
    signal?.throwIfAborted();
    validateManifest(recipe);
    const plan = structuredClone(recipe);
    check(Array.isArray(files) || (typeof FileList !== 'undefined' && files instanceof FileList),
        'Choose tape files with a File picker.');
    check(integer(files.length, 1, maxFiles), 'Choose between 1 and 67 tape files.');
    const selected = new Map();
    for (const file of new Set(files)) {
        fileCheck(file, 'Each selected item must be a local File from 1 byte to 256 MiB.');
        if (plan.files.some(entry => file.size === entry.bytes && ts(file) === entry.ts)) {
            selected.set(file, await sha256(file));
            signal?.throwIfAborted();
        }
    }

    const matched = [];
    const mp4 = new Set(has(plan, 'run') ? [plan.slots.b, plan.slots.other] : []);
    // Match the MIME-constrained slots first if identical bytes occur twice.
    const order = [...new Set([...mp4, ...plan.files.keys()])].filter(index => index !== undefined);
    for (const index of order) {
        const {bytes, sha256: hash, ts: transport} = plan.files[index];
        const file = Array.from(selected).find(([file, digest]) => file.size === bytes &&
            digest === hash && ts(file) === transport && (!mp4.has(index) || file.type === 'video/mp4'))?.[0];
        if (!file) continue;
        matched[index] = file;
        selected.delete(file);
    }
    // The operator has the original mux. The selected video may only have
    // existed inside the first browser. Reproduce it from a verified input
    // and require an exact match to its own saved fingerprint.
    const originals = matched.slice();
    for (const index of order) {
        if (matched[index]) continue;
        const slot = Object.keys(plan.slots).find(key => plan.slots[key] === index);
        const pick = plan.transport?.[slot];
        const input = pick && originals[plan.slots[pick.source]];
        const expected = plan.files[index];
        // Never silently replace a supplied but conflicting playback file.
        const conflict = Array.from(selected.keys()).some(file => ts(file) && file.size === expected.bytes);
        if (input && !conflict && expected.ts && !mp4.has(index)) {
            signal?.throwIfAborted();
            const view = await selectTransportVideo(input, pick.program, pick.pid, signal);
            if (view.size === expected.bytes && await sha256(view) === expected.sha256)
                matched[index] = view;
            signal?.throwIfAborted();
        }
        check(matched[index], 'Missing or mismatched selected file for tape slot ' + slot + '.');
    }
    const media = Object.fromEntries(Object.entries(plan.slots).map(([key, index]) => [key, matched[index]]));
    const {card, members} = prepare(plan, media);
    await restorePrograms(plan, card, media, members, {signal, derive: true});
    if (card.run && preferredB) {
        fileCheck(preferredB, 'The preferred B take must be a local File.');
        const saved = plan.files[plan.slots.b], alternate = plan.files[plan.slots.other];
        if (preferredB.size === alternate.bytes &&
            (saved.bytes !== alternate.bytes || saved.sha256 !== alternate.sha256) &&
            (preferredB === media.other || await sha256(preferredB) === alternate.sha256)) {
            [media.b, media.other] = [media.other, media.b];
            for (const row of card.tapeSet?.members ?? []) {
                if (row.key === 'b') row.key = 'other';
                else if (row.key === 'other') row.key = 'b';
            }
            card.run.active = 1 - card.run.active;
            card.b = card.run.tracks[card.run.active].cue;
            if (card.pictureFit) card.pictureFit.b = {range: 'auto', crop: [0, 0, 0, 0]};
        }
    }
    signal?.throwIfAborted();
    return {card, media};
}
