// SPDX-License-Identifier: LGPL-2.1-or-later
// node tests/ui/transport-smoke.cjs [--fixtures-only]
const assert = require('node:assert/strict');
const {execFileSync} = require('node:child_process');
const {existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync} = require('node:fs');
const {tmpdir} = require('node:os');
const {join} = require('node:path');

async function smoke(page, dir) {
    const q = id => page.locator('#' + id);
    const file = name => join(dir, name);
    const report = name => JSON.parse(readFileSync(file(name), 'utf8'));
    const cue = report('cue.json');
    const captions = report('sei-captions.json');
    const tab = async name => {
        await q('ts-tab-' + name).click();
        await q('ts-panel-' + name).waitFor();
        assert.equal(await q('ts-tab-' + name).getAttribute('aria-selected'), 'true');
    };
    const choose = async (button, name) => {
        const [picker] = await Promise.all([page.waitForEvent('filechooser'), q(button).click()]);
        await picker.setFiles(file(name));
    };
    const status = text => page.waitForFunction(expected =>
        document.getElementById('ts-status').textContent === expected, text);
    const position = async index => assert.equal(await q('ts-position').inputValue(), String(index));
    const originals = ['reference.ts', 'candidate.ts'];
    const scanB = readFileSync(file(originals[1]));
    const [faultPacket, , faultPID] = cue.decks[1].transport.cue_errors[0];
    scanB[faultPacket * 188 + 1] |= 128; // Set TEI without changing the packet address.
    writeFileSync(file('scan-b.ts'), scanB);
    const fault = q('ts-scan-tr290').getByText(`Packet ${faultPacket} · PID ${faultPID} · TEI`, {exact: true});

    await q('tab-ts').click();
    await tab('overview');
    await choose('ts-pick-a', originals[0]);
    await tab('tr290');
    await q('ts-scan-tr290').getByRole('heading', {name: 'Deck A · Whole scan'}).waitFor();
    await tab('overview');
    await choose('ts-pick-b', 'scan-b.ts');
    await tab('tr290');
    await q('ts-scan-tr290').getByRole('heading', {name: 'Deck B · Whole scan'}).waitFor();
    for (const [i, side] of ['a', 'b'].entries()) {
        await tab('tr290');
        await q('ts-side-' + side).click();
        const {bytes, program, pid} = cue.decks[i];
        const deck = 'Deck ' + side.toUpperCase();
        const checks = q('ts-scan-tr290');
        await checks.getByRole('heading', {name: deck + ' · Whole scan'}).waitFor();
        await checks.getByText(`${bytes / 188} packets · 0–${bytes / 188 - 1} · 188 bytes each`).waitFor();
        for (const name of ['Continuity errors', 'PAT/PMT CRC errors', 'Malformed data'])
            await checks.getByText(name + ' · 0').waitFor();
        await checks.getByText('TEI flags · ' + i).waitFor();
        assert.equal(await fault.count(), i);

        await tab('overview');
        await q('ts-program').selectOption(String(program));
        await tab('scte35');
        const cues = q('ts-scan-scte35');
        await cues.getByRole('heading', {name: deck + ' · Program ' + program}).waitFor();
        await cues.getByText(i ? 'SCTE-35 · PID 500' : 'No registered SCTE-35 PID in the latest map.').waitFor();
        await cues.getByText('Cue events and section CRC unavailable for this scan.').waitFor();

        await tab('sei');
        const sei = q('ts-scan-sei');
        await sei.getByRole('heading', {name: deck + ' · Program ' + program}).waitFor();
        await sei.getByText('H.264 · PID ' + pid).waitFor();
        await sei.getByText(i ? 'Picture metadata unavailable for this scan.' : '24 AVC pictures inspected').waitFor();
    }

    async function openReport(kind, name, data) {
        await tab(kind);
        const panel = q('ts-report-' + kind);
        await q('ts-open-' + kind).click();
        await choose('ts-choose', name);
        await status('Report only · Recordings unverified');
        await q('ts-close').click();
        await panel.getByRole('heading', {name: 'Separate report · Files unverified'}).waitFor();
        for (const [i, {program, pid}] of data.decks.entries())
            await panel.getByText(`Report ${'AB'[i]} · Program ${program} · Video PID ${pid}`, {exact: true}).waitFor();
        await q('ts-open-' + kind).click();
        return panel;
    }
    async function verify(names) {
        const summary = q('ts-verify').locator('summary');
        if (!await q('ts-verify').evaluate(node => node.open)) await summary.click();
        await q('ts-a').setInputFiles(file(names[0]));
        await q('ts-b').setInputFiles(file(names[1]));
        await status('Both recordings match the report digests.');
    }

    const cuePanel = await openReport('scte35', 'cue.json', cue);
    const cueDetails = q('ts-cues');
    const unavailable = cueDetails.getByRole('button', {name: 'Cue and picture program evidence unavailable'});
    await unavailable.waitFor();
    assert(await unavailable.isDisabled());
    await verify(originals);
    assert(await unavailable.isDisabled()); // The first cue is on B's other program.
    await cueDetails.getByRole('button', {name: 'Next record on B'}).click();
    const candidate = cue.decks[1];
    const [, , , , event, , , pts] = candidate.transport.cues[1];
    const picture = candidate.frames.findIndex(row => row[3] === pts);
    const pair = cue.pairs.findIndex(([, b]) => b === picture);
    assert(pair > 0);
    await position(0);
    await cueDetails.getByRole('button', {
        name: `Go to picture ${picture} · Program ${candidate.program} · Exact PTS ${pts}`,
    }).click();
    await position(pair);
    const card = q('ts-deck-1');
    await card.getByRole('heading', {name: 'B · Picture ' + picture}).waitFor();
    const [, packet, byte, , dts] = candidate.frames[picture];
    assert.deepEqual(await card.locator('dd').allTextContents(),
        [candidate.program, candidate.pid, pts, packet, byte, pts, dts, 'Located'].map(String));
    await cueDetails.getByRole('button', {name: 'Next cue', exact: true}).click();
    assert(await cueDetails.getByRole('button', {name: 'Section error · no cue time'}).isDisabled());
    await position(pair);
    await q('ts-close').click();
    await cuePanel.getByRole('heading', {name: 'Separate report · Files verified'}).waitFor();
    await cuePanel.getByText('Event ' + event).first().waitFor();
    await cuePanel.getByText('CRC mismatch').waitFor();

    await tab('overview');
    await q('ts-program').selectOption('101');
    await tab('scte35');
    await q('ts-scan-scte35').getByText('SCTE-35 · PID 501').waitFor();
    assert.equal(await q('ts-scan-scte35').getByText('SCTE-35 · PID 500').count(), 0);
    await tab('sei');
    await q('ts-scan-sei').getByText('H.264 · PID 256').waitFor();
    assert.equal(await q('ts-scan-sei').getByText('H.264 · PID 512').count(), 0);
    await tab('tr290');
    await fault.waitFor();
    await q('ts-side-a').click();
    assert.equal(await fault.count(), 0);
    await q('ts-side-b').click();
    await fault.waitFor();
    await tab('scte35');
    await cuePanel.getByText('Report B · Program 202 · Video PID 512', {exact: true}).waitFor();
    await q('ts-open-scte35').click();
    await q('ts-prev').click();
    await position(pair - 1);
    await cueDetails.getByRole('button', {name: 'Previous cue', exact: true}).click();
    await cueDetails.getByRole('button', {name: 'Next record on B'}).click();
    await cueDetails.getByRole('button', {
        name: `Go to picture ${picture} · Program ${candidate.program} · Exact PTS ${pts}`,
    }).click();
    await position(pair);
    assert.deepEqual(await card.locator('dd').allTextContents(),
        [candidate.program, candidate.pid, pts, packet, byte, pts, dts, 'Located'].map(String));
    await q('ts-close').click();
    await tab('overview');
    await q('ts-program').selectOption(String(candidate.program));

    const seiPanel = await openReport('sei', 'sei-captions.json', captions);
    const compare = seiPanel.getByRole('button', {name: 'Compare verified CC1 changes'});
    assert.equal(await compare.count(), 0);
    await verify(['captions-a.ts', 'captions-b.ts']);
    await q('ts-close').click();
    await seiPanel.getByRole('heading', {name: 'Separate report · Files verified'}).waitFor();
    await compare.click();
    const sei = q('ts-sei');
    await sei.getByText(/^A · Picture 46 · PTS \d+ · FIRST FLASH$/).waitFor();
    await sei.getByText(/^B · Picture 61 · PTS \d+ · FIRST FLASH$/).waitFor();
    await position(46);
    await sei.getByRole('button', {name: 'Go to CC1 change on B'}).click();
    await position(61);
    await q('ts-clear').click();
    await q('ts-close').click();
    await seiPanel.waitFor({state: 'hidden'});
    await tab('scte35');
    await cuePanel.waitFor({state: 'hidden'});
    await q('ts-scan-scte35').getByRole('heading', {name: 'Deck B · Program 202'}).waitFor();
    console.log('PASS generated transport selection round trip, verified cue and caption navigation, and report reset');
}

