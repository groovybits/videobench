// SPDX-License-Identifier: LGPL-2.1-or-later
const assert = require('node:assert/strict');
const {readFileSync} = require('node:fs');
const {join} = require('node:path');

const dir = process.argv[2];
assert(dir, 'Pass the fixture directory from tests/imported-avc/cue-report.mjs.');
const file = name => join(dir, name);
const {decks: [, candidate], pairs} = JSON.parse(readFileSync(file('sei.json'), 'utf8'));
const [[picture, markerPacket, markerByte,, pts]] = candidate.sei;
const pair = pairs.findIndex(([, b]) => b === picture);
assert.equal(pair, 0);
assert(pairs.length > 1);
const [, framePacket, frameByte,, dts] = candidate.frames[picture];

require('./local-player.cjs')(async page => {
    const q = id => page.locator('#' + id);
    const panel = q('ts-report-sei');
    const dialog = page.locator('#ts-view[open]');
    const jumps = panel.getByRole('button', {name: /^Go to B picture/});
    const jump = panel.getByRole('button', {exact: true,
        name: `Go to B picture ${picture} · Packet ${markerPacket} · Byte ${markerByte} · Exact PTS ${pts}`});
    const status = text => page.waitForFunction(expected =>
        document.getElementById('ts-status')?.textContent === expected, text);

    // Match both hosted pages even when the local test server allows same-origin requests.
    await page.evaluate(()=>{
        const policy=document.createElement('meta');
        policy.httpEquiv='Content-Security-Policy';
        policy.content="connect-src 'none'";
        document.head.append(policy);
    });
    await q('tab-ts').click();
    await q('ts-tab-sei').click();
    for (const [name, program, pid, verifiedLink] of [
        ['sei.json', 202, 512, true],
        ['sei-wrong-pid.json', 202, 256, false],
        ['sei-wrong-program.json', 101, 512, false],
    ]) {
        await q('ts-open-sei').click();
        await dialog.waitFor();
        const [chooser] = await Promise.all([page.waitForEvent('filechooser'), q('ts-choose').click()]);
        await chooser.setFiles(file(name));
        await status('Report only · Recordings unverified');
        await q('ts-close').click();
        await panel.getByRole('heading', {name: 'Separate report · Files unverified', exact: true}).waitFor();
        assert.equal(await jumps.count(), 0);

        await q('ts-open-sei').click();
        await q('ts-verify').locator('summary').click();
        await q('ts-a').setInputFiles(file('reference.ts'));
        await q('ts-b').setInputFiles(file('candidate.ts'));
        await status('Both recordings match the report digests.');
        await q('ts-next').click();
        assert.equal(await q('ts-position').inputValue(), '1');
        await q('ts-close').click();
        await panel.getByRole('heading', {name: 'Separate report · Files verified', exact: true}).waitFor();
        await panel.getByText(`Report B · Program ${program} · Video PID ${pid}`, {exact: true}).waitFor();
        if (verifiedLink) {
            await jump.click();
            await dialog.waitFor();
            await q('ts-sei').locator('summary').waitFor();
            assert(await q('ts-sei').evaluate(details => details.open && details.firstElementChild === document.activeElement));
            const card = q('ts-deck-1');
            assert.equal(await card.getByRole('heading').innerText(), `B · Picture ${picture}`);
            assert.deepEqual(await card.locator('dd').allTextContents(),
                [program, pid, pts, framePacket, frameByte, pts, dts, 'Located'].map(String));
        } else {
            assert.equal(await jumps.count(), 0);
            await q('ts-open-sei').click();
            await dialog.waitFor();
        }
        assert.equal(await q('ts-position').inputValue(), String(verifiedLink ? pair : 1));
        await q('ts-close').click();
    }
    console.log('PASS saved SEI report navigation and wrong PID/program refusal');

    const compare = panel.getByRole('button', {name: 'Compare verified CC1 changes', exact: true});
    for (const [name, available] of [
        ['sei-captions.json', true],
        ['sei-captions-wrong-pid.json', false],
        ['sei-captions-missing-change.json', false],
    ]) {
        await q('ts-open-sei').click();
        await dialog.waitFor();
        const [chooser] = await Promise.all([page.waitForEvent('filechooser'), q('ts-choose').click()]);
        await chooser.setFiles(file(name));
        await status('Report only · Recordings unverified');
        await q('ts-close').click();
        await panel.getByText('CC1 change comparison unavailable', {exact: true}).waitFor();
        assert.equal(await compare.count(), 0);

        await q('ts-open-sei').click();
        await q('ts-verify').locator('summary').click();
        await q('ts-a').setInputFiles(file('captions-a.ts'));
        await q('ts-b').setInputFiles(file('captions-b.ts'));
        await status('Both recordings match the report digests.');
        await q('ts-close').click();
        if (!available) {
            await panel.getByText('CC1 change comparison unavailable', {exact: true}).waitFor();
            assert.equal(await compare.count(), 0);
            continue;
        }
        await compare.click();
        await dialog.waitFor();
        const sei = q('ts-sei');
        await sei.getByRole('heading', {name: 'First verified CC1 changes'}).waitFor();
        await sei.getByText(/^A · Picture 46 · PTS \d+ · FIRST FLASH$/).waitFor();
        await sei.getByText(/^B · Picture 61 · PTS \d+ · FIRST FLASH$/).waitFor();
        assert.equal(await q('ts-position').inputValue(), '46');
        await sei.getByRole('button', {name: 'Go to CC1 change on B'}).click();
        assert.equal(await q('ts-position').inputValue(), '61');
        await q('ts-close').click();
    }
    console.log('PASS CC1 change comparison navigation and missing evidence refusal');
}, 'empty');
