// node tests/ui/finegrid-paired.cjs <loopback player URL>
const assert = require('node:assert/strict');
const { selectReel } = require('./test-card.cjs');
const { readFileSync } = require('node:fs');
const { join } = require('node:path');

async function regression(page) {
    const byId = id => page.locator('#' + id);
    const click = id => byId(id).click({timeout:5500});
    const text = id => byId(id).textContent();
    await page.locator('#show-tapes:enabled').waitFor({ timeout: 70000 });
    await selectReel(page, 'finegrid');

    await click('demo-run');
    await page.locator('#show-tapes:enabled').waitFor({ timeout: 90000 });
    console.log('loaded',await text('count'),await text('status'),await text('vmaf-feedback'));
    assert.equal(await text('name-a'), 'VideoBench-finegrid-master.mp4');
    assert.equal(await text('name-b'), 'VideoBench-finegrid.mp4');
    assert.equal(await text('count'), '120', await text('status'));
    assert.equal(await byId('timeline').getAttribute('max'), '120');
    assert(await byId('mode-wipe').isEnabled());
    await click('mode-wipe'); console.log('A/B selected');

    // Snapshot one render tick. Both MP4 video tracks have 1000 ticks/frame at 30000 Hz.
    async function check(mode, playing, expected) {
        const state = await page.evaluate(mode => {
            const el = id => document.getElementById(id);
            const label = id => el(id).textContent.replace(/\s+/g, ' ').trim();
            return {
                n: +el('timeline').value, position: label('position'),
                selected: el('mode-' + mode).getAttribute('aria-pressed'),
                playing: el('play').getAttribute('aria-pressed'),
                target: el('watch').dataset.target, wipe: !el('wipe').hidden,
                decks: ['a', 'b'].map(k => [label('clock-' + k), label('counter-' + k)])
            };
        }, mode);
        const n = state.n;
        assert(n >= 1 && n <= 120);
        if (expected !== undefined) assert.equal(n, expected);
        const seconds = ((n - 1) / 30).toFixed(3);
        assert.deepEqual(state, {
            n, position: 'Pair ' + n + ' / 120', selected: 'true',
            playing: String(playing), target: 'A+B', wipe: mode === 'wipe',
            decks: ['A', 'B'].map(k => [k + ' ' + n + ' · ' + seconds + ' s', '00:0' + seconds])
        });
        return n;
    }

    await check('wipe', false, 1);
    await click('next');
    await check('wipe', false, 2);
    await click('prev');
    await check('wipe', false, 1);
    for (const mode of ['wipe', 'delta']) {
        if (mode === 'delta') await click('mode-delta');
        const start = await check(mode, false);
        await click('play');
        await page.waitForFunction(n => +document.querySelector('#timeline').value >= n + 3,
            start, { timeout: 8000 });
        const advanced = await check(mode, true);
        assert(advanced >= start + 3);
        await click('play');
        assert(await check(mode, false) >= advanced);
    }

    async function score() {
        await page.locator('#vmaf-feedback:is([data-state=success],[data-state=error])')
            .waitFor({ state: 'attached', timeout: 40000 });
        assert.equal(await byId('vmaf-feedback').getAttribute('data-state'), 'success',
            await text('vmaf-state'));
        assert.match(await text('report-quality'), /VMAF · A 120\/120 · B 120\/120 scored/);
    }
    await score(); console.log("Verified report",await text("vmaf-state"));
    await click('tab-vmaf');
    await click('vmaf-inspect');
    console.log("retry options",await byId("vmaf-run").isVisible(), await byId('vmaf-run').isEnabled(),await text('vmaf-run'),await byId('vmaf-view').getAttribute('open'));
    await click('vmaf-run');
    await page.locator('#vmaf-feedback[data-state=busy]').waitFor({ state: 'attached' });
    await score(); console.log("Verified report",await text("vmaf-state"));
    assert.match(await text('vmaf-state'), /Both file digests match/);
    await click('vmaf-close');
    await click('tab-report');

    // Leave the new pair unanalyzed so a stale Fine Grid binding cannot be
    // hidden by completion of a second comparison.
    await click('options-open');
    await byId('auto-preview').uncheck();
    await click('options-close');
    const moduleText = readFileSync(join(__dirname, '../../lab/videobench/demo-compressed.js'), 'utf8');
    const buffer = Buffer.from(moduleText.match(/export default '([^']+)'/)[1], 'base64');
    await byId('b').setInputFiles({ name: 'VideoBench-compressed.mp4', mimeType: 'video/mp4', buffer });
    await byId('name-b').filter({ hasText: 'VideoBench-compressed.mp4' }).waitFor({ state: 'attached' });
    await page.locator('#compare:enabled').waitFor({ state: 'attached' });
    console.log('loaded',await text('count'),await text('status'),await text('vmaf-feedback'));
    assert.equal(await text('name-a'), 'VideoBench-finegrid-master.mp4');
    for (const mode of ['wipe', 'delta']) assert(await byId('mode-' + mode).isDisabled());
    assert(await byId('timeline').isDisabled());
    assert(await byId('next').isDisabled());
    assert(await byId('wipe').isHidden());
    assert.equal((await text('count')).trim(), '');
    for (const side of ['a', 'b']) {
        assert.equal(await text('counter-' + side), '--:--.---');
        assert.match(await text('clock-' + side), /^[AB]\s+—$/);
    }
    assert(await byId('report-quality').isHidden());
    assert.notEqual(await byId('vmaf-feedback').getAttribute('data-state'),'success');
    assert.doesNotMatch(await text('vmaf-state'), /120\/120|Test Tape frame order|Both file digests match/);
    await click('tab-vmaf');
    await click('vmaf-inspect');
    assert.equal(await text('vmaf-run'),'Run VMAF');
    assert(await byId('vmaf-csv').isHidden());
    assert(await byId('vmaf-json').isHidden());
}

async function main() {
    const url = new URL(process.argv[2]);
    assert(['http:', 'https:'].includes(url.protocol) && !url.username && !url.password &&
        ['127.0.0.1', 'localhost', '[::1]'].includes(url.hostname), 'Supply a loopback player URL');
    const { webkit, chromium } = require('playwright');
    for (const [engine, options] of [[webkit, {}], [chromium, { channel: 'chrome' }]]) {
        let browser;
        try {
            browser = await engine.launch(options);
            const page = await browser.newPage({ serviceWorkers: 'block' });
            await page.route('**/*', route => new URL(route.request().url()).origin === url.origin
                ? route.continue() : route.abort());
            page.on('pageerror',e=>console.error('PAGE',e.message));
            await page.goto(url.href);
            await regression(page);
            console.log(options.channel || engine.name(), 'Fine Grid passed');
        } catch (error) {
            console.error(options.channel || engine.name(), error);
            process.exitCode = 1;
        } finally {
            await browser?.close();
        }
    }
}
main().catch(error => { console.error(error); process.exitCode = 1; });
