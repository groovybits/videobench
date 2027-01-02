const assert = require('node:assert/strict');
const {execFileSync} = require('node:child_process');
const {rmSync} = require('node:fs');
const path = require('node:path');
const {chromium, webkit, firefox} = require('playwright');
const gecko = process.env.VIDEOBENCH_FIREFOX === '1';
const mobileWebKit = process.env.VIDEOBENCH_WEBKIT === '1';

const lab = path.resolve(__dirname, '../../lab');
const media = 'https://clips.example.org/';
const assets = ['assets/mark.svg', 'workshop-small.webp', 'touch-icon.png'];
const files = [
  'studio-icon.png',
  'studio.webp',
  'index.html', 'tools.html', 'tools.js', 'tools.css', 'bench.css', 'panels.css', 'quality.css', 'preview.css', 'console.css', 'cadence.css', 'filters.css', 'quality.js', 'bench.js', 'experiment.js', 'report-model.js', 'transport.js', 'transport-ai.js', 'transport-picture.js', 'quick-encode.js', 'quick-score.js', 'engine/vmaf-wasm.js', 'engine/quality-worker.js', 'engine/vmaf.wasm', 'engine/VMAF-NOTICE.txt', 'engine/vmaf-source.zip', 'queue.js', 'preview.js', 'audio-meter.js', 'cadence.js', 'console.js', 'ratings.js', 'result-store.js', 'filters.js', 'sync.js', 'example-reports.js',
  'demo-hardcuts-master.js', 'demo-hardcuts.js', 'signal-hardcuts.webp',
  'demo-cutburst-master.js', 'demo-cutburst.js', 'signal-cutburst.webp',
  'demo-dissolve-master.js', 'demo-dissolve.js', 'signal-dissolve.webp',
  'demo-dipblack-master.js', 'demo-dipblack.js', 'signal-dipblack.webp',
  'demo-spotlight-master.js', 'demo-spotlight.js', 'signal-spotlight.webp',
  'demo-pillar-master.js', 'demo-pillar.js', 'signal-pillar.webp',
  'demo-letterbox-master.js', 'demo-letterbox.js', 'signal-letterbox.webp',
  'demo-chroma-master.js', 'demo-chroma.js', 'signal-chroma.webp',
  'demo-highlights-master.js', 'demo-highlights.js', 'signal-highlights.webp',
  'demo-finegrid-master.js', 'demo-finegrid.js', 'signal-finegrid.webp',
  'demo-pan-master.js', 'demo-pan.js', 'signal-pan.webp',
  'demo-beacon-master.js', 'demo-beacon.js', 'signal-beacon.webp',
  'demo-audiosides-master.js', 'demo-audiosides.js', 'signal-audiosides.webp',
  'demo-dropout-master.js', 'demo-dropout.js', 'signal-dropout.webp',
  'demo-levelstep-master.js', 'demo-levelstep.js', 'signal-levelstep.webp',
  'demo-estuary-master.js', 'demo-estuary.js', 'signal-estuary.webp',
  'demo-nightdrive-master.js', 'demo-nightdrive.js', 'signal-nightdrive.webp',
  'demo-express-master.js', 'demo-express.js', 'signal-express.webp',
  'demo-lanterns-master.js', 'demo-lanterns.js', 'signal-lanterns.webp',
  'demo-orbit-master.js', 'demo-orbit.js', 'signal-orbit.webp',
  'demo-pulse-master.js', 'demo-pulse.js', 'signal-pulse.webp',
  'demo-river-master.js', 'demo-river.js', 'demo-avocets-master.js', 'demo-avocets.js',
  'signal-river.webp', 'signal-avocets.webp',
  'demo-lineart-master.js', 'demo-lineart.js', 'demo-shadows-master.js',
  'demo-shadows.js', 'demo-crawl-master.js', 'demo-crawl.js',
  'signal-lineart.webp', 'signal-shadows.webp', 'signal-crawl.webp',
  'demo.js', 'demo-master.js', 'demo-compressed.js', 'demo-gap.js', 'demo-sync.js', 'demo-scale.js', 'demo-spts.js', 'demo-mpts.js', 'demo-flash.js', 'demo-damaged.js', 'caption-flash.webp', 'caption-core.wasm', 'caption-reader.js', 'text-worker.js', 'text-packets.js', 'teletext.js', 'tape-text.js', 'demo-teletext.js', 'demo-caption-mpts.js', 'lab-card.webp', 'feed.js', 'scopes.js', 'engine/framealign.js', 'engine/worker.js', 'engine/avc-clock.js',
  'engine/decoder.wasm', 'engine/DECODER-NOTICE.txt', 'engine/decoder-source.zip', 'engine/framealign.wasm',
  'candle-web.js', 'candle-answers.js', 'candle-mac.js',
  'local-choice.js', 'candle-store.js', 'engine/transport-pcm.js', 'tape-order.js', 'tape-recipe.js',
  'capture-store.js', 'capture-parts.js', 'review-fragment-prefix.js', 'recover.js', 'first-clock.js',
  'packet-finding.js', 'gsi-browser.js', 'engine/gsi-inference.js', 'engine/gsi-gpu.js', 'engine/gsi-worker.js',
  'engine/gsi.wasm', 'engine/gsi-v1.bin', 'engine/GSI-NOTICE.txt',
];
const clips = ['sound-a.mp4', 'sound-b.mp4', 'sample.m3u8', 'init.mp4', 'sample0.m4s'];

