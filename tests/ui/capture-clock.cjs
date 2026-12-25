// Real packet clocks and decoded RGBA pictures, deterministic presentation
// callbacks. Run with node tests/ui/capture-clock.cjs and FFmpeg on PATH.
const assert = require('node:assert/strict');
const {execFileSync} = require('node:child_process');
const {mkdtempSync,readFileSync,rmSync} = require('node:fs');
const {tmpdir} = require('node:os');
const {join} = require('node:path');
const {runInNewContext} = require('node:vm');

const source = readFileSync(join(__dirname,'../../lab/videobench/bench.js'),'utf8');
function section(from,to) {
  const start = source.indexOf(from), end = source.indexOf(to,start);
  assert(start >= 0 && end > start,from);
  return source.slice(start,end);
}
const code = [
  'const trustedPreview = false;',
  section('class ClipError','\n\n'),
  section('function check(signal)','function canvas('),
  section('function validSize(video','// Keep real timestamps.'),
  'capture'
].join('\n');

function ffmpeg(...args) {
  return execFileSync('ffmpeg',['-nostdin','-v','error',...args],{maxBuffer:2*1024*1024});
}
function probe(file) {
  // Intra only, so packet order and decoded picture order coincide.
  const {packets,streams:[stream]} = JSON.parse(execFileSync('ffprobe',[
    '-v','error','-select_streams','v:0','-show_entries',
    'packet=pts,duration:stream=duration_ts,time_base,width,height','-of','json',file
  ]));
  const [num,den] = stream.time_base.split('/').map(Number);
  const seconds = ticks => ticks*num/den;
  const raw = ffmpeg('-i',file,'-fps_mode','passthrough','-pix_fmt','rgba','-f','rawvideo','-');
  const bytes = stream.width*stream.height*4;
  assert.equal(raw.length,packets.length*bytes);
  const frames = packets.map(({pts,duration},i) => ({
    time:seconds(pts), span:seconds(duration), pixels:raw.subarray(i*bytes,(i+1)*bytes)
  }));
  return {file:new Blob([readFileSync(file)]),frames,duration:seconds(stream.duration_ts)};
}

const notes = runInNewContext(section('function captureNotes(', 'function present(')+'captureNotes');
async function replay({file,frames,duration},vfr,leap,loss,extra=0,total=frames.length+extra) {
  const omitted = loss==='end' ? frames.length-1 : loss ? 8 : -1;
  const interior = omitted===8;
  const noop = () => {};
  let callback, picture, counter = 0;
  const video = {
    duration,videoWidth:160,videoHeight:90,paused:false,
    requestVideoFrameCallback(fn) {callback = fn; return 1;},
    getVideoPlaybackQuality:() => ({totalVideoFrames:total,droppedVideoFrames:0}),
    play:async () => {}, pause:noop, remove:noop, removeAttribute:noop, load:noop
  };
  const capture = runInNewContext(code,{
    document:{createElement:() => video}, URL, performance, setTimeout, clearTimeout, clearInterval,
    $:() => ({valueAsNumber:NaN,append:noop}),show:noop,
    PREVIEW_PIXELS:160*90,DECK_PIXELS:32*1024*1024,OVERVIEW_LIMIT:16000,DECK_LIMIT:20000,IDLE_LIMIT:2500,
    canvas:() => ({drawImage:v => {picture=v.pixels;}, getImageData:() => ({data:picture})})
  });
  // Inspect a single capture pass so a later automatic retry can't mask a loss.
  const result = capture(file,'video/mp4','A',false,new AbortController().signal,undefined,false,noop);
  video.onloadedmetadata();
  function notify(mediaTime) {
    const next = callback;
    callback = undefined;
    next(100,{mediaTime,presentedFrames:++counter});
  }
  for (const [i,frame] of frames.entries()) {
    video.currentTime = frame.time;
    video.pixels = frame.pixels;
    if (leap && i === 3) {
      counter += 2;
      notify(frames[5].time); // Future PTS, followed by the real third step.
    }
    if (i === omitted) counter++; // A presented picture gets no callback.
    else notify(frame.time);
  }
  video.onended();
  const {samples,metadata,missed,skipped} = await result;
  const warning = !!loss || !!extra || (leap && vfr);
  const expected = frames.filter((_,i) => i !== omitted);
  assert.equal(skipped,warning);
  assert.equal(missed,warning);
  assert.equal(metadata.callbackMisses,(leap ? 2 : 0) + Number(interior));
  assert.equal(metadata.clockCorrections,Number(leap && !warning));
  assert.equal(samples.length,expected.length);
  const tail = loss==='end' && total<=expected.length;
  assert.equal(metadata.uncertainTail,tail);
  assert.equal(metadata.countMismatch,total>expected.length);
  const text=notes([metadata,null],[skipped,false],false);
  assert.equal(text.warning.includes('on A.'),warning);
  assert.equal(text.warning.includes('Check the originals'),warning);
  assert.equal(text.counts.includes('browser counted ' + total + ' frames'),total>expected.length);
  assert.equal(text.counts.includes('the final callback may be missing'),tail);
  if (loss || extra) assert(text.counts.includes(expected.length + ' samples retained'));
  if (loss==='end' || extra) {
    assert.equal(metadata.callbackMisses,0);
    assert(!text.counts.includes('missing from callbacks'));
    const shared=notes([metadata,metadata],[true,true],true);
    assert.equal(shared.counts,text.counts.replace('A ·','A and B ·'));
  }
  for (const [i,frame] of expected.entries()) {
    assert.equal(samples[i].timeUs,frame.time*1e6);
    assert(samples[i].image.data.equals(frame.pixels));
    assert.equal(samples[i].interrupted,(interior && i === 8) || (leap && warning && i === 3));
  }
}

