// SPDX-License-Identifier: LGPL-2.1-or-later
const assert = require('node:assert/strict');
const { readFileSync } = require('node:fs');
const { join } = require('node:path');

const dir = process.argv[2];
assert(dir, 'Pass the fixture directory from tests/imported-avc/cue-report.mjs.');
const file = name => join(dir, name);
const { decks: [, candidate], pairs } = JSON.parse(readFileSync(file('cue.json'), 'utf8'));
const [[,, foreignPID,, event,,, pts], [,, selectedPID,, selectedEvent,,, selectedPts]] = candidate.transport.cues;
assert.notEqual(foreignPID, selectedPID);
assert.equal(event, selectedEvent);
assert.equal(pts, selectedPts);
const [[badPacket]] = candidate.transport.cue_errors;
const picture = candidate.frames.findIndex(row => row[3] === pts);
const pair = pairs.findIndex(([, b]) => b === picture);
assert(pair > 0);
const [, packet, byte,, dts] = candidate.frames[picture];

require('./local-player.cjs')(async page => {
    const q = id => page.locator('#' + id);
    const cues = q('ts-cues');
    const textIs = (id, text) => page.waitForFunction(([id, text]) =>
        document.getElementById(id)?.textContent === text, [id, text]);
    const status = text => textIs('ts-status', text);
    const label = index => textIs('ts-label', `Pair ${index + 1} of ${pairs.length}`);
    const unavailable = cues.getByRole('button', {name: 'Cue and picture program evidence unavailable'});
    const jump = cues.getByRole('button', {
        name: `Go to picture ${picture} · Program ${candidate.program} · Exact PTS ${pts}`, exact: true,
    });

    await q('tab-streams').click();
    await q('ts-open').click();
    await q('ts-view').waitFor();
    const [chooser] = await Promise.all([page.waitForEvent('filechooser'), q('ts-choose').click()]);
    await chooser.setFiles(file('cue.json'));
    await status('Report only · Recordings unverified');
    await cues.locator('summary').click();
    await textIs('ts-cue-label', `1/2 · Event ${event}`);
    assert(await unavailable.isDisabled());
    await label(0);

    await q('ts-verify').locator('summary').click();
    await q('ts-a').setInputFiles(file('reference.ts'));
    // Hold the previous B digest while the operator selects the active B.
    await page.evaluate(size => {
        const digest = crypto.subtle.digest;
        crypto.subtle.digest = async function(algorithm, bytes) {
            if (bytes.byteLength !== size) return digest.call(this, algorithm, bytes);
            crypto.subtle.digest = digest;
            const hash = await digest.call(this, algorithm, bytes);
            await new Promise(resolve => { window.releasePreviousCueDigest = resolve; });
            return hash;
        };
    }, candidate.bytes);
    await q('ts-b').setInputFiles(file('previous.ts'));
    await page.waitForFunction(() => typeof window.releasePreviousCueDigest === 'function');
    await q('ts-b').setInputFiles(file('candidate.ts'));
    await status('Both recordings match the report digests.');
    await cues.getByRole('heading', {name: `B · PID ${foreignPID}`, exact: true}).waitFor();
    assert(await unavailable.isDisabled());
    assert.equal(await jump.count(), 0);
    await label(0);
    const nextRecord = cues.getByRole('button', {name: 'Next record on B', exact: true});
    await nextRecord.click();
    await cues.getByRole('heading', {name: `B · PID ${selectedPID}`, exact: true}).waitFor();
    await label(0);
    await jump.click();
    await label(pair);
    assert.equal(await q('ts-position').inputValue(), String(pair));
    const card = q('ts-deck-1');
    assert.equal(await card.getByRole('heading').innerText(), `B · Picture ${picture}`);
    assert.deepEqual(await card.locator('dd').allTextContents(),
        [candidate.program, candidate.pid, pts, packet, byte, pts, dts, 'Located'].map(String));

    await page.evaluate(async () => {
        window.releasePreviousCueDigest();
        delete window.releasePreviousCueDigest;
        await new Promise(resolve => setTimeout(resolve, 0));
    });
    assert.equal(await q('ts-status').innerText(), 'Both recordings match the report digests.');
    assert.equal(await q('ts-position').inputValue(), String(pair));
    assert(await jump.isEnabled());

    await q('ts-prev').click();
    await label(pair - 1);
    await nextRecord.click();
    await cues.getByRole('heading', {name: `B · PID ${foreignPID}`, exact: true}).waitFor();
    assert(await unavailable.isDisabled());
    assert.equal(await jump.count(), 0);
    assert.equal(await q('ts-position').inputValue(), String(pair - 1));
    await cues.getByRole('button', {name: 'Next cue', exact: true}).click();
    await textIs('ts-cue-label', '2/2 · Section error');
    await cues.getByText('CRC mismatch', {exact: true}).waitFor();
    await cues.getByText(`Packet ${badPacket}`, {exact: true}).waitFor();
    assert(await cues.getByRole('button', {name: 'Section error · no cue time', exact: true}).isDisabled());
    assert.equal(await jump.count(), 0);
    assert.equal(await q('ts-position').inputValue(), String(pair - 1));
    console.log('PASS saved transport report, program-scoped cue jump, CRC refusal and replaced B verification');

    const combined = JSON.parse(readFileSync(file('both-metadata.json'), 'utf8'));
    const seiPanel = q('ts-report-sei');
    const cueButtons = combined.decks.map((deck, side) => cues.locator('article').nth(side)
        .getByRole('button', {name: `Go to picture ${picture} · Program ${deck.program} · Exact PTS ${pts}`, exact: true}));
    const seiButtons = combined.decks.map((deck, side) => {
        const [id, packet, offset,, time] = deck.sei[0];
        return seiPanel.getByRole('button', {exact: true,
            name: `Go to ${'AB'[side]} picture ${id} · Packet ${packet} · Byte ${offset} · Exact PTS ${time}`});
    });
    await q('ts-file').setInputFiles(file('both-metadata.json'));
    await status('Report only · Recordings unverified');
    await q('ts-a').setInputFiles(file('metadata-a.ts'));
    await q('ts-b').setInputFiles(file('candidate.ts'));
    await status('Both recordings match the report digests.');
    await cues.locator('summary').click();
    // B's first reported cue belongs to another program. Select its valid record.
    await nextRecord.click();
    await cueButtons[0].waitFor();
    await cueButtons[1].waitFor();
    const staleB = await cueButtons[1].elementHandle();
    await q('ts-b').setInputFiles(file('previous.ts'));
    await status('Recording B does not match the report. Recording A matches the report digest.');
    await nextRecord.click();
    assert.equal(await cueButtons[1].count(), 0);
    assert(await cues.locator('article').nth(1).getByRole('button', {
        name: 'Cue and picture program evidence unavailable',
    }).isDisabled());
    const retained = await q('ts-position').inputValue();
    await staleB.evaluate(button => button.click());
    assert.equal(await q('ts-position').inputValue(), retained);
    await cueButtons[0].click();
    await label(pair);
    await q('ts-close').click();
    await q('tab-ts').click();
    await q('ts-tab-sei').click();
    await seiButtons[0].click();
    await label(0);
    assert.equal(await seiButtons[1].count(), 0);
    await q('ts-b').setInputFiles(file('candidate.ts'));
    await status('Both recordings match the report digests.');
    await q('ts-a').setInputFiles(file('metadata-a-replacement.ts'));
    await status('Recording A does not match the report. Recording B matches the report digest.');
    assert.equal(await cueButtons[0].count(), 0);
    await nextRecord.click();
    await cueButtons[1].click();
    await label(pair);
    await q('ts-close').click();
    await seiButtons[1].click();
    await label(0);
    assert.equal(await seiButtons[0].count(), 0);
    console.log('PASS current SCTE-35 and SEI navigation after replacing either report recording');

}, 'empty');
