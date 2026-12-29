// Reuse a single player tab. The separate tools tab sees synthetic reports only.
// Count lifetimes here rather than assuming GC or OS memory reclamation.
const assert = require('node:assert/strict');
const {execFileSync} = require('node:child_process');
const {readFileSync, copyFileSync, appendFileSync} = require('node:fs');
const run = require('./browser.cjs');
const checkVideosReleased = require('./videos-released.cjs');

run(async ({p, click, text, done, fixture, media, requests, openTools}) => {
  const source = (id, file) => p.locator('#' + id).setInputFiles(
    typeof file === 'string' ? fixture(file) : file);
  const pair = async (a, b) => { await source('a', a); await source('b', b); };
  const compare = async () => {
    await click('compare');
    await done();
    // The enabled demo button marks picture completion. A separate audio
    // scan still owns its source URL until both decks have finished.
    await p.waitForFunction(() => !document.querySelector('#report-sound').textContent.includes('Measuring audio'),
      null, {timeout:35000});
  };
  const play = () => p.locator('#play[aria-pressed=true]').waitFor();
  const state = () => p.evaluate(() => window.lifecycle());
  async function released() {
    const {activeURLs, activeWorkers, videos, audio} = await state();
    assert.deepEqual({activeURLs, activeWorkers, videos, audio},
      {activeURLs:0, activeWorkers:0, videos:1, audio:0});
    await checkVideosReleased(p);
  }
  async function cleared() {
    await released();
    assert.equal(await text('count'), '');
    assert.equal(await p.locator('.q-report').count(),0);
    assert(await p.locator('#compare').isDisabled());
    assert(await p.locator('#play').isDisabled());
    for (const id of ['a','b']) {
      assert.equal(await p.locator('#sound-'+id).getAttribute('aria-pressed'), 'false');
      assert.equal(await p.locator('#url-'+id).inputValue(), '');
      assert.equal(await p.locator('#'+id).inputValue(), '');
    }
  }

  await p.evaluate(() => {
    const urls = new Set(), workers = new Set(), sources = new Set();
    const create = URL.createObjectURL.bind(URL), revoke = URL.revokeObjectURL.bind(URL);
    let totalURLs=0, totalWorkers=0, peakURLs=0, peakWorkers=0, peakAudio=0;
    URL.createObjectURL = obj => {
      const id = create(obj);
      urls.add(id); totalURLs++; peakURLs = Math.max(peakURLs, urls.size);
      return id;
    };
    URL.revokeObjectURL = id => { urls.delete(id); revoke(id); };
    window.Worker = class extends Worker {
      constructor(...args) {
        super(...args);
        workers.add(this); totalWorkers++; peakWorkers = Math.max(peakWorkers, workers.size);
      }
      terminate() { workers.delete(this); super.terminate(); }
    };
    // Drop references as soon as the monitor releases its source.
    window.Audio = class extends Audio {
      play() {
        sources.add(this); peakAudio = Math.max(peakAudio, sources.size);
        return super.play();
      }
      load() {
        if (this.paused && !this.hasAttribute('src')) sources.delete(this);
        return super.load();
      }
    };
    window.lifecycle = () => ({
      activeURLs: urls.size, activeWorkers: workers.size, videos: document.querySelectorAll('video').length,
      audio: sources.size, totalURLs, totalWorkers, peakURLs, peakWorkers, peakAudio,
    });
  });

  await click('clear');
  for (let i = 0; i < 25; i++) {
    await require('./test-card.cjs')(p);
    await done();
    assert.equal(await text('count'), '23', await text('status'));
    await p.evaluate(() => {
      for (const key of ['prev', 'next', 'mode-delta', 'mode-wipe', 'jump']) {
        document.getElementById(key).click();
      }
    });
    await click('clear');
    await cleared();
  }
  console.log('25 demo, transport and clear cycles passed.');

  // Pause the worker GET before any response arrives, then cancel from the UI.
  const remote = media + 'sound-a.mp4';
  let signal, deadline;
  const blocked = new Promise(resolve => { signal = resolve; });
  const hold = route => signal(route);
  await p.context().route(remote, hold);
  await p.locator('#feed-a summary').click();
  await p.locator('#url-a').fill(remote);
  await click('load-a');
  const pending = await Promise.race([
    blocked,
    new Promise((_, reject) => {
      deadline = setTimeout(() => reject(new Error('Expected a synthetic clip request')), 5000);
    }),
  ]).finally(() => clearTimeout(deadline));
  try {
    assert.equal(pending.request().method(), 'GET');
    assert.equal((await state()).activeWorkers, 1);
    await click('stop'); await done();
    assert.match(await text('status'), /cancelled/i);
    await cleared();
  } finally {
    await pending.abort();
    await p.context().unroute(remote, hold);
  }

  await pair('a.mp4', 'b.mp4');
  for (let i = 0; i < 10; i++) {
    await click('compare');
    await p.waitForFunction(() => document.querySelector('#decoding video')?.currentTime > 0);
    await click('stop'); await done();
    assert.match(await text('status'), /cancelled/i);
    assert(await p.locator('#compare').isEnabled());
    await released();
  }
  console.log('Cancelled one in-flight URL worker and ten active decodes.');

  const invalid = (name, buffer) => ({name, mimeType:'video/mp4', buffer});
  for (const size of [0]) {
    await source('a', invalid('size.mp4', Buffer.alloc(size)));
    assert(await p.locator('#compare').isEnabled());
    assert.match(await text('status'), /Both decks unchanged.*nonempty video/);
    await released();
  }
  for (const file of [
    invalid('playlist.mp4', Buffer.from('#EXTM3U\nhttps://invalid.example.org/video.mp4')),
    invalid('truncated.mp4', readFileSync(fixture('a.mp4')).subarray(0, 32)),
    'wide.mp4',
  ]) {
    await source('a', file);
    await compare();
    assert.equal(await text('count'), '');
    assert.match(await text('status'), /local MP4|decode|4K UHD|duration|aspect|container|invalid/i);
    await released();
  }
  await source('a', 'portrait.webm');
  await compare();
  assert.match(await text('status'),/aspect/);
  assert.equal(await text('quality'),'—');
  assert(await p.locator('#play').isEnabled());
  await released();
  console.log('Rejected empty, malformed or oversized clips. Different aspect ratios stay playable.');

  // Keep the player intact during imports, including a late read following reset.
  const tools = await openTools('quality-panel');
  const panel = tools.locator('#quality-panel');
  const report = panel.locator('.q-report');
  const quality = panel.locator('input[type=file]');
  const submit = (name, buffer) => quality.setInputFiles({name, buffer, mimeType:'application/json'});
  const clearReport = () => panel.getByRole('button',{name:'Clear report'}).click();
  const stub = Buffer.from(JSON.stringify({
    frames:Array.from({length:2048}, (_,frameNum)=>({frameNum, metrics:{vmaf:80}})),
  }));
  await submit('limit.json', stub);
  await report.getByText(/2048 pairs/).waitFor();
  await source('a', 'a.mp4');
  assert.equal(await p.locator('.q-report').count(),0);
  assert.match(await report.innerText(),/2048 pairs/);
  await clearReport();
  assert.equal(await report.innerText(), '');
  await tools.evaluate(() => {
    const original = File.prototype.text;
    File.prototype.text = function () {
      File.prototype.text = original;
      const file = this;
      return new Promise(resolve => {
        window.resumeReport = async () => resolve(await original.call(file));
      });
    };
  });
  await submit('slow.json', stub);
  await tools.waitForFunction(() => !!window.resumeReport);
  await source('b', 'sound-b.mp4');
  await clearReport();
  await tools.evaluate(() => window.resumeReport());
  assert.equal(await report.innerText(), '');
  assert.equal(await panel.locator('.q-status').innerText(), '');
  for (const [name, buffer] of [
    ['wrong.txt', stub], ['empty.json', Buffer.alloc(0)], ['invalid.json', Buffer.from('{"frames":false}')],
    ['huge.json', Buffer.alloc(4 * 1024 * 1024 + 1)],
  ]) {
    await submit(name, buffer);
    const expected = name === 'invalid.json' ? /Could not read/ : /Choose a JSON/;
    await panel.locator('.q-status').getByText(expected).waitFor();
    assert.equal(await report.innerText(), '');
  }
  await tools.close();
  await p.bringToFront();
  await released();
  console.log('Report limits and stale import handling passed.');

  for (let i = 0; i < 3; i++) {
    await pair('sound-a.mp4','sound-b.mp4');
    await compare();
    assert.equal(await text('count'), '47', await text('status'));
    await p.locator('#speed').selectOption('0.5');
    const beforeSwitching = (await state()).totalURLs;
    await click('sound-a'); await click('play'); await play();
    await p.waitForFunction(() => window.lifecycle().audio === 1);
    await p.evaluate(() => {
      for (let j=0; j<40; j++) document.getElementById(j%2 ? 'sound-a' : 'sound-b').click();
    });
    await play();
    const switched = await state();
    assert.equal(switched.audio, 1);
    assert.equal(switched.totalURLs - beforeSwitching, 2, 'Reuse one sound URL per deck');
    assert.equal(switched.activeURLs, 2);
    await click('eject-b');
    await cleared();
    await click('clear');
    await cleared();
  }
  console.log('Three H.264 comparisons, 120 speaker switches and playback ejections passed.');

  execFileSync('ffmpeg', ['-nostdin','-loglevel','error','-n','-f','lavfi','-i',
    'testsrc2=size=320x180:rate=60:duration=4','-vf','scale=1920:1080:flags=neighbor',
    '-an','-c:v','libx264','-preset','ultrafast','-crf','28','-threads','2','-pix_fmt','yuv420p',
    fixture('limit.mp4')]);
  // Exercise two independent decodes, even on the identical picture timeline.
  copyFileSync(fixture('limit.mp4'), fixture('limit-b.mp4'));
  appendFileSync(fixture('limit-b.mp4'), Buffer.from([0,0,0,8,102,114,101,101]));
  await pair('limit.mp4', 'limit-b.mp4');
  await compare();
  const n = Number(await text('count'));
  const presented = await Promise.all(['a','b'].map(async side =>
    Number((await text('unpaired-'+side)).match(/of (\d+) unpaired/)?.[1])));
  assert(n > 0 && presented.every(total => n <= total && total <= 240), await text('status'));
  if (presented.some(k => k < 240)) assert.match(await text('status'), /skipped|uncaptured/i);
  await click('tab-report');
  const [download] = await Promise.all([p.waitForEvent('download'), click('download')]);
  const rows = readFileSync(await download.path(), 'utf8').trim().split('\n').slice(1);
  assert.equal(rows.length, n);
  assert.doesNotMatch(await text('sampling-note'), /Identical files/);
  // Same pictures in both decks. A missed presentation can change the sample
  // index but no accepted pair should connect two different source times.
  for (const row of rows) {
    const [, , timeA, timeB] = row.split(',');
    assert.equal(timeA, timeB, 'Wrong source time on a self-comparison: ' + row);
  }
  console.log('4 s 1080p60 self-comparison. Presented', presented, 'paired', n, 'of 240.');
  await p.waitForFunction(() => window.lifecycle().activeURLs === 0);
  await click('clear'); await cleared();
  const stats = await state();
  assert.equal(stats.peakURLs, 2);
  assert.equal(stats.peakWorkers, 1);
  assert.equal(stats.peakAudio, 1);
  assert.deepEqual(requests, []);
  console.log('Lifecycle counters after cleanup', stats);
});
