// SPDX-License-Identifier: LGPL-2.1-or-later
'use strict';

const assert = require('node:assert/strict');
const {createHash} = require('node:crypto');
const {readFileSync} = require('node:fs');
const {join, resolve} = require('node:path');
const {isDeepStrictEqual} = require('node:util');

const dir = resolve(process.env.TEST_DAMAGE || join(__dirname, '../../.scratch/damage'));
const manifest = JSON.parse(readFileSync(join(dir, 'manifest.json'), 'utf8'));
const {packet_size: packetSize, target_packet_zero_based: target} = manifest;
const sha256 = bytes => createHash('sha256').update(bytes).digest('hex');
const programs = ['1:256', '2:257'];
const expectedFaults = {
    clean: {cc: 0, tei: 0},
    'packet-drop': {cc: 1, tei: 0, firstFault: target},
    'duplicate-burst': {cc: 1, tei: 0, firstFault: target + 3},
    'continuity-only': {cc: 2, tei: 0, firstFault: target},
    tei: {cc: 0, tei: 1, firstFault: target},
    'truncated-gop': {cc: 0, tei: 0},
    'bad-sync': null
};

assert.equal(packetSize, 188);
const fixtures = Object.keys(expectedFaults).map(name => {
    const entry = manifest.cases[name];
    assert.equal(entry.file, name + '.ts');
    const path = join(dir, entry.file);
    const bytes = readFileSync(path);
    assert.equal(bytes.length % packetSize, 0, name);
    return {name, path, packets: bytes.length / packetSize, digest: sha256(bytes)};
});
assert.equal(fixtures[0].digest, manifest.source_sha256);

