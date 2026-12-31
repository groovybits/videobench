// Inspect the release's static page policy and report boundary without any network.
import {strict as assert} from 'node:assert';
import {readFileSync} from 'node:fs';
import {parseQualityReport, qualityCommand} from '../lab/videobench/quality.js';
const file = name => readFileSync(new URL('../lab/videobench/' + name, import.meta.url), 'utf8');
for (const [page, entry] of [['index.html', 'bench.js?v=studio1815'], ['tools.html', 'tools.js?v=studio1815']]) {
  const html = file(page);
  for (const rel of ['icon', 'apple-touch-icon']) {
    assert(html.split('\n').some(line => line.includes('rel="'+rel+'"') && line.includes('href="./studio-icon.png"')));
  }
  const policy = html.match(/http-equiv="Content-Security-Policy" content="([^"]+)"/g);
  assert.equal(policy.length, 1);
  const segments = policy[0].split('content="')[1].slice(0,-1).split(';').map(s => s.trim().split(/\s+/));
  const actual = Object.fromEntries(segments.map(([key,...values]) => [key, values]));
  assert.equal(segments.length, Object.keys(actual).length);
  const deny = ['default-src','connect-src','base-uri','form-action','frame-src','object-src'];
  assert.deepEqual(actual, {
    ...Object.fromEntries(deny.map(key => [key, ["'none'"]])),
    'script-src': ["'self'", "'wasm-unsafe-eval'"], 'style-src': ["'self'"],
    'worker-src': ["'self'"], 'img-src': ["'self'"], 'media-src': ['blob:']
  });
  assert.match(html, /name="referrer" content="no-referrer"/);
  assert.deepEqual([...html.matchAll(/<script[^>]* src="([^"]+)"/g)].map(m=>m[1]), ['./' + entry]);
  const schema=JSON.parse(html.match(/<script type="application\/ld\+json">(.+)<\/script>/)[1]);
  const title=html.match(/<title>([^<]+)<\/title>/)[1];
  assert.equal(schema.headline,title);
  assert.equal(schema.publisher.name,'Ensomnia Labs');
  assert(html.includes('Fueled by LLM AI 🧠'));
  assert(html.includes('Perception Studio'));
  assert.equal(schema.name, page === 'index.html' ? 'VideoBench' : 'VideoBench tools');
  assert(!/\bGSI\b|🇺🇸|\bLLM AI\b(?! 🧠)/.test(html.replace('href="./engine/GSI-NOTICE.txt"', '')));
  for(const [property,expected] of [['title',title],['description',schema.description],['image',schema.image.url]]) {
    for (const network of ['twitter','og'])
      assert(html.includes('"'+network+':'+property+'" content="'+expected+'"'));
  }
  if (page === 'index.html') assert(html.includes('./console.css?v=studio1815'));
  if (page === 'tools.html') {
    assert.doesNotMatch(html, /name="videobench-queue"/);
    assert.match(html, /href="\.\/tools\.css\?v=vision13"/);
  }
}
assert.match(file('bench.js'), /\bfrom\s+['"]\.\/result-store\.js\?v=studio186['"]/);
assert.match(file('bench.js'), /\bfrom\s+['"]\.\/console\.js\?v=studio1821['"]/);
assert.match(file('console.js'), /\bfrom\s+['"]\.\/audio-meter\.js\?v=studio182['"]/);
assert.match(file('bench.js'), /\bfrom\s+['"]\.\/gsi-browser\.js\?v=studio170['"]/);
assert.match(file('bench.js'), /\bfrom\s+['"]\.\/experiment\.js\?v=studio170['"]/);
for (const name of ['bench.js', 'local-choice.js', 'experiment.js', 'report-model.js', 'packet-finding.js', 'gsi-browser.js', 'engine/gsi-worker.js', 'engine/gsi-gpu.js', 'engine/gsi-inference.js', 'transport.js', 'transport-ai.js', 'transport-picture.js', 'text-worker.js', 'text-packets.js', 'teletext.js', 'caption-reader.js', 'tape-text.js', 'quick-encode.js', 'quick-score.js', 'engine/vmaf-wasm.js', 'engine/quality-worker.js', 'tools.js', 'queue.js', 'preview.js', 'audio-meter.js', 'cadence.js', 'console.js', 'ratings.js', 'filters.js', 'sync.js', 'example-reports.js','feed.js','quality.js','scopes.js','demo.js','engine/framealign.js','engine/worker.js','engine/capture-worker.js','engine/avc-clock.js','engine/avc-bounded.js']) {
  let source=file(name);
  if (name==='local-choice.js') {
    assert.match(source,/const key='videobench\.preferredOllamaTag';/);
    assert.match(source,/location\.protocol!=='http:' .*\['127\.0\.0\.1','localhost'\]\.includes\(location\.hostname\)/);
    assert.doesNotMatch(source,/\b(?:fetch|XMLHttpRequest|WebSocket|cookie)\b/);
    for (const op of ['removeItem(key)','setItem(key,tag)','getItem(key)']) {
      assert.ok(source.includes('localStorage.'+op));
      source=source.replace('localStorage.'+op,'');
    }
  }
  if (name==='gsi-browser.js') source=source.replace('indexedDB.databases()', '').replace('indexedDB.deleteDatabase(cacheName)', '');
  if (name==='engine/gsi-worker.js') {
    assert.match(source, /store\.put\(buffers,'tinybert'\)/);
    source=source.replace('indexedDB.open(cacheName,1)', '');
  }
  assert.doesNotMatch(source, /\b(?:localStorage|sessionStorage|indexedDB|sendBeacon|innerHTML|outerHTML|insertAdjacentHTML|eval)\b/, name);
}
const frames=Array.from({length:4096}, (_,frameNum)=>({frameNum,metrics:{vmaf:frameNum%100}}));
const data=JSON.stringify({frames});
for(let i=0;i<25;i++){
  const report=parseQualityReport(data);
  assert.equal(report.count,4096);
  assert.equal(report.rows[0].worst,0);
  assert.equal(report.rows[0].mean,frames.reduce((sum,f)=>sum+f.metrics.vmaf,0)/frames.length);
}
for (const bad of [true,undefined,{},[],null,'', ' '.repeat(16777217),
  JSON.stringify({frames:[...frames, {frameNum:4096,metrics:{vmaf:99}}]})]) {
  assert.throws(()=>parseQualityReport(bad));
}
const command=qualityCommand(new Set(['VMAF']));
assert.match(command, /framealign=file_recovery=1:regional_recovery=1:/);
assert.equal(command, qualityCommand(new Set(['VMAF','user input'])));
assert.equal(command.split('-protocol_whitelist file').length-1,2);
assert.match(command, /vmaf_v1\.0\.16_3d0h\.json/);
assert.match(command, /version=vmaf_v0\.6\.1neg/);
assert(!command.includes('user input'));
console.log('PASS player and tools policies, static storage and rendering checks, 25 × 4,096 report rows, command isolation.');

// Only the user-initiated comparison store can write device-local results.
const store=file('result-store.js');
assert.doesNotMatch(store,/\b(?:localStorage|sessionStorage|sendBeacon|fetch|XMLHttpRequest|WebSocket|innerHTML|outerHTML|insertAdjacentHTML|eval)\b/);
assert.match(store,/indexedDB.open/);
