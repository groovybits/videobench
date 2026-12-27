// Use a fresh, generated video from the local media lab. Do not open user files.
const assert = require('node:assert/strict');
const {execFileSync} = require('node:child_process');
const {join} = require('node:path');
const {readFileSync} = require('node:fs');
require('./local-player.cjs')(async (page, fixture) => {
    const out = fixture('codec');
    const details = JSON.parse(execFileSync('python3', ['-B', 'tools/media_lab/bench.py',
        'video', '--encoder', 'libsvtav1', '--decoder', 'libdav1d', '--container', 'webm',
        '--preview', '--out', out], {timeout: 90000, encoding: 'utf8'}));
    assert.equal(details.status, 'passed');
    const q = id => page.locator('#' + id);
    await q('options-open').click();
    for (const id of ['auto-vmaf','auto-preview','auto-audio','auto-mux','auto-ai']) {
        await q(id).uncheck();
        await q(id).dispatchEvent('change');
    }
    await q('options-close').click();
    async function play(name) {
        const path = join(out, name);
        const original = readFileSync(path);
        await q('a').setInputFiles(path);
        await page.waitForFunction(() => !document.querySelector('#play-a').disabled, null, {timeout:5000});
        await q('play-a').click();
        await page.waitForFunction(() => {
            const v = document.querySelector('#originals video');
            return v && !v.paused && !v.ended && v.readyState >= 2 && v.currentTime > 0.08;
        }, null, {timeout:5000});
        await q('play-a').click();
        const result = await page.locator('#originals video').evaluate(v => {
            const c = document.createElement('canvas');
            c.width=32; c.height=18;
            const ctx=c.getContext('2d');
            ctx.drawImage(v,0,0,32,18);
            const data=ctx.getImageData(0,0,32,18).data.filter((_,i)=>i%4!==3);
            return {paused:v.paused, time:v.currentTime, range:Math.max(...data)-Math.min(...data)};
        });
        assert(result.paused && result.time>0 && result.range>80);
        assert.deepEqual(readFileSync(path),original);
        console.log('PASS Play A, advancing clock, pause and picture', name, result);
        await q('eject-a').click();
    }
    await play('preview.mp4');
    const available = await page.evaluate(()=>document.createElement('video').canPlayType('video/webm; codecs="av01.0.00M.08"'));
    if (available) await play('encoded.webm');
    else console.log('AV1 WebM direct playback not advertised. Only the H.264 preview was tested.');
}, 'empty');
