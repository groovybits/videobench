// Run real selection, capture dispatch, resize, identity checks and cache policy
// against deterministic pictures. No native app or browser required.
const assert = require('node:assert/strict');
const {readFileSync} = require('node:fs');
const {join} = require('node:path');
const {runInNewContext,constants} = require('node:vm');
const {File} = require('node:buffer');
const filename = join(__dirname,'../../lab/videobench/bench.js');
const src = readFileSync(filename,'utf8');
function section(a,b) {
  const start = src.indexOf(a), end = src.indexOf(b,start);
  assert(start >= 0 && end > start,a);
  return src.slice(start,end);
}
const code = [
  section('function choose(side','\n}'),
  '}',
  section('class RetryPlayback','\n'),
  section('class ClipError','\n\n'),
  section('function check(signal)','function grid('),
  section('function sparse(','// The macOS shell'),
  section('const importedPacketClocks=', '\n'),
  section('const packetIndexes=', '\n'),
  section('let referenceSelection','async function tsPreview('),
  section('function playbackProxy(', 'function readings('),
  section('async function localClips(','// A canvas may ignore'),
  '({choose,localClips})'
].join('\n');
const file = (data='a',type='video/mp4') => new File([data],'same.mp4',{type,lastModified:42});
const noop = () => {};
function bench(mac=false) {
  const inputs = {'span-seconds':{valueAsNumber:NaN}, 'avc-control':{checked:false}, 'tape-review':{replaceChildren:noop}};
  const state = {loads:[], checks:[], headers:[], native:true, current:()=>true, widthB:2,
    tweak:noop, span:inputs['span-seconds'], preview:inputs['avc-control'], starts:{a:0,b:0}};
  const image = width => ({width,height:width,data:new Uint8ClampedArray(width*width*4)});
  function read(side,native) {
    state.loads.push(side);
    const startUs = state.starts[side];
    const clip = {startUs, durationUs:3000000, truncated:!!startUs, aspect:1,
      metadata:{analysisDuration:1,decoded:native?4:undefined},
      samples:[0,25000,50000,100000].map(dt => ({timeUs:startUs+dt,image:image(side==='a'?4:state.widthB)}))};
    state.tweak(clip,side);
    return clip;
  }
  const localFiles={};
  const {choose,localClips} = runInNewContext(code,{
    // Ordinary movie selections, with no Apple bridge, demo reel or saved review.
    nativeNotes:false, reelFiles:new WeakMap(), compareLamps:noop,
    savedPictureCheck:null, savedReviewPlayer:null, savedB:null, scoreOnlyB:null,
    tsReport:{summary:()=>null}, batch:null, savedPair:null,
    packetOnly:{}, recordings:{}, scoredScan:null, forgetVideo:noop,
    meter:{reset:noop}, isTransportPreview:()=>false,
    File, setTimeout, clearTimeout, AbortController, sides:['a','b'], files:{}, localFiles, EQUALITY_BYTES:256*1024*1024, fromURL:{}, OVERVIEW_LIMIT:16000,
    SEEK_STEP_US:100000, document:{hidden:false,addEventListener:noop,removeEventListener:noop}, trustedPreview:true,
    $:id => inputs[id] || {remove:noop,classList:{toggle:noop}}, feedState:{a:{input:{},box:{}},b:{input:{},box:{}}},
    display:noop,status:noop,selectLocal:(side,file)=>{localFiles[side]=file;}, desktop:mac?{}:null,
    readHeader:async (f,id)=>{state.headers.push(id);return 'video/mp4';},
    sameBytes:async (a,b)=>await a.text() === await b.text(),
    nativeRequest:async (signal,{op,side})=>{state.checks.push([op,side]);return state.current();},
    macClip:async side => state.native ? read(side,true) : null,
    capture:async (_f,_mime,id)=>read(id.toLowerCase(),false),
    canvas:w=>({putImageData:noop,drawImage:noop,getImageData:()=>image(w)})
  },{filename,importModuleDynamically:constants.USE_MAIN_CONTEXT_DEFAULT_LOADER});
  state.choose=choose;
  choose('a',file('a','')); // MIME correction must preserve original selection.
  choose('b',file('b'));
  state.run=async ({inspect=false,commit=true,controller=new AbortController(),demo=false}={})=>{
    const job={nativeJob:mac,background:mac,demo};
    const result=await localClips(controller.signal,state.starts,inspect,job);
    if (commit) job.commitReference?.();
    return result;
  };
  return state;
}
(async()=>{
  // The small test harness models a 1 KiB transport cap. File identity
  // remains available above it, without accepting an equal-size mismatch.
  const large=bench();
  const body='x'.repeat(2048);
  large.choose('a',file(body));
  large.choose('b',file(body));
  const shared=await large.run();
  assert(shared.identical && shared.sequences[0]===shared.sequences[1]);
  large.choose('b',file(body.slice(1)+'y'));
  assert.equal((await large.run()).identical,false);
  const b = bench();
  const cold = await b.run();
  assert.equal(cold.sequences[0][0].image.width,2);
  b.choose('b',file('c'));
  b.widthB=4;
  const warm=await b.run();
  assert.equal(warm.metadata[0].reused,true);
  assert.equal(warm.sequences[0][0].image.width,4,'A must survive B-dependent resizing');
  assert.equal(warm.identical,false);
  assert.deepEqual(b.loads,['a','b','b']);
  assert.deepEqual(b.headers,['A','B','A','B']);
  b.choose('b',file('a'));
  assert((await b.run()).identical);
  assert.equal(b.loads.length,3,'same bytes, reused A');
  b.starts.b=100;
  assert.equal((await b.run()).identical,false);
  assert.deepEqual(b.loads,['a','b','b','b']);
  b.starts.a=200;
  assert.equal((await b.run()).sequences[0][0].timeUs,200);
  b.span.valueAsNumber=1;
  assert(!(await b.run()).metadata[0].reused);
  assert((await b.run()).metadata[0].reused);
  assert(!(await b.run({inspect:true})).metadata[0].reused);
  b.choose('a',file('x'));
  assert(!(await b.run({inspect:true})).metadata[0].reused);
  b.choose('a',null);
  assert.equal((await b.run({inspect:true})).sequences[0].length,0);
  const sparse=bench();
  sparse.tweak=(c,s)=>{if(s==='b')c.seek=true;};
  assert.equal((await sparse.run()).sequences[0].length,2);
  sparse.tweak=noop;
  const dense=await sparse.run();
  assert(dense.metadata[0].reused);
  assert.deepEqual(dense.sequences[0].map(s=>s.timeUs),[0,25000,50000,100000],
    'Never cache thinning chosen for B');
  for (const [name,change] of Object.entries({
    'URL A':t=>t.choose('a',file(),true), 'URL B':t=>t.choose('b',file('d'),true),
    'AVC preview':t=>{t.preview.checked=true;}, 'demo':noop
  })) {
    const t=bench(); await t.run(); change(t);
    for (let i=0;i<2;i++) assert(!(await t.run({demo:name==='demo'})).metadata[0].reused,name);
  }
  const bad = {
    partial:c=>{c.partial=true;}, skipped:c=>{c.skipped=true;}, seek:c=>{c.seek=true;},
    counter:c=>{c.metadata.countMismatch=true;}, interrupted:c=>{c.samples[0].interrupted=true;},
    overview:c=>{c.metadata.overview=true;}, fallback:c=>{c.metadata.avcFallback=true;},
    uncertain:c=>{c.metadata.uncertainTail=true;}, overBudget:c=>{
      // Model a small view backed by an oversized buffer without allocating one.
      c.samples[0].image.data={byteLength:64,buffer:{byteLength:64*1024*1024}};
    }
  };
  for (const [name,tweak] of Object.entries(bad)) {
    const t=bench();
    t.tweak=(c,s)=>{if(s==='a')tweak(c);};
    await t.run();
    assert(!(await t.run()).metadata[0].reused,name);
  }
  const failed=bench();
  await failed.run({commit:false});
  assert(!(await failed.run()).metadata[0].reused);
  failed.tweak=(_,s)=>{if(s==='b')throw Error('bad B');};
  await assert.rejects(failed.run(),/bad B/);
  failed.tweak=noop;
  assert(!(await failed.run()).metadata[0].reused);
  const stopped=new AbortController();
  failed.tweak=(_,side)=>{if(side==='b')stopped.abort();};
  await assert.rejects(failed.run({controller:stopped}),{name:'AbortError'});
  failed.tweak=noop;
  assert(!(await failed.run()).metadata[0].reused);
  const mac=bench(true);
  await mac.run();
  assert((await mac.run()).metadata[0].reused);
  assert.deepEqual(mac.checks,[['current','a']]);
  for (const current of [()=>false,()=>1,()=>{throw Error('grant lost');}]) {
    mac.current=current;
    assert(!(await mac.run()).metadata[0].reused);
  }
  const controller=new AbortController();
  mac.current=()=>{controller.abort();return true;};
  await assert.rejects(mac.run({controller}),{name:'AbortError'});
  mac.current=()=>true;
  mac.native=false;
  for(let i=0;i<2;i++) assert(!(await mac.run()).metadata[0].reused);
  console.log('PASS reference reuse, fresh B checks, original grid, input invalidation, limits, failed jobs and native grants.');
})().catch(e=>{console.error(e);process.exitCode=1;});
