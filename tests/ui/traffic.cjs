#!/usr/bin/env node
'use strict';
// Run: node tests/ui/traffic.cjs > report.json (requires Playwright and Chromium).
// A new browser profile, normal HTTP cache, no request interception, no user clips.
// Read Chromium transactions rather than counting cache entries as downloads.
// This also includes nested requests from the short-lived analysis worker.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { chromium } = require('playwright');
const url = 'https://ensomnia.net/lab/videobench/';
const origin = new URL(url).origin;
const phases = ['load', 'first', 'second', 'reload'];

async function visit(log) {
  const chrome = '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome';
  const browser = await chromium.launch({
    executablePath: process.env.CHROME_PATH || (fs.existsSync(chrome) ? chrome : undefined),
    args: ['--disable-background-networking', '--disable-extensions', '--disable-gpu', '--mute-audio',
           '--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE ensomnia.net',
           '--log-net-log=' + log, '--net-log-capture-mode=Default']
  });
  try {
    const ctx = await browser.newContext({viewport: {width: 1400, height: 980}, serviceWorkers: 'block'});
    const p = await ctx.newPage();
    const seen = [];
    let phase;
    ctx.on('request', req => {
      if (req.url().startsWith('blob:')) return;
      const u = new URL(req.url());
      seen.push([phase, req.method(), u.origin === origin ? u.pathname : 'unexpected origin']);
    });
    async function ready() {
      await p.locator('#show-tapes:enabled').waitFor({state:'attached',timeout: 35000});
      // Include the queued favicon fetch and asynchronously created worker.
      await p.waitForTimeout(900);
      assert.ok(seen.every(([, method, file]) => method === 'GET' && file.startsWith('/lab/')));
      return p.locator('#count').innerText();
    }
    phase = 'load';
    await p.goto(url);
    await ready();
    assert.notEqual(await p.locator('meta[name="videobench-queue"]').getAttribute('content'), 'home');
    const counts = [];
    for (phase of ['first', 'second']) {
      await require('./test-card.cjs')(p);
      counts.push(await ready());
    }
    phase = 'reload';
    await p.reload();
    await ready();
    assert.deepEqual(counts, ['23', '23']);
    return {version: browser.version(), seen, counts};
  } finally {
    await browser.close(); // flush the log before reading
  }
}

function summarize(net, {version, seen, counts}) {
  const types = net.constants.logEventTypes;
  const pending = new Map();
  for (const [phase, method, file] of seen) {
    assert.equal(method, 'GET');
    if (!pending.has(file)) pending.set(file, []);
    pending.get(file).push(phase);
  }
  const requests = new Map();
  for (const {type, source, params} of net.events) {
    if (type === types.URL_REQUEST_START_JOB && params?.url?.startsWith(origin + '/')) {
      const u = new URL(params.url);
      assert.equal(params.method, 'GET');
      assert.ok(u.pathname.startsWith('/lab/'));
      const phase = pending.get(u.pathname)?.shift();
      assert.ok(phase, 'Untracked request ' + u.pathname);
      requests.set(source.id, {phase, file: u.pathname + u.search, status: 'cache'});
    }
    if (type !== types.HTTP_TRANSACTION_READ_RESPONSE_HEADERS || !requests.has(source.id)) continue;
    const row = requests.get(source.id);
    const [line, ...fields] = params.headers;
    const status = Number(line.split(' ')[1]);
    if (status === 103) continue;
    assert.ok(status === 200 || status === 304, 'Unexpected HTTP ' + status);
    const header = key => fields.find(h => h.toLowerCase().startsWith(key + ':'))?.split(/:\s+/).slice(1).join(': ');
    const body = status === 304 ? 0 : Number(header('content-length'));
    assert.ok(Number.isSafeInteger(body) && body >= 0, 'Missing Content-Length ' + row.file);
    Object.assign(row, {status, body, headerEstimate: Buffer.byteLength(params.headers.join('\r\n') + '\r\n\r\n'),
      cacheControl: header('cache-control') || null, encoding: header('content-encoding') || null,
      etag: !!header('etag'), modified: !!header('last-modified')});
  }
  assert.ok([...pending.values()].every(a => !a.length), 'Request count mismatch');
  const rows = [...requests.values()];
  const totals = {};
  for (const phase of phases) {
    const network = rows.filter(r => r.phase === phase && r.status !== 'cache');
    totals[phase] = {responses: network.length,
      revalidated: network.filter(r => r.status === 304).length,
      body: network.reduce((n, r) => n + r.body, 0),
      headerEstimate: network.reduce((n, r) => n + r.headerEstimate, 0)};
  }
  assert.ok(rows.some(r => r.phase === 'first' && r.file.includes('.wasm') && r.body > 0),
            'Missing first demo WASM response');
  return {url, chromium: version, matchedPairs: counts, totals,
    coldThroughFirstBody: totals.load.body + totals.first.body,
    method: 'Bytes for completed 200 responses by encoded Content-Length. Browser cache hits and 304s add zero body. Header estimates use normalized response lines, before HTTP/2 or HTTP/3 compression. No request, framing, transport or TLS overhead included.',
    requests: rows};
}

async function main() {
  const folder = fs.mkdtempSync(path.join(os.tmpdir(), 'videobench-traffic-'));
  const log = path.join(folder, 'net.json');
  try {
    const visitResult = await visit(log);
    const result = summarize(JSON.parse(fs.readFileSync(log, 'utf8')), visitResult);
    console.log(JSON.stringify(result, null, 2));
  } finally {
    if (fs.existsSync(log)) fs.unlinkSync(log);
    fs.rmdirSync(folder);
  }
}
if (require.main === module) main().catch(error => {console.error(error); process.exitCode = 1;});
module.exports = {summarize};
