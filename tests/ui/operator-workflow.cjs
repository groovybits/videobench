// SPDX-License-Identifier: LGPL-2.1-or-later
// Run with local Chromium, WebCodecs, and FFmpeg (libx264 and AAC).
const assert = require('node:assert/strict');
const {execFileSync} = require('node:child_process');
const {readFileSync} = require('node:fs');
const {quick} = require('./encoder-panels.cjs');

const ffmpeg = (...args) => execFileSync('ffmpeg', ['-nostdin', '-v', 'error', ...args]);
const audio = path => ffmpeg('-i', path, '-map', '0:a:0', '-f', 's16le', 'pipe:1');

require('./local-player.cjs')(async (page, file) => {
    const q = id => page.locator('#' + id);
    const click = id => q(id).click();
    const source = file('operator-source.mp4');
    const replacement = file('operator-replacement.mp4');
    ffmpeg('-n', '-f', 'lavfi', '-i', 'testsrc2=size=640x360:rate=30:duration=2',
        '-f', 'lavfi', '-i', 'sine=frequency=530:sample_rate=48000:duration=2',
        '-vf', 'setparams=range=tv:color_primaries=bt709:color_trc=bt709:colorspace=bt709',
        '-c:v', 'libx264', '-threads:v', '1', '-pix_fmt', 'yuv420p', '-c:a', 'aac', source);
    ffmpeg('-n', '-i', source, '-c:v', 'libx264', '-threads:v', '1', '-crf', '32',
        '-c:a', 'copy', replacement);

    async function download(button) {
        const [download] = await Promise.all([page.waitForEvent('download'), button.click()]);
        const path = await download.path();
        return {name: download.suggestedFilename(), path, bytes: readFileSync(path)};
    }

    async function checkOriginal(side, name, bytes) {
        await q('format-' + side).filter({hasText: '30 fps'}).click();
        const info = page.getByRole('dialog', {name: new RegExp('Tape ' + side.toUpperCase())});
        await info.getByText('Complete clip · All tracks.', {exact: true}).waitFor();
        const copy = await download(info.getByRole('button', {name: 'Download', exact: true}));
        assert.equal(copy.name, name);
        assert(copy.bytes.equals(bytes), `Stream info on ${side.toUpperCase()} returned different bytes`);
        await info.getByRole('button', {name: 'Done', exact: true}).click();
    }

    async function compare() {
        await click('compare');
        await q('results').waitFor({timeout: 30000});
        assert(Number(await q('count').textContent()) > 0, 'Expected matched pictures');
    }

    await click('options-open');
    for (const option of ['preview', 'audio', 'ai', 'mux']) await q('auto-' + option).uncheck();
    assert(!await q('auto-vmaf').isChecked());
    await click('options-close');

    await q('a').setInputFiles(source);
    await click('play-a');
    await page.waitForFunction(() => {
        const video = document.querySelector('#originals video');
        return video && !video.paused && video.currentTime > 0.1;
    });
    await q('play-a[aria-pressed=true]').click();
    assert.equal(await q('play-a').getAttribute('aria-pressed'), 'false');

    await click('encoder-open');
    await quick(page);
    const encoder = q('encoder-view');
    await encoder.getByRole('button', {name: /Balanced/}).click();
    await q('encoder-preflight[data-state=ready]').waitFor({timeout: 30000});
    assert.equal(await q('encoder-from').inputValue(), 'a');
    assert.equal(await q('encoder-to').inputValue(), 'b');
    assert(await q('encoder-copy-audio').isChecked());
    await click('encoder-run');
    const save = encoder.getByRole('button', {name: 'Save MP4', exact: true});
    await save.waitFor({timeout: 30000}).catch(async error => {
        throw Error(await q('encoder-status').innerText(), {cause: error});
    });
    const encoded = await download(save);
    const original = readFileSync(source);
    assert(!encoded.bytes.equals(original), 'Expected a new encode on B');
    const samples = audio(source);
    assert(samples.some(byte => byte !== 0) && audio(encoded.path).equals(samples), 'Expected copied AAC');
    await click('encoder-close');

    await checkOriginal('a', 'operator-source.mp4', original);
    await checkOriginal('b', encoded.name, encoded.bytes);
    await compare();
    if (await q('offer-add').isVisible()) await click('offer-add');
    else if (await q('vmaf-strip').isHidden()) {
        await click('tab-vmaf');
        await click('vmaf-inspect');
        await click('vmaf-run');
        await click('vmaf-close');
    }
    await q('vmaf-strip:is([data-state=success],[data-state=error])').waitFor({timeout: 60000});
    assert.equal(await q('vmaf-strip').getAttribute('data-state'), 'success', await q('vmaf-state').textContent());
    assert.match(await q('quality-mean').textContent(), /^\d+\.\d{2}$/);

    const title = 'Operator workflow';
    const tape = q('local-tapes').locator('article').filter({hasText: title});
    await click('show-tapes');
    await q('tape-title').fill(title);
    await click('save-tape');
    await tape.waitFor();
    await click('close-tapes');
    await q('tape-window').waitFor({state: 'hidden'});

    const other = readFileSync(replacement);
    assert(!other.equals(encoded.bytes));
    await q('b').setInputFiles({name: encoded.name, mimeType: 'video/mp4', buffer: other});
    assert(await q('vmaf-strip').isHidden(), 'Unexpected score state: '+await q('vmaf-strip').innerText());
    assert.equal(await q('quality-mean').textContent(), '');
    await compare();
    assert(await q('vmaf-strip').isHidden(), 'Unexpected score state: '+await q('vmaf-strip').innerText());
    assert.equal(await q('quality-mean').textContent(), '', 'A same-name B must not inherit the prior score');
    await checkOriginal('b', encoded.name, other);

    await page.reload();
    await click('show-tapes');
    await tape.getByRole('button', {name: 'Load', exact: true}).click();
    await q('tape-window').waitFor({state: 'hidden'});
    await checkOriginal('a', 'operator-source.mp4', original);
    await checkOriginal('b', encoded.name, encoded.bytes);
    console.log('PASS playback, ENC A to B, exact original downloads, compare, score invalidation and tape recall');
}, 'empty');
