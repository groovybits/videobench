// Synthetic-only test. Use VIDEOBENCH_FIXTURE_CLOCK pointing to the matching
// ffmpeg-phalign/benchmark/experiments/beta7/clock.mjs. See browser.cjs.
// Never stage the reader or the adapter as part of the public player.
const assert = require('node:assert/strict');
const {readFileSync} = require('node:fs');
const {join} = require('node:path');
const {createHash} = require('node:crypto');
const {execFileSync} = require('node:child_process');
const run = require('./browser.cjs');
const {signature, identify} = require('./picture-oracle.cjs');
const sha = bytes => createHash('sha256').update(bytes).digest('hex');
const injectClock = process.env.VIDEOBENCH_INJECT_CLOCK==='1';
const correction = process.env.VIDEOBENCH_CORRECT_CLOCK;
if (correction) {
  assert(['ordinary','fallback'].includes(correction));
  assert(!injectClock, 'Run the restart and correction controls separately');
}
const ordinaryTiming = 'Using browser playback timing after direct capture failed.';

async function install(p) {
  const reader = readFileSync(process.env.VIDEOBENCH_FIXTURE_CLOCK);
  assert.equal(sha(reader),'ec95a622c576c4a9af4a35e37d8532186d3dcb0c3a5128ba1148d72915d71308');
  const url = new URL('./',p.url()).href;
  let js = readFileSync(join(__dirname,'../../lab/videobench/bench.js'),'utf8');
  function once(before,after) {
    assert.equal(js.split(before).length,2,'Capture adapter needs review at '+before);
    js=js.replace(before,()=>after);
  }
  // The trial is local to this page. Leave the existing playback branch intact.
  const capture = 'video.onloadedmetadata = () => {\n            try {\n                checkSize();';
  once(capture,capture.replace('= ()','= async ()'));
  // Playback can retry short clips at quarter speed, or switch to seek.
  // Keep the fallback on that deck for the rest of this job only.
  once('function capture(file,', 'class RetryFixturePlayback extends Error {}\nconst fallbackByJob = new WeakMap();\nfunction capture(file,');
  // Restart on a new video element. On the old element playback may have
  // already presented frame zero while the direct path was decoding.
  once('let clip = await read(.5);', `let clip;
                try { clip = await read(.5); }
                catch (e) {
                    if (!(e instanceof RetryFixturePlayback)) throw e;
                    check(signal);
                    clip = await read(.5);
                }`);
  once('let callbackMisses = 0;', 'const fallback = fallbackByJob.get(signal)?.has(side) ?? false;\n        let callbackMisses = 0;');
  once('mime, bytes:file.size, remote, seek, presented:', 'fallback, mime, bytes:file.size, remote, seek, presented:');
  const stamp = 'const timeUs = Math.round(meta.mediaTime * 1000000);';
  if (correction) {
    // Insert one provisional notification in just one side of each comparison.
    // Consume the callback it arms with the original browser event below.
    // Leave all original media times and all canvas pixels untouched.
    once('let provisionalUs;', 'let provisionalUs, counterOffset = 0;');
    once(stamp, `const testDeck = ${correction==='ordinary'?"window.trial.mode==='ordinary'":"fallback"};
                if (testDeck && !counterOffset && samples.length >= 8 && samples.length < 20 &&
                    pendingUs === undefined && provisionalUs === undefined && meta.presentedFrames === lastPresented + 1 &&
                    Math.abs(meta.mediaTime-video.currentTime) < .025) {
                    window.trial.simulated = true;
                    // Two missing counter values, one provisional event, then
                    // resume the browser stream with a net counter offset of 3.
                    counterOffset = 3;
                    frame(now,{...meta,mediaTime:meta.mediaTime+.1875,presentedFrames:lastPresented});
                    if (finished) return;
                    video.cancelVideoFrameCallback(callback);
                }
                if (counterOffset) meta = {...meta,presentedFrames:meta.presentedFrames+counterOffset};
                ` + stamp);
  }
  if (injectClock) {
    // Exercise the observed ahead-of-clock discontinuity with an actual
    // decoding element. Leave the fresh playback pass entirely untouched.
    once(stamp,`if (window.trial.mode==='fault' && rate===.5 && samples.length===8) {
                    window.trial.injected = samples.length;
                    meta = {...meta,mediaTime:video.currentTime+.25,presentedFrames:meta.presentedFrames+4};
                }
                `+stamp);
  }
  if (process.env.VIDEOBENCH_TRACE_CLOCK==='1') {
    once(stamp,stamp+`
                (window.trial.ticks??=[]).push([meta.presentedFrames,timeUs,
                    Math.round(video.currentTime*1e6),rate,samples.length,callbackMisses,video.paused]);`);
    const quality='const quality = seek ? null : video.getVideoPlaybackQuality?.();';
    once(quality,quality+`
            (window.trial.quality??=[]).push([quality?.totalVideoFrames,quality?.droppedVideoFrames,
                samples.length,skipped]);`);
  }
  // Record the selected capture separately from the accepted pair list.
  // Identical inputs can still have unmatched pictures in the aligner.
  const summary = 'result = {...summarize(sequences, pairs),reason,starts,metadata};';
  // Capture both the pixels seen immediately at a premature callback and
  // the committed preview. Never inform the player which image was expected.
  if (process.env.VIDEOBENCH_OBSERVE_EARLY==='1') {
    once('let presentationTimer, pendingUs;', 'let presentationTimer, pendingUs; const earlyCopies=new Map();');
    once('pendingUs = timeUs;', `ctx.drawImage(video, 0, 0, width, height);
                          earlyCopies.set(timeUs,ctx.getImageData(0,0,width,height));
                          pendingUs = timeUs;`);
    once('samples.push({timeUs, interrupted, image:', 'samples.push({timeUs, interrupted, prior:earlyCopies.get(timeUs), image:');
  }
  once(summary, `window.trial.corrections = metadata[0].clockCorrections;
            window.trial.rawMisses = metadata[0].callbackMisses;
            window.trial.interrupted = sequences[0].filter(s=>s.interrupted).length;
            window.trial.sigs = sequences[0].map(s=>(${signature.toString()})(s.image));
            window.trial.early = sequences[0].flatMap((s,i)=>s.prior?[[i,(${signature.toString()})(s.prior)]]:[]);
            window.trial.times = sequences[0].map(sample=>sample.timeUs);
            window.trial.repeats = [];
            for (let i=1; i<sequences[0].length; ++i) {
                const prev=sequences[0][i-1], cur=sequences[0][i];
                if (cur.image.data.every((value,n)=>value===prev.image.data[n]))
                    window.trial.repeats.push([prev.timeUs,cur.timeUs]);
            }
            `+summary);
  once('const sampling = [', "const sampling = [\n        result.metadata?.some(m => m?.fallback) ? "+JSON.stringify(ordinaryTiming)+" : '',");
  const playback = '                try {\n                    if (startUs) video.currentTime';
  once(playback, `                const t = window.trial;
                if (!fallback && !remote && !segment && !seek && /^fallback-(plain|multi)\\.mp4$/.test(file.name) && t.mode !== 'ordinary') {
                    t.attempts++;
                    try {
                        const track = await readTrack(file, signal);
                        // Pass a short packet to the reader on sample 31. Its 24-packet
                        // backpressure guarantees output has begun. Never mutate the
                        // original File used for the ordinary playback control.
                        const packets = { slice(...args) {
                            const part = file.slice(...args);
                            if (++t.reads % 31 !== 0) return part;
                            if (t.mode === 'recover' && t.reads === 31) return part.slice(0,part.size-1);
                            if (t.mode === 'fault') return part.slice(0,part.size-1);
                            if (t.mode !== 'cancel') return part;
                            return {arrayBuffer:() => new Promise((_,reject) => {
                                t.atGate = true;
                                signal.addEventListener('abort',()=>reject(signal.reason),{once:true});
                            })};
                        }};
                        const decode = () => decodeWindow(packets,track,startUs,limitUs,frame=>{
                            check(signal);
                            expectProgress();
                            paint(ctx,frame,track.turn);
                            const image = ctx.getImageData(0,0,width,height);
                            t.projected++;
                            return {timeUs:frame.timestamp,interrupted:false,image};
                        },signal);
                        // Discard all buffered images on a short read. Only try once
                        // more, with the same index and a fresh decoder. An abort,
                        // invalid index or unsupported track cannot start a retry.
                        let outcome;
                        try { outcome = await decode(); }
                        catch (e) {
                            if (finished || signal.aborted || e.message !== 'short packet') throw e;
                            t.discarded = t.projected;
                            if (t.committed || t.opened !== t.closed) throw Error('incomplete cleanup');
                            t.restarts++;
                            outcome = await decode();
                        }
                        const {result} = outcome;
                        if (finished) return;
                        check(signal);
                        checkSize(true);
                        if (result.length > capacity) throw Error('Fixture too large');
                        samples.push(...result);
                        t.committed = samples.length;
                        finish();
                        return;
                    } catch (error) {
                        if (finished || signal.aborted) { t.abandoned++; return; }
                        t.error = error.message;
                        if (!fallbackByJob.has(signal)) fallbackByJob.set(signal,new Set());
                        fallbackByJob.get(signal).add(side);
                        finish(new RetryFixturePlayback());
                        return;
                    }
                }
                t.onPlayback.push(samples.length);
` + playback);
  await p.addInitScript(()=>{
    const urls = new Set();
    const create = URL.createObjectURL, revoke = URL.revokeObjectURL;
    URL.createObjectURL = blob => {
      const value = create.call(URL,blob);
      urls.add(value);
      return value;
    };
    URL.revokeObjectURL = value => {urls.delete(value);revoke.call(URL,value);};
    window.liveURLs = () => urls.size;
    if (!window.VideoDecoder) return;
    const Native = window.VideoDecoder;
    window.VideoDecoder = class extends Native {
      constructor(config) {
        const t = window.trial;
        super({...config,output:frame=>{
          config.output(frame);
          t.frames++;
          if (frame.codedWidth === 0) t.released++;
        }});
        this.trial = t;
        t.opened++;
      }
      close() {
        super.close();
        if (this.state === 'closed') this.trial.closed++;
      }
    };
  });
  await p.route(url+'fixture-clock.js', route => route.fulfill({contentType:'text/javascript',body:reader}));
  const trackModule=process.env.VIDEOBENCH_MP4BOX ? '/packet-index.mjs' : './fixture-clock.js';
  await p.route(url+'bench.js?*', route => route.fulfill({
    contentType:'text/javascript', body:"import {readTrack} from '"+trackModule+"';\nimport {decodeWindow,paint} from './fixture-clock.js';\n"+js,
  }));
  p.on('requestfailed',r=>console.error('Request failed',new URL(r.url()).pathname,r.failure()?.errorText));
  await p.reload();
  await p.waitForFunction(()=>window.liveURLs && !document.querySelector('#demo').disabled);
}