async function run() {
    const scratch = mkdtempSync(join(tmpdir(), 'videobench-transport-smoke-'));
    const dir = join(scratch, 'generated');
    try {
        execFileSync(process.execPath, [join(__dirname, '../imported-avc/cue-report.mjs'), dir], {
            cwd: join(__dirname, '../..'), stdio: 'inherit',
        });
        if (!process.argv.includes('--fixtures-only')) await offlineSmoke(dir);
    } finally {
        rmSync(scratch, {recursive: true, force: true});
    }
}

async function offlineSmoke(dir) {
    const {chromium} = require('playwright');
    const browser = await chromium.launch({executablePath: process.env.CHROME_PATH,
        args: ['--disable-background-networking', '--host-resolver-rules=MAP * ~NOTFOUND']});
    try {
        const page = await browser.newPage({viewport: {width: 1400, height: 980}, serviceWorkers: 'block'});
        page.setDefaultTimeout(6500);
        const errors = [];
        page.on('pageerror', error => errors.push(error.message));
        const origin = 'http://127.0.0.1';
        const lab = join(__dirname, '../../lab');
        await page.route('**/*', route => {
            const url = new URL(route.request().url());
            const path = join(lab, url.pathname);
            if (url.origin === origin && route.request().method() === 'GET' &&
                url.pathname.startsWith('/videobench/') && /\.[a-z0-9]+$/i.test(url.pathname) && existsSync(path))
                return route.fulfill({path});
            return route.abort();
        });
        await page.goto(origin + '/videobench/index.html');
        await smoke(page, dir);
        assert.deepEqual(errors, []);
    } finally {
        await browser.close();
    }
}

run().catch(error => {
    console.error(error);
    process.exitCode = 1;
});