require('./local-player.cjs')(async page => {
    const q = id => page.locator('#' + id);
    const report = q('report-mux-a');
    const select = q('ts-video-a');
    const play = q('play-a');
    const status = () => q('status').textContent();
    const programNote = () => q('ts-ready-a').textContent();
    const options = () => select.locator('option[value*=":"]').evaluateAll(nodes => nodes.map(node => node.value));
    const inspection = () => page.evaluate(() => {
        const text = id => document.getElementById(id).textContent.trim();
        const counts = document.getElementById('ts-readings').hidden ? null : {
            packets: Number(text('ts-packets').replace(/\D/g, '')),
            faults: Number(text('ts-faults')),
            duplicates: Number(text('ts-detail').match(/(\d+) duplicates/)?.[1])
        };
        return {
            note: text('ts-meter-note'),
            summary: text('report-mux-a'),
            counts,
            observations: Array.from(document.querySelectorAll('#ts-scan-tr290 p'), node => node.textContent)
        };
    });

    async function tryProgram(key) {
        const [program, pid] = key.split(':');
        await select.selectOption(key);
        const loaded = await page.waitForFunction(title => {
            if (document.querySelector('#ts-ready-a.problem')) return 'load-refused';
            if (document.getElementById('name-a').title === title &&
                !document.getElementById('play-a').disabled) return 'ready';
            return false;
        }, 'Program ' + program + ' · Video PID ' + pid, {timeout: 5000});
        if (await loaded.jsonValue() === 'load-refused') {
            assert(await play.isDisabled());
            return {program, outcome: 'load-refused', status: await status(), reason: await programNote()};
        }

        const ready = await status();
        // The color bars also move: the generator draws a frame counter across the top.
        await page.evaluate(() => {
            window.damagePicture = {sample: document.createElement('canvas'), hashes: new Set()};
            window.damagePicture.sample.width = 80;
            window.damagePicture.sample.height = 45;
        });
        await play.click();
        const result = await page.waitForFunction(readyStatus => {
            const status = document.getElementById('status');
            if (status.classList.contains('problem') && status.textContent !== readyStatus)
                return 'play-refused';
            const canvas = document.getElementById('image');
            if (document.getElementById('play-a').getAttribute('aria-pressed') !== 'true' ||
                !canvas.getClientRects().length) return false;
            const {sample, hashes} = window.damagePicture;
            const ctx = sample.getContext('2d', {willReadFrequently: true});
            ctx.drawImage(canvas, 0, 0, sample.width, sample.height);
            const pixels = ctx.getImageData(0, 0, sample.width, sample.height).data;
            let min = 765, max = 0;
            let hash = 0;
            for (let i = 0; i < pixels.length; i += 4) {
                const value = pixels[i] + pixels[i + 1] + pixels[i + 2];
                min = Math.min(min, value);
                max = Math.max(max, value);
                hash = (Math.imul(hash, 31) + value) | 0;
            }
            if (max - min < 60) return false;
            hashes.add(hash);
            return hashes.size >= 3 ? 'pictures' : false;
        }, ready, {timeout: 10000});
        const outcome = await result.jsonValue();
        const playbackStatus = await status();
        if (await play.getAttribute('aria-pressed') === 'true') await play.click();
        return {program, outcome, status: playbackStatus,
            ...(outcome === 'play-refused' ? {reason: playbackStatus} : {})};
    }

    await q('options-open').click();
    for (const option of ['preview', 'audio', 'vmaf', 'ai']) await q('auto-' + option).uncheck();
    await q('options-close').click();
    await q('tab-ts').click();
    await q('ts-tab-overview').click();

    const failures = [];
    for (const {name, path, packets, digest} of fixtures) {
        const row = {case: name, sourcePackets: packets, programs: []};
        try {
            const [chooser] = await Promise.all([
                page.waitForEvent('filechooser', {timeout: 5000}), q('ts-pick-a').click()
            ]);
            await chooser.setFiles(path);
            await report.filter({hasText: /Original · .* packets|Scan unavailable/}).waitFor({state: 'attached'});
            row.inspection = await inspection();
            row.scanStatus = await status();

            const expected = expectedFaults[name];
            if (!expected) {
                // A sync failure aborts the whole packet scan, so there is no program to play.
                assert.match(row.scanStatus, /Cannot read the program map/);
                assert.match(row.inspection.summary, /Scan unavailable/);
                assert.match(row.inspection.note, /Expected aligned 188-byte MPEG-TS packets/);
                assert.equal(row.inspection.counts, null);
                assert.deepEqual(await options(), []);
                assert(await play.isDisabled());
                row.programs = programs.map(key => ({
                    program: key.split(':')[0], outcome: 'scan-refused'
                }));
                continue;
            }

            const {cc, tei, firstFault} = expected;
            assert.match(row.inspection.note, /MPTS · 2 programs · Original TS/);
            assert.match(row.inspection.summary, new RegExp(
                ' · ' + cc + ' CC · ' + tei + ' TEI · 0 CRC · 0 malformed$'
            ));
            assert.deepEqual(row.inspection.counts, {packets, faults: cc + tei, duplicates: 0});
            if (firstFault !== undefined) {
                assert(row.inspection.observations.some(line =>
                    line.startsWith('Packet ' + firstFault + ' · PID 256 · ' + (tei ? 'TEI' : 'CC expected'))));
            }
            assert.deepEqual(await options(), programs);

            for (const key of programs) {
                try {
                    const result = await tryProgram(key);
                    row.programs.push(result);
                } catch (error) {
                    row.programs.push({program: key.split(':')[0], outcome: 'test-failed',
                        status: await status(), reason: await programNote(), error: error.message.split('\n')[0]});
                    failures.push(name + ' program ' + key + ': ' + error.message.split('\n')[0]);
                }
                const result = row.programs.at(-1);
                if (name === 'clean' && result.outcome !== 'pictures') failures.push('clean ' + key + ': expected pictures');
                if (result.outcome.endsWith('-refused') && !result.reason?.trim())
                    failures.push(name + ' program ' + key + ': refusal has no explanation');
                const after = await inspection();
                if (!isDeepStrictEqual(after, row.inspection)) {
                    result.changedInspection = after;
                    failures.push(name + ' program ' + key + ': original scan changed');
                }
            }
        } catch (error) {
            row.error = error.message.split('\n')[0];
            row.status = await status();
            failures.push(name + ': ' + row.error);
        } finally {
            const unchanged = sha256(readFileSync(path)) === digest;
            if (!unchanged) failures.push(name + ': fixture bytes changed');
            row.originalUnchanged = unchanged;
            console.log(JSON.stringify(row));
        }
    }
    assert.deepEqual(failures, []);
}, 'empty');
