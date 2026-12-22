// Generated, local-only fragments. The Playwright route intercepts all requests.
const assert = require('node:assert/strict');
const {execFileSync} = require('node:child_process');
const {readFileSync,writeFileSync} = require('node:fs');
const {dirname} = require('node:path');
const run = require('./browser.cjs');

run(async ({p,click,text,done,fixture,media,requests})=>{
  const manifest = readFileSync(fixture('sample.m3u8'),'utf8');
  const routes = ['sample.m3u8','init.mp4','sample0.m4s'];
  async function load(file='sample.m3u8') {
    await click('clear');
    const prior=requests.length;
    await p.locator('#feed-a summary').click();
    await p.locator('#url-a').fill(media+file);
    await click('load-a');
    await done();
    assert.deepEqual(requests.slice(prior),file==='sample.m3u8'?routes:[file]);
  }
  await p.evaluate(()=>{
    window.events=[];
    const duration = Object.getOwnPropertyDescriptor(HTMLMediaElement.prototype,'duration');
    Object.defineProperty(HTMLVideoElement.prototype,'duration',{...duration,get(){
      if (window.forceUnknown) return Infinity;
      return duration.get.call(this);
    }});
    for (const name of ['durationchange','loadedmetadata','loadeddata','canplay','playing','ended']) {
      document.addEventListener(name, ({target:v})=>{
        if (v.closest?.('#decoding')) window.events.push([name,String(v.duration),v.currentTime,v.readyState]);
      },true);
    }
  });
  async function inspect() {
    const before=requests.length;
    await click('inspect');
    await done();
    assert.equal(requests.length,before,'no additional media requests');
    assert.equal(await p.locator('#decoding video').count(),0);
    return text('status');
  }
  async function rejected(pattern) {
    const status=await inspect();
    assert.match(status,pattern);
    assert.equal(await text('count'),'');
    assert(await p.locator('#results').isHidden());
    assert(await p.locator('#download').isDisabled());
    assert(await p.locator('#play').isDisabled());
    console.log('PASS rejected',status);
  }

  await load();
  const status = await inspect();
  const events = await p.evaluate(()=>window.events);
  console.log('HLS duration events',JSON.stringify(events));
  assert(await p.locator('#play').isEnabled(),status);
  assert.equal(await text('count'),'—');
  // Two seconds plus at most three frames of AAC and reordered-video preroll.
  const ended = events.filter(([name])=>name==='ended').map(([,duration])=>Number(duration));
  assert(ended.length>0 && ended.every(seconds => seconds>=2 && seconds<=2+3/24));
  await click('tab-streams');
  const summary = await text('streams-panel');
  assert.match(summary,/URL excerpt/);
  assert(ended.some(seconds => summary.includes(seconds.toFixed(3)+' s')),summary);
  assert.doesNotMatch(summary,/Infinity|NaN/);
  console.log('PASS real fragment',status);

  await p.evaluate(()=>{window.forceUnknown=true;});
  await rejected(/known, positive duration/);
  await load('sound-a.mp4');
  await p.evaluate(()=>{window.events=[];});
  await rejected(/known, positive duration/);
  assert(!(await p.evaluate(()=>window.events.some(([event])=>event==='playing'))),
    'A direct file cannot inherit HLS eligibility');
  await p.evaluate(()=>{window.forceUnknown=false;});

  // Keep the original two-second playlist, but replace its media with six seconds.
  execFileSync('ffmpeg',['-v','error','-nostdin','-y','-f','lavfi','-i','testsrc2=size=160x96:rate=12:duration=6',
    '-c:v','libx264','-threads','2','-pix_fmt','yuv420p','-preset','ultrafast','-g','120',
    '-f','hls','-hls_segment_type','fmp4','-hls_time','8','-hls_list_size','0','sample.m3u8'],
    {cwd:dirname(fixture('sample.m3u8'))});
  writeFileSync(fixture('sample.m3u8'),manifest);
  await load();
  await rejected(/four seconds or less|outside the supported range/);
  assert.deepEqual(requests,[...routes,'sound-a.mp4',...routes]);
  console.log('PASS unknown and overlong fragments cannot produce results. No retries from network.');
});
