// SPDX-License-Identifier: LGPL-2.1-or-later
const assert = require('node:assert/strict');
const {execFileSync} = require('node:child_process');
const {readFileSync} = require('node:fs');

require('./local-player.cjs')(async (page, fixture) => {
    const q = id => page.locator('#' + id);
    const card = name => q('local-tapes').locator('article').filter({hasText: name});
    const title = 'Portable encode pair';
    execFileSync('ffmpeg', ['-nostdin', '-v', 'error', '-n', '-i', fixture('b.mp4'),
        '-i', fixture('sound-a.mp4'), '-map', '0:v', '-map', '1:a', '-c', 'copy', fixture('aac-copy.mp4')]);
    const clips = ['sound-a.mp4', 'b.mp4', 'aac-copy.mp4'].map(name =>
        ({name, mimeType: 'video/mp4', buffer: readFileSync(fixture(name))}));
    // Seed an archived pair so this test exercises persistence independently of WebCodecs.
    await page.evaluate(async ({title, clips}) => {
        const {packTapeSet, saveTapeMedia} = await import('./result-store.js');
        const [a, other, b] = clips.map(c => new File([Uint8Array.from(atob(c.bytes), ch => ch.charCodeAt(0))],
            c.name, {type: c.mimeType}));
        const media = {a, b, other};
        const card = {id: crypto.randomUUID(), created: Date.now(), title, originalFiles: true,
            decks: 'ab', a: '0.125', b: '0.5', span: '1', report: null};
        card.run = {format: 'groovy-webcodecs/1', version: '2.2.0', active: 1, sourceBytes: a.size,
            tracks: [other, b].map((file, i) => ({cue: ['0.25', '0.5'][i], targetKbps: [750, 1500][i],
                codec: 'avc1.64001e', width: 640, height: 360, frames: 47, bytes: file.size,
                copiedAudio: i === 1, report: null}))};
        packTapeSet(card, media, [a, other, b].map((file, i) => ({file, id: i + 1,
            role: i ? 'encode' : 'source', parent: i ? 1 : null})));
        await saveTapeMedia(card, media);
    }, {title, clips: clips.map(({buffer, ...clip}) => ({...clip, bytes: buffer.toString('base64')}))});

    await q('show-tapes').click();
    const [download] = await Promise.all([page.waitForEvent('download'),
        card(title).getByRole('button', {name: 'Save recipe', exact: true}).click()]);
    const recipe = {name: 'recipe.json', mimeType: 'application/json', buffer: readFileSync(await download.path())};
    await page.reload();
    await q('options-open').click();
    await q('auto-preview').uncheck();
    await q('options-close').click();
    await q('show-tapes').click();
    await q('tape-relink').setInputFiles([recipe, clips[2], clips[0], clips[1]]);
    await q('tape-window').waitFor({state: 'hidden', timeout: 15000});
    const picker = q('tape-take-b');
    assert.deepEqual(await picker.locator('option').evaluateAll(options => options.map(o => o.value)), ['', '1', '2', '3']);
    for (const [id, name, cue] of [['3', 'aac-copy.mp4', '0.5'], ['2', 'b.mp4', '0.25'], ['3', 'aac-copy.mp4', '0.5']]) {
        if (await picker.inputValue() !== id) await picker.selectOption(id);
        assert.equal(await q('name-a').textContent(), 'sound-a.mp4');
        assert.equal(await q('name-b').textContent(), name);
        assert.equal(await q('start-a').inputValue(), '0.125');
        assert.equal(await q('start-b').inputValue(), cue);
        assert(await q('tape-review').isHidden());
    }

    await q('show-tapes').click();
    const restored = 'Relinked encodes';
    await q('tape-title').fill(restored);
    await q('save-pair').click();
    await card(restored).getByText(/B1 · 750 kb\/s target · 640 × 360 · avc1\.64001e · Video only.*Start 0\.25 s · No saved comparison/).waitFor();
    await card(restored).getByText(/B2 selected · 1500 kb\/s target · 640 × 360 · avc1\.64001e · Original AAC.*Start 0\.5 s · No saved comparison/).waitFor();
    console.log('PASS explicit B take recall and portable encode settings');
});
