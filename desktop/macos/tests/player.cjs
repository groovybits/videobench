// node desktop/macos/tests/player.cjs [--app PATH] [--require-clean] [A.mp4 B.mp4]
// Run test-server.py first for byte-level checks of the worker and WASM.
const assert = require('node:assert/strict');
const {execFileSync, spawn} = require('node:child_process');
const {once} = require('node:events');
const {mkdtempSync, rmSync} = require('node:fs');
const {tmpdir} = require('node:os');
const {join, resolve} = require('node:path');
const {createInterface} = require('node:readline');
const {parseArgs} = require('node:util');
const {webkit} = require('playwright');

function clips(dir) {
  return [14, 22].map(crf => {
    const file = join(dir, `crf-${crf}.mp4`);
    execFileSync('ffmpeg', ['-nostdin', '-loglevel', 'error', '-n',
      '-f', 'lavfi', '-i', 'testsrc2=size=640x360:rate=24:duration=4',
      '-f', 'lavfi', '-i', 'sine=frequency=440:sample_rate=48000:duration=4',
      '-c:v', 'libx264', '-threads', '1', '-crf', String(crf), '-pix_fmt', 'yuv420p',
      '-c:a', 'aac', '-movflags', '+faststart', file]);
    return file;
  });
}

async function main() {
  const {values, positionals} = parseArgs({allowPositionals: true, options: {
    app: {type: 'string', default: join(__dirname, '../build/VideoBench.app')},
    'require-clean': {type: 'boolean'},
  }});
  assert([0, 2].includes(positionals.length), 'Supply both same-clock MP4 paths or neither');
  const dir = mkdtempSync(join(tmpdir(), 'videobench-webkit-'));
  let server, browser;
  try {
    const [a, b] = positionals.length ? positionals.map(file => resolve(file)) : clips(dir);
    server = spawn(resolve(values.app, 'Contents/MacOS/VideoBench'), ['--serve-test'],
      {stdio: ['ignore', 'pipe', 'inherit']});
    await once(server, 'spawn');
    const lines = createInterface({input: server.stdout});
    const [url] = await once(lines, 'line', {signal: AbortSignal.timeout(10000)});
    lines.close();
    assert.match(url, /^http:\/\/127\.0\.0\.1:\d+\/[0-9a-f]{32}\/lab\/videobench\/index\.html$/);
    const base = new URL('../', url).href;
    browser = await webkit.launch({headless: true});
    const page = await browser.newPage({serviceWorkers: 'block', viewport: {width: 1440, height: 940}});
    const errors = [];
    page.on('pageerror', error => errors.push(error.message));
    await page.context().route('**/*', route => {
      const req = route.request();
      if (req.url().startsWith('blob:') || (req.method() === 'GET' && req.url().startsWith(base)))
        return route.continue();
      errors.push('Blocked an unexpected request');
      return route.abort();
    });
    const ready = () => page.locator('#show-tapes:enabled').waitFor({state:'attached',timeout: 70000});
    await page.goto(url);
    await ready();
    await require('../../../tests/ui/test-card.cjs')(page);
    await ready();
    assert.equal(await page.innerText('#count'), '23', await page.innerText('#status'));
    assert.equal(await page.textContent('#gaps'), 'A 10');
    console.log('PASS: bundled demo in WebKit, 23 pairs with the gap at A 10');

    await page.click('#clear');
    await page.locator('#download:disabled').waitFor({state: 'attached'});
    assert(await page.isChecked('#auto-preview'), 'Analyze on load should be on by default');
    await page.setInputFiles('#a', a);
    await page.setInputFiles('#b', b);
    // The previous report was cleared. Wait for the new pair list to be exportable.
    await page.locator('#download:enabled').waitFor({state: 'attached', timeout: 70000});
    await ready();
    const count = Number(await page.innerText('#count'));
    assert(count > 0, await page.innerText('#status'));
    console.log('Capture:', await page.textContent('#sampling-note'));
    await page.click('#tab-streams');
    console.log('Streams:', (await page.innerText('#streams-panel')).replace(/\s+/g, ' ').slice(0, 1100));
    await page.click('#tab-report');
    const [download] = await Promise.all([page.waitForEvent('download'), page.click('#download')]);
    assert.deepEqual(errors, []);
    execFileSync('python3', [join(__dirname, 'check-export.py'), await download.path(), a, b,
      ...(values['require-clean'] ? ['--require-clean'] : [])], {stdio: 'inherit'});
    if (!positionals.length) assert.equal(count, 96);
  } finally {
    server?.kill();
    try { await browser?.close(); }
    finally { rmSync(dir, {recursive: true, force: true}); }
  }
}

main().catch(error => { console.error(error); process.exitCode = 1; });
