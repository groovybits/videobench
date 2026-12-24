// Hold a real Web Lock in another page on the static origin.
const assert = require('node:assert/strict');
const run = require('./browser.cjs');
run(async ({p, click, text, done, requests}) => {
  const other = await p.context().newPage();
  await other.goto(p.url());
  await other.locator('#show-tapes:enabled').waitFor({state:'attached'});
  await other.evaluate(() => new Promise(resolve => {
    navigator.locks.request('ensomnia-videobench-comparison', () =>
      new Promise(release => { window.releaseSlot = release; resolve(); }));
  }));
  await p.bringToFront();
  await require('./test-card.cjs')(p);
  const queued = p.locator('#placeholder').filter({hasText:'Queued'});
  await queued.waitFor();
  await click('stop');
  await done();
  assert.match(await text('status'), /cancelled/i);
  await require('./test-card.cjs')(p);
  await queued.waitFor();
  await other.evaluate(() => window.releaseSlot());
  await done();
  assert.equal(await text('count'), '23');
  await other.close();

  await p.goto(new URL('tools.html#setup',p.url()).href);
  assert(await p.locator('#setup[open]').isVisible());
  for (const width of [320, 390, 1400]) {
    await p.setViewportSize({width, height:840});
    for (const tool of ['Docker', 'Podman', 'Docker Compose', 'Podman Compose', 'Python']) {
      await p.selectOption('#runtime', {label:tool});
      await p.selectOption('#slots', '3');
      const command = await text('launch');
      assert.match(command, tool === 'Python' ? /--jobs 3/ : /VIDEOBENCH_JOBS=3/);
      assert(await p.evaluate(() => document.body.scrollWidth <= innerWidth + 1), tool);
    }
  }
  assert.deepEqual(requests, []);
  console.log('Static queue wait, cancellation, promotion and all five setup commands passed.');
});