async function test(dir) {
  const a = join(dir,'gap.mp4'), b = join(dir,'hold.mp4');
  const output = ['-c:v','libx264','-qp','0','-threads','1','-g','1','-bf','0','-fps_mode','passthrough'];
  // One genuine hole at 500 ms. The second encode fills it by holding
  // the preceding picture at a distinct PTS, not by shifting the tail.
  ffmpeg('-f','lavfi','-i','testsrc2=size=160x90:rate=16:duration=1',
    '-filter_complex',"[0:v]select='not(eq(n,8))',split=2[gap][src];[src]fps=16[hold]",
    '-map','[gap]',...output,a,'-map','[hold]',...output,b);
  const gap = probe(a), hold = probe(b);
  assert.equal(gap.duration,1);
  assert.equal(hold.duration,1);
  const grid = Array.from({length:16},(_,i) => i/16);
  assert.deepEqual(gap.frames.map(f => f.time),grid.filter(t => t !== .5));
  assert.equal(gap.frames[7].span,2/16);
  assert.deepEqual(hold.frames.map(f => f.time),grid);
  assert(hold.frames.every(f => f.span === 1/16));
  assert(hold.frames[7].pixels.equals(hold.frames[8].pixels));
  for (const [i,f] of gap.frames.entries()) {
    assert(f.pixels.equals(hold.frames[f.time*16].pixels));
    if (i) assert(!f.pixels.equals(gap.frames[i-1].pixels));
  }
  for (const fixture of [gap,hold]) for (const leap of [false,true]) for (const loss of [false,true])
    await replay(fixture,fixture === gap,leap,loss);
  for (const fixture of [gap,hold]) {
    // Both show a difference of one and no intervening counter gap.
    await replay(fixture,fixture === gap,false,'end');
    await replay(fixture,fixture === gap,false,false,1);
  }
  for (const fixture of [gap,hold]) {
    // Zero or stale quality totals at EOF cannot be trusted to expose the
    // last callback loss. A clean capture with the same total is still clean.
    for (const total of [0,fixture.frames.length-1]) {
      await replay(fixture,fixture===gap,false,'end',0,total);
      await replay(fixture,fixture===gap,false,false,0,total);
    }
  }
  console.log('PASS 20 captures. Preserved 15 VFR packet times and 16 CFR times including the hold. All 10 callback losses and 2 inflated totals flagged.');
}

const dir = mkdtempSync(join(tmpdir(),'videobench-clock-'));
test(dir).finally(() => rmSync(dir,{recursive:true,force:true})).catch(error => {
  console.error(error);
  process.exitCode = 1;
});
