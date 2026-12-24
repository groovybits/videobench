// Exercise the real home server with a browser and a competing local client.
const assert = require('node:assert/strict');
const {spawn} = require('node:child_process');
const {once} = require('node:events');
const path = require('node:path');
const {createInterface} = require('node:readline');
const {setTimeout: sleep} = require('node:timers/promises');
const {chromium} = require('playwright');

async function check(browser, jobs) {
  const server = spawn('python3', ['-B', 'tools/serve.py', '--port', '0', '--jobs', String(jobs)], {
    cwd: path.resolve(__dirname, '../..'), stdio: ['ignore', 'pipe', 'inherit'],
  });
  const lines = createInterface({input: server.stdout});
  const exited = once(server, 'close');
  let context;
  try {
    const [url] = await Promise.race([
      once(lines, 'line', {signal: AbortSignal.timeout(8000)}),
      exited.then(() => ['']),
    ]);
    assert.match(url, /^http:\/\/127\.0\.0\.1:\d+\/videobench\/$/, 'Expected local startup URL');
    const {origin} = new URL(url);
    async function post(action, ticket) {
      const headers = {Origin: origin, 'X-VideoBench': '1'};
      if (ticket) headers['X-Job'] = ticket;
      const response = await fetch(origin + '/_queue/' + action, {
        method: 'POST', headers, redirect: 'error', signal: AbortSignal.timeout(2000),
      });
      assert.equal(response.status, 200, action);
      return response.json();
    }
    async function counts(running, waiting) {
      const deadline = Date.now() + 3000;
      for (;;) {
        const state = await post('status');
        if (state.running === running && state.waiting === waiting) return;
        if (Date.now() >= deadline) assert.deepEqual([state.running, state.waiting], [running, waiting]);
        await sleep(50);
      }
    }
    const errors = [], calls = [];
    context = await browser.newContext({serviceWorkers:'block'});
    await context.route('**/*', route => {
      const req = route.request(), target = new URL(req.url());
      if (target.origin !== origin) {
        errors.push('Unexpected request to ' + target.origin);
        return route.abort();
      }
      if (target.pathname.startsWith('/_queue/')) {
        if (req.method() !== 'POST' || req.postData()) errors.push('Expected an empty POST');
        calls.push(target.pathname);
      }
      return route.continue();
    });
    const page = await context.newPage();
    page.setDefaultTimeout(8000);
    page.on('pageerror', error => errors.push(error.message));
    const held = await post('join');
    assert.equal(held.position, 0);
    assert.equal(held.limit, jobs);
    await page.goto(url);
    await require('../ui/test-card.cjs')(page);
    if (jobs === 1) {
      await page.locator('#placeholder').filter({hasText:'Queued'}).waitFor();
      await counts(1, 1);
      await page.locator('#stop').click();
      await page.locator('#show-tapes:enabled').waitFor({state:'attached'});
      await counts(1, 0);
      await post('release', held.ticket);
      await counts(0, 0);
      await require('../ui/test-card.cjs')(page);
    }
    await page.locator('#tab-report').click();
    await page.locator('#count').filter({hasText:/^23$/}).waitFor();
    await page.locator('#show-tapes:enabled').waitFor({state:'attached'});
    if (jobs === 2) {
      await counts(1, 0);
      assert.equal((await post('poll', held.ticket)).position, 0);
      await post('release', held.ticket);
    }
    await counts(0, 0);
    assert.equal(calls.filter(x => x === '/_queue/join').length, jobs === 1 ? 2 : 1);
    assert.deepEqual(errors, []);
    console.log('Home queue with', jobs, 'slot(s) passed. Demo matched 23 pairs and released its slot.');
  } finally {
    try { await context?.close(); }
    finally {
      lines.close();
      if (server.exitCode === null && server.signalCode === null) server.kill();
      await exited;
    }
  }
}

(async () => {
  const browser = await chromium.launch({
    executablePath: process.env.CHROME_PATH || undefined,
    args: ['--disable-background-networking', '--disable-extensions', '--mute-audio',
           '--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE 127.0.0.1'],
  });
  try {
    await check(browser, 1);
    await check(browser, 2);
  } finally { await browser.close(); }
})().catch(error => { console.error(error); process.exitCode = 1; });
