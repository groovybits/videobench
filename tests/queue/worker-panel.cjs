// SPDX-License-Identifier: LGPL-2.1-or-later
// Exercise the local worker panel using only a generated one-second movie.
const assert = require('node:assert/strict');
const {execFileSync, spawn} = require('node:child_process');
const {once} = require('node:events');
const {mkdtempSync, writeFileSync, rmSync} = require('node:fs');
const {tmpdir} = require('node:os');
const {join, resolve} = require('node:path');
const {createInterface} = require('node:readline');
const {chromium, webkit} = require('playwright');

const root = resolve(__dirname, '../..');
const cli = (...args) => JSON.parse(execFileSync('python3', ['-IB', 'tools/variant-queue.py', ...args],
    {cwd:root, encoding:'utf8', timeout:20000}).trim().split('\n').at(-1));
async function test(dir, kind) {
    assert.ok(['chromium','webkit'].includes(kind));
    const queue = join(dir, kind);
    cli('init', queue, join(dir,'sample.mp4'), join(dir,'sweep.json'));
    const child = spawn('python3', ['-B','tools/serve.py','--port','0','--variant-queue',queue],
        {cwd:root,stdio:['ignore','pipe','inherit']});
    const lines = createInterface({input:child.stdout});
    const exited = once(child, 'close');
    let browser;
    try {
        const [url] = await Promise.race([once(lines, 'line', {signal:AbortSignal.timeout(8000)}),
            exited.then(() => [''])]);
        assert.match(url, /^http:\/\/127\.0\.0\.1:\d+\/videobench\/$/);
        const {origin} = new URL(url);
        const post = (path, headers, body) => fetch(origin + '/_variants/' + path, {method:'POST',
            headers:{'X-VideoBench':'1',Origin:origin,...headers},body,signal:AbortSignal.timeout(3000)});
        assert.equal((await post('cancel/VB01', {Origin:'null'})).status,403);
        assert.equal((await post('cancel/VB01', {'X-Variant-Attempt':'0'}, 'no')).status,400);
        assert.equal((await post('cancel/VB01')).status,400);
        assert.equal((await post('status?file=master.mp4')).status,404);
        assert.equal((await fetch(origin + '/variants/master.mp4')).status,404);
        assert.equal((await fetch(origin + '/_variants/status')).status,404);
        browser = kind === 'webkit' ? await webkit.launch() : await chromium.launch({
            executablePath:process.env.CHROME_PATH || undefined,
            args:['--disable-background-networking','--disable-extensions','--mute-audio'],
        });
        const context = await browser.newContext({viewport:{width:kind==='webkit'?330:1200,height:850}});
        await context.route('**/*', route => new URL(route.request().url()).origin === origin ?
            route.continue() : route.abort());
        const page = await context.newPage();
        const errors = [];
        page.on('pageerror', e => errors.push(e.message));
        page.setDefaultTimeout(5000);
        await page.goto(url);
        const link = page.locator('header a[href="/variants/"]');
        assert.equal(await link.count(),1);
        assert.equal(await link.getAttribute('href'),'/variants/');
        await page.goto(origin+'/variants/');
        await page.locator('#capabilities summary').click();
        assert.match(await page.locator('#avc').textContent(), /H\.264 · 4:2:0 8-bit/);
        assert.match(await page.locator('#audio').textContent(), /FFprobe found/);
        assert.match(await page.locator('#tested').textContent(), /MP4 test passed · libx264/);
        assert.match(await page.locator('#tested10').textContent(), /4:2:0 10-bit .*hevc_videotoolbox/);
        assert.doesNotMatch(await page.locator('#tested10').textContent(), /h264_videotoolbox/);
        assert.match(await page.locator('#av1').textContent(), /^AV1 · /);
        assert.match(await page.locator('article .spec').first().textContent(),
            /4:2:0 8-bit · Max GOP 48 · Max B-frames 0 · Video only/);
        assert.equal(await page.evaluate(()=>document.body.scrollWidth<=innerWidth),true);
        const originalSize = page.viewportSize();
        await page.setViewportSize({width:330,height:850});
        assert.equal(await page.evaluate(()=>document.body.scrollWidth<=innerWidth),true);
        await page.setViewportSize(originalSize);
        await page.getByRole('button',{name:'Cancel VB02'}).click();
        await page.getByText('Cancelled',{exact:true}).waitFor();
        await page.getByRole('button',{name:'Retry VB02'}).click();
        await page.getByText('Waiting to retry',{exact:true}).waitFor();
        assert.equal(await page.evaluate(()=>document.body.scrollWidth<=innerWidth),true);
        cli('worker',queue,'--name','local');
        await page.getByRole('button',{name:'Refresh'}).click();
        await page.getByText('2 / 2 done').waitFor();
        assert.equal(await page.locator('article .action:visible').count(),0);
        assert.equal(cli('status', queue, '--verify').verified, true);
        assert.deepEqual(errors,[]);
        console.log('PASS',kind,'local panel, origin checks, cancellation, retry, worker, verified completion');
    } finally {
        await browser?.close();
        lines.close();
        if (child.exitCode === null && child.signalCode === null) child.kill();
        await exited;
    }
}

(async () => {
    const dir = mkdtempSync(join(tmpdir(),'vb-panel-'));
    try {
        execFileSync('ffmpeg',['-v','error','-nostdin','-f','lavfi','-i','testsrc2=s=96x64:r=12:d=1',
            '-c:v','libx264','-threads','1','-n',join(dir,'sample.mp4')],{timeout:10000});
        writeFileSync(join(dir,'sweep.json'), JSON.stringify({schema:'videobench.sweep.v1',seconds:1,
            variants:[{crf:18,preset:'fast',max_gop:48,max_b_frames:0},{crf:26,preset:'fast'}]}));
        for (const kind of process.argv.slice(2).length ? process.argv.slice(2) : ['chromium']) {
            await test(dir,kind);
        }
    } finally { rmSync(dir,{recursive:true,force:true}); }
})().catch(error=>{console.error(error);process.exitCode=1;});