run(async ({p, fixture, click, text, done, requests}) => {
  const plain = fixture('fallback-plain.mp4'), multi = fixture('fallback-multi.mp4');
  function generate(...args) {
    const target = args.pop();
    execFileSync('ffmpeg',['-nostdin','-loglevel','error','-n',...args,'-movflags','+faststart',target]);
  }
  generate('-f','lavfi','-i','testsrc2=size=192x108:rate=16','-frames:v','32','-an',
           '-c:v','libx264','-threads','1','-g','16','-bf','2','-sc_threshold','0',plain);
  generate('-i',plain,'-map','0:v','-map','0:v','-c','copy',multi);
  const pts = JSON.parse(execFileSync('ffprobe',['-loglevel','error','-select_streams','v:0',
    '-show_entries','frame=pts_time','-of','json',plain])).frames.map(f=>Math.round(+f.pts_time*1e6));
  assert.equal(pts.length,32);
  const hashes = execFileSync('ffmpeg',['-nostdin','-loglevel','error','-threads','1','-i',plain,
    '-map','0:v:0','-f','framemd5','-'],{encoding:'utf8'}).trim().split(/\r?\n/).filter(s=>!s.startsWith('#')).map(s=>s.split(',').pop().trim());
  assert.equal(new Set(hashes).size,pts.length,'Each generated source picture must differ');
  await install(p);
  console.log('Browser',p.context().browser().version());
  const differences = [];
  async function compare(mode, file) {
    if (file) {
      if (await p.locator('#clear').isEnabled()) await click('clear');
      for (const side of ['a','b']) await p.locator('#'+side).setInputFiles(file);
    }
    await p.evaluate(mode=>{window.trial={mode,attempts:0,reads:0,projected:0,restarts:0,discarded:0,committed:0,abandoned:0,
      opened:0,closed:0,frames:0,released:0,onPlayback:[]};},mode);
    await click('compare');
    if (mode==='cancel') {
      await p.waitForFunction(()=>window.trial.atGate);
      await click('stop');
    }
    await done();
    const status = await text('status');
    const t = await p.evaluate(()=>window.trial);
    if (t.sigs) {
      const count=t.sigs.length;
      // Fix the expected color conversion by renderer before classifying
      // any pictures. Never select a transform using the resulting scores.
      const webkitPlayback=process.platform==='darwin' && process.env.VIDEOBENCH_WEBKIT==='1' &&
        process.env.VIDEOBENCH_FIREFOX!=='1' && t.onPlayback.length>0;
      const {ids,maxRmse,minGap,ambiguous,sources}=identify(plain,
        [...t.sigs,...t.early.map(r=>r[1])],{webkitPlayback});
      assert.equal(sources,pts.length);
      const prior=ids.slice(0,count);
      for (const [k,[i]] of t.early.entries()) prior[i]=ids[count+k];
      const expected=t.times.map(us=>pts.indexOf(us));
      const correct=ids.slice(0,count).filter((id,i)=>id===expected[i]).length;
      const recovered=prior.filter((id,i)=>id!==expected[i] && ids[i]===expected[i]).length;
      const lost=prior.filter((id,i)=>id===expected[i] && ids[i]!==expected[i]).length;
      console.log('pixels',mode,file===multi?'multi':'plain',JSON.stringify({count,correct,
        early:t.early.length,recovered,lost,ambiguous,maxRmse,minGap,webkitPlayback}));
      if (correct!==count || lost) differences.push({mode,expected,prior,observed:ids.slice(0,count),lost});
      delete t.sigs; delete t.early;
    }
    console.log(mode, file===multi?'multi':'plain',JSON.stringify(t),status);
    assert.equal(t.attempts,Number(mode!=='ordinary'));
    const restart = ['recover','fault'].includes(mode), direct = ['recover','retry'].includes(mode);
    assert.equal(t.restarts,Number(restart));
    assert.equal(t.opened,restart?2:Number(['cancel','retry'].includes(mode)));
    if (restart) {
      assert(t.discarded>0 && t.discarded<pts.length);
      assert.equal(t.reads,mode==='recover'?31+pts.length:62);
    }
    assert.equal(t.opened,t.closed);
    assert.equal(t.frames,t.released);
    assert.equal(t.abandoned,Number(mode==='cancel'));
    assert.equal(t.committed,direct?pts.length:0);
    if (mode==='cancel'||direct) assert.deepEqual(t.onPlayback,[]);
    else {
      assert([1,2].includes(t.onPlayback.length));
      assert(t.onPlayback.every(prior=>prior===0),'No partially decoded pictures in a playback run');
    }
    assert.equal(t.error,mode==='unsupported'?'video tracks':mode==='fault'?'short packet':undefined);
    if (mode==='fault'||mode==='cancel') {
      assert(t.projected>t.discarded && t.projected-t.discarded<pts.length);
    }
    if (direct) assert.equal(t.projected-t.discarded,pts.length);
    assert.equal(await p.locator('#decoding video').count(),0);
    if (mode==='cancel') {
      assert.match(status,/Comparison cancelled/);
      assert.equal(await p.locator('#sampling-note').isVisible(),false);
      assert.equal(await p.locator('#download').isVisible(),false);
      assert(await p.isDisabled('#download'));
      assert.equal(await p.locator('#results').isVisible(),false);
      assert.equal(await text('count'),'');
      assert.equal(t.times,undefined);
      await clean();
      return;
    }
    if (!t.times) {
      differences.push({mode,layout:file===multi?'multi':'plain',noReport:status});
      assert.equal(await p.locator('#results').isVisible(),false);
      return null;
    }
    const warning = await text('sampling-note');
    assert(await p.locator('#sampling-note').isVisible(),status);
    assert.match(warning,/Identical files/);
    if (injectClock && mode==='fault') {
      assert.equal(t.injected,8);
      assert.deepEqual(t.onPlayback,[0,0]);
      assert.match(warning,/Rechecked from the start/);
    }
    assert.equal(warning.includes(ordinaryTiming),['unsupported','fault'].includes(mode));
    if (correction && (correction==='ordinary'?mode==='ordinary':['unsupported','fault'].includes(mode))) {
      assert(t.simulated && t.corrections>0 && t.rawMisses>=2, 'Raw counter gap must survive correction');
      assert.equal(t.interrupted,0);
      assert.match(warning,/Playback clock corrected/);
    }
    const [download] = await Promise.all([p.waitForEvent('download'),click('download')]);
    const csv = readFileSync(await download.path(),'utf8');
    const rows = csv.trimEnd().split(/\r?\n/).slice(1).map(line=>line.split(',').map(Number));
    console.log('pairs',rows.length,'CSV',sha(csv),'warning',warning);
    assert.equal(rows.length,+await text('count'));
    // Ordinary presentation scheduling can lose frames. Preserve evidence from
    // every case before failing the run, including cancellation and retry.
    const times = rows.map(r=>r[2]);
    if (t.repeats.length) differences.push({mode,repeats:t.repeats});
    if (JSON.stringify(t.times)!==JSON.stringify(pts)) differences.push({mode,capture:t.times});
    if (JSON.stringify(times)!==JSON.stringify(pts)) {
      differences.push({mode,layout:file===multi?'multi':'plain',actual:times,missing:pts.filter(t=>!times.includes(t))});
    }
    assert.equal(warning.includes('skipped or uncaptured'),rows.some(r=>r[8]||r[9]));
    // Two equally warned reports are byte-identical too. Detect that separately
    // on the full Firefox fixture, where playback reports 32 frames and no drops.
    if (process.env.VIDEOBENCH_FIREFOX==='1' && rows.some(r=>r[8]||r[9]))
      differences.push({mode,layout:file===multi?'multi':'plain',unexpectedCaptureWarning:true});
    for (const [i,row] of rows.entries()) {
      const n = row[0], stamp = t.times[n-1];
      assert.deepEqual(row.slice(0,7),[n,n,stamp,stamp,0,0,0]);
      if (i>0) assert(times[i]>times[i-1]);
      assert.deepEqual(row.slice(10),[0,0,0,1,0,0]);
    }
    return csv;
  }
  async function clean() {
    await p.waitForFunction(()=>window.liveURLs()===0 && !document.querySelector('video'));
    assert.deepEqual(requests,[]);
  }
  const baselineMulti = await compare('ordinary',multi);
  if (await compare('unsupported',multi)!==baselineMulti) differences.push('unsupported CSV differs from ordinary');
  const baselinePlain = await compare('ordinary',plain);
  if (await compare('fault',plain)!==baselinePlain) differences.push('fault CSV differs from ordinary');
  const recovered = await compare('recover',plain);
  await compare('cancel',plain);
  const fresh = await compare('retry'); // Keep both decks selected after cancellation.
  assert(recovered && fresh && recovered===fresh, 'Recovered CSV must match a clean direct run');
  console.log('PASS single restart and clean comparison CSV agree.');
  await click('clear');
  await clean();
  console.log('Clock and CSV differences',JSON.stringify(differences));
  assert.deepEqual(differences,[]);
  console.log('PASS: both fallback reports match ordinary controls, cancellation and retry clean.');
}, {packetWorker:Boolean(process.env.VIDEOBENCH_MP4BOX)});