async function run(test, options = {}) {
  const dir = execFileSync('sh', [path.join(__dirname, 'fixtures.sh'), options.reels ? 'empty' : ''], {
    encoding: 'utf8', stdio: ['ignore', 'pipe', 'inherit'],
  }).trimEnd();
  assert.match(path.basename(dir), /^videobench\.[a-zA-Z0-9]{8}$/);
  const fixture = name => path.join(dir, name);
  const errors = [], requests = [];
  let browser,server,meter;
  try {
    let base='https://bench.example.org/lab/';
    if (options.packetWorker) {
      const {once}=require('node:events');
      server=require('./packet-worker.cjs').startServer();
      const lines=require('node:readline').createInterface({input:server.stdout});
      const [address]=await once(lines,'line',{signal:AbortSignal.timeout(8000)});
      lines.close();
      assert.match(address,/^http:\/\/127\.0\.0\.1:\d+\/videobench\/$/);
      base=new URL('/',address).href;
    }
    if (options.audioMeter) {
      // Chromium loads AudioWorklet modules outside the page route handler.
      // Serve only this test processor on an ephemeral loopback port.
      assert(!server);
      meter=require('node:http').createServer((req,res)=>{
        if(req.method!=='GET'||req.url!=='/videobench/pcm-meter.js') {
          res.writeHead(404).end();return;
        }
        res.writeHead(200,{'Content-Type':'text/javascript','Cache-Control':'no-store'});
        res.end(options.audioMeter);
      });
      meter.listen(0,'127.0.0.1');
      await require('node:events').once(meter,'listening');
      base='http://127.0.0.1:'+meter.address().port+'/';
    }
    const bench=base+'videobench/';
    browser = gecko ? await firefox.launch() : mobileWebKit ? await webkit.launch() : await chromium.launch({
      executablePath: process.env.CHROME_PATH || undefined,
      args: ['--disable-background-networking', '--disable-extensions',
             ...(options.defaultGraphics ? [] : ['--disable-gpu']),
             '--mute-audio', '--host-resolver-rules=MAP * ~NOTFOUND'+(server||meter?', EXCLUDE 127.0.0.1':'')],
    });
    const context = await browser.newContext({
      viewport: mobileWebKit ? {width:390,height:844} : {width:1400,height:980},
      isMobile:mobileWebKit, hasTouch:mobileWebKit, serviceWorkers:'block',
    });
    // Playwright fulfills every allowed HTTP request from the checkout or fixtures.
    await context.route('**/*', route => {
      const req = route.request(), url = req.url();
      if (url.startsWith('blob:')) return route.continue();
      if (req.method() === 'GET' && !req.postData()) {
        if (server && url.startsWith(base) && (new URL(url).pathname==='/packet-index.mjs' ||
            require('./packet-worker.cjs').modules.has(new URL(url).pathname))) return route.continue();
        const file = url.startsWith(bench) && (url.slice(bench.length)
          .replace(/^(console\.js)\?v=studio1821$/, '$1')
          .replace(/^((?:bench|transport|transport-picture|scopes|quick-encode|quick-score|quality|tools|engine\/(?:quality-worker|capture-worker|avc-bounded|avc-clock|transport-output))\.js|console\.css)\?v=studio1815$/, '$1')
          .replace(/^((?:bench|console|transport|transport-picture|scopes|quick-encode|quick-score|quality|tools|engine\/quality-worker)\.js)\?v=studio1812$/, '$1')
          .replace(/^(engine\/avc-clock\.js)\?v=studio1811$/, '$1')
          .replace(/^((?:bench|console|tools)\.js|console\.css)\?v=studio1810$/, '$1')
          .replace(/^((?:bench|console|transport|transport-picture|scopes|quick-encode|tools)\.js|console\.css)\?v=studio188$/, '$1')
          .replace(/^((?:bench|console|transport|quality|tools|preview|scopes|ratings|sync)\.js|(?:bench|quality)\.css)\?v=studio187$/, '$1')
          .replace(/^((?:bench|result-store)\.js|console\.css)\?v=studio186$/, "$1")
          .replace(/^((?:bench|console|transport|tape-text)\.js|console\.css)\?v=studio185$/, '$1')
          .replace(/^((?:bench|tools|scopes|quick-encode|console)\.js|console\.css)\?v=studio184$/, '$1')
          .replace(/^((?:bench|tools|result-store)\.js|console\.css)\?v=studio183$/, '$1')
          .replace(/^((?:bench|tools|console|audio-meter)\.js|console\.css)\?v=studio182$/, '$1')
          .replace(/^((?:bench|tools|console|sync|preview|quick-encode)\.js|bench\.css)\?v=studio181$/, '$1')
          .replace(/^((?:bench|tools|result-store)\.js|console\.css)\?v=studio180$/, '$1')
          .replace(/^((?:bench|gsi-browser|tools|console|experiment)\.js|console\.css)\?v=studio170$/, '$1')
          .replace(/^((?:preview|sync|console)\.js|console\.css)\?v=studio0712$/, '$1')
          .replace(/^((?:transport|ratings|result-store)\.js)\?v=studio110$/, '$1')
          .replace(/^((?:bench|tape-text|quick-encode)\.js)\?v=studio0711$/, '$1')
          .replace(/^(scopes\.js)\?v=studio0713$/, '$1')
          .replace(/^((?:bench|preview|quality|quick-score|tools|sync|console|engine\/framealign|engine\/worker)\.js|engine\/framealign\.wasm)\?v=studio110$/, '$1')
          .replace(/^(quality\.js)\?v=studio0716$/, '$1')
          .replace(/^((?:bench|quality)\.js|console\.css)\?v=studio110deck$/, '$1')
          .replace(/^(console\.css)\?v=studio110$/, '$1')
          .replace(/^((?:bench|quick-encode|console)\.js|console\.css)\?v=studio112$/, '$1')
          .replace(/^(quick-encode\.js)\?v=(?:studio142|record1)$/, '$1')
          .replace(/^((?:bench|tools)\.js|console\.(?:js|css))\?v=studio14[1-5]$/, '$1')
          .replace(/^(quick-encode\.js)\?v=studio110$/, '$1')
          .replace(/^((?:bench|console|sync|preview|quality|quick-score|tools|cadence|engine\/framealign|engine\/worker)\.js|cadence\.css|engine\/framealign\.wasm)\?v=studio079$/, '$1')
          .replace(/^((?:bench|scopes)\.js|console\.css)\?v=studio078$/, '$1')
          .replace(/^((?:console|tape-text)\.js)\?v=studio077$/, '$1')
          .replace(/^((?:bench|scopes)\.js|console\.css)\?v=studio076$/, '$1')
          .replace(/^((?:transport|console|sync|preview)\.js)\?v=studio075$/, '$1')
          .replace(/^((?:quality|transport-picture|audio-meter|engine\/quality-worker|quick-score|quick-encode|tools|caption-reader|text-worker|text-packets|teletext|tape-text)\.js)\?v=studio074$/, '$1')
          .replace(/^((?:bench|preview|console|ratings|sync|transport|result-store|tools)\.js|console\.css)\?v=studio070$/, '$1')
          .replace(/^((?:bench|transport|demo-flash|demo-damaged|demo-teletext)\.js|console\.css)\?v=studio076$/, '$1')
          .replace(/^((?:bench|experiment|ratings|report-model)\.js|console\.css)\?v=studio0613$/, '$1')
          .replace(/^((?:bench|quality|transport|console|audio-meter|ratings|result-store|engine\/quality-worker|quick-score|preview|tools|sync|quick-encode)\.js|console\.css)\?v=studio0612$/, '$1')
          .replace(/^((?:bench|quality|tools|quick-encode|quick-score|engine\/quality-worker|report-model|experiment|ratings|gsi-browser)\.js|console\.css)\?v=studio069$/, '$1')
          .replace(/^((?:bench\.js|console\.css))\?v=studio0610$/, '$1')
          .replace(/^((?:bench|quality|ratings|scopes|result-store|tools|feed)\.js|console\.css)\?v=studio0611$/, '$1')
          .replace(/^((?:bench|scopes|quality|tools|result-store|quick-encode|quick-score|engine\/quality-worker|report-model|experiment|ratings|gsi-browser|console)\.js|console\.css)\?v=studio06[1234567]$/, '$1')
          .replace(/^((?:bench|quick-encode)\.js)\?v=studio0510$/, '$1')
          .replace(/^((?:scopes|report-model)\.js)\?v=studio058$/, '$1')
          .replace(/^((?:bench|quick-encode|transport|transport-picture)\.js)\?v=studio056$/, '$1')
          .replace(/^((?:report-model|gsi-browser)\.js)\?v=studio054$/, '$1')
          .replace(/^(result-store\.js|console\.css)\?v=studio052$/, '$1')
          .replace(/^((?:bench|tools|scopes|report-model|experiment|gsi-browser|ratings|quality|result-store|console)\.js|console\.css)\?v=studio05[01]$/, '$1')
          .replace(/^((?:quick-encode|engine\/quality-worker)\.js)\?v=studio033$/, '$1')
          .replace(/^(scopes\.js|console\.css)\?v=studio032$/, '$1')
          .replace(/^((?:bench|scopes|experiment|gsi-browser|report-model)\.js|console\.css)\?v=studio034$/, '$1')
          .replace(/^((?:bench|console|experiment|gsi-browser|report-model|engine\/quality-worker)\.js|console\.css)\?v=studio031$/, '$1')
          .replace(/^((?:bench|result-store)\.js|console\.css)\?v=studio024$/, '$1')
          .replace(/^((?:demo|experiment|gsi-browser|transport|transport-ai|packet-finding|report-model)\.js)\?v=studio023$/, '$1')
          .replace(/^((?:bench|experiment|console|transport|transport-picture|packet-finding|report-model)\.js|console\.css)\?v=evidence030$/, '$1')
          .replace(/^((?:bench|experiment|scopes|gsi-browser|engine\/gsi-(?:worker|inference|gpu))\.js|console\.css)\?v=gsi030$/, '$1')
          .replace(/^caption-core\.wasm\?v=[a-f0-9]{12}$/, 'caption-core.wasm')
          .replace(/^(engine\/(?:decoder|vmaf)\.wasm)\?v=phone132$/, '$1').replace(/^tools\.css\?v=vision13$/, 'tools.css').replace(/^((?:bench|experiment|report-model)\.js|console\.css)\?v=(?:audio020|ts133|share144|edit143|blind142|pair141)$/, '$1').replace(/^((?:bench|transport|transport-ai|transport-picture|quick-encode|quick-score|engine\/quality-worker|engine\/vmaf-wasm|engine\/avc-clock|tools|quality|queue|preview|demo|scopes|audio-meter|cadence|console|ratings|result-store|filters|sync|engine\/framealign|engine\/worker|example-reports)\.(?:js|css))\?v=(?:audio020|handoff153|share144|edit143|blind142|pair141|ts133|gap133|encode132|phone132|pid13|review13|markers132|recorded131|inputs12|signals125|scale123|mpts11|meter11|ts11tracks1|ts111|direct1|beta10-controls1|tape93|sound92|quality91|patch81|stable020|rc1|beta16|beta15|beta14|beta13|beta12|beta11|beta10|beta9|beta8|beta7|beta6|desk1|shelf1|counts1|tones1|console1|beta2(?:-vmaf321)?)$/, '$1') || 'index.html');
        const asset = url.startsWith(base) && url.slice(base.length);
        const clip = url.startsWith(media) && url.slice(media.length);
        if (file === 'index.html' && options.playbackLimit !== undefined) {
          assert(Number.isSafeInteger(options.playbackLimit));
          const raw = require('node:fs').readFileSync(path.join(lab,'videobench',file),'utf8');
          return route.fulfill({contentType:'text/html',body:raw.replace('data-playback-limit-seconds="0"',
            'data-playback-limit-seconds="'+options.playbackLimit+'"')});
        }
        if (files.includes(file)) return route.fulfill({path: path.join(lab, 'videobench', file),
          contentType: file.endsWith('.bin') ? 'application/octet-stream' : undefined});
        if (assets.includes(asset)) return route.fulfill({path: path.join(lab, asset)});
        if (clips.includes(clip) && !req.headers().cookie && !req.headers().referer) {
          requests.push(clip);
          return route.fulfill({
            path: fixture(clip),
            contentType: clip.endsWith('.m3u8') ? 'application/vnd.apple.mpegurl' : 'video/mp4',
            headers: {'access-control-allow-origin': '*'},
          });
        }
      }
      errors.push('Unexpected request ' + url);
      return route.abort();
    });

    async function page() {
      const tab = await context.newPage();
      tab.on('pageerror', error => errors.push(error.message));
      tab.on('console', entry => { if (entry.type() === 'error') errors.push(entry.text()); });
      tab.setDefaultTimeout(5000);
      return tab;
    }
    const p = await page();
    // Keep the running bench and its media isolated from report imports.
    async function openTools(section) {
      const tools = await page();
      const url = new URL('tools.html',p.url());
      url.hash = section;
      await tools.goto(url.href);
      await tools.locator('#'+section).waitFor();
      assert.equal(await tools.locator('#decoding, #originals, #demo').count(),0);
      return tools;
    }
    const click = async id => {
      if (id==='inspect-both' || id==='repeat-compare') await p.locator('#tab-report').click();
      await p.locator('#' + id).click();
    };
    const text = id => p.locator('#' + id).innerText();
    const done = () => p.waitForFunction(() => !document.querySelector('#show-tapes').disabled, null, {timeout: 70000});
    await p.goto(bench);
    assert.deepEqual(errors, [], "Startup requests and module imports must succeed");
    await done();
    assert.equal(await text('count'), '');
    assert.equal(await p.locator('.bay:visible').count(), 1);
    assert.equal(await p.locator('.selector [aria-selected=true]').getAttribute('id'),'tab-report');
    assert.equal(await p.locator('#quality-panel,#measurements-panel,#filters-panel,#setup').count(),0);
    assert(await p.locator('a[href*="tools.html"]').count() > 0,'Player links to the companion tools');
    // Existing clock, playback and graph checks use the 23-pair test card.
    // The reel suite starts from the empty bench and opens TapeDeck.
    if (!options.reels) {
      await require('./test-card.cjs')(p);
      await done();
      assert.equal(await text('count'), '23', await text('status'));
    }
    assert.deepEqual(requests, []);
    assert(await p.evaluate(() => !!document.createElement('video').canPlayType('video/mp4; codecs="avc1.42E01E, mp4a.40.2"')),
           'Set CHROME_PATH to a browser with H.264 and AAC support.');
    await test({p, click, text, done, fixture, media, requests, clips, openTools});
    assert.deepEqual(errors, []);
  } finally {
    meter?.close();
    server?.kill();
    try { await browser?.close(); }
    finally { rmSync(dir, {recursive: true, force: true}); }
  }
}

module.exports = (test, options) => run(test, options).catch(error => {
  console.error(error);
  process.exitCode = 1;
});
