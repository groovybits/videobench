// Synthetic video clock. Exercise the actual capture and retry functions with
// deterministic ordering, including callbacks that real playback rarely emits.
const assert=require('node:assert/strict');
const {readFileSync}=require('node:fs');
const {join}=require('node:path');
const {runInNewContext}=require('node:vm');
const source=readFileSync(join(__dirname,'../../lab/videobench/bench.js'),'utf8');
function section(a,b) {
  const start=source.indexOf(a), end=source.indexOf(b,start);
  assert(start>=0 && end>start,a);
  return source.slice(start,end);
}
const code=[
  'const trustedPreview = false;',
  section('const av1Playback=', 'const av1PlaybackNote='),
  section('class ClipError','\n\n'),
  section('function check(signal)','function canvas('),
  // Exercise browser capture with no Mac bridge or instrument DOM in this VM.
  section('function validSize(video','const desktop ='),
  'const desktop = undefined, recordings = {a:null,b:null};',
  // Module workers require a real module URL. The transport UI test covers
  // their path. Keep the MP4 capture clock here in the classic-script VM.
  section('const packetIndexes=', '\n'),
  section('let referenceSelection','async function tsPreview('),
  section('function playbackProxy(', 'function readings('),
  section('async function localClips(','// A canvas may ignore'),
  'localClips'
].join('\n');

const correctionCases = ['interior','opening','both','missing','wrongCount','dropped','noQuality',
  'hardSkip','badReplay','unseen','uneven','lateStart','wrongDuration','nextGap'];
const lateCases = ['lateRecover','lateRepeat','lateChanged','lateSourceGap'];
async function probe(mode) {
  const late = lateCases.includes(mode);
  const terminal = ['terminal','terminalChange','terminalWarning'].includes(mode);
  const correction = correctionCases.includes(mode);
  const opening = ['opening','both','badReplay'].includes(mode);
  const proven = ['interior','opening','both'].includes(mode);
  let id=0, removed=0, revoked=0;
  const timers=new Map(), rates=[], abort=new AbortController();
  function arm(fn,ms) {timers.set(++id,{fn,ms});return id;}
  function tick(maxMs) {
    for (const [key,{fn,ms}] of Array.from(timers)) if(ms<=maxMs && timers.delete(key)) fn();
  }
  function video() {
    let cb, count=0;
    const paused=opening || ['disagree','prime','noPaint','abortPrime','gap','twice'].includes(mode);
    function frame(n,picture=n,lead=0) {
      v.picture=picture;
      v.currentTime=n/16-lead/1000*v.playbackRate;
      const next=cb;
      cb=null;
      next(100,{mediaTime:n/16,presentedFrames:++count,expectedDisplayTime:100+lead});
    }
    const v={
      duration:late?2:correction?(mode==='wrongDuration'?6:5)/16:mode==='leap'?3:1,
      getVideoPlaybackQuality:late ? () => ({
        totalVideoFrames:mode==='lateSourceGap'?31:32,droppedVideoFrames:0
      }) : !correction || mode==='noQuality' ? undefined : () => ({
        totalVideoFrames:mode==='wrongCount'?6:mode==='missing'?4:5,
        droppedVideoFrames:mode==='dropped'?1:0
      }),
      videoWidth:160,videoHeight:90,
      paused,
      set src(_){queueMicrotask(()=>{
        v.onloadedmetadata();
        if(!paused) return;
        assert.equal(rates.length,removed);
        if(mode!=='noPaint') frame(0);
        if(mode==='abortPrime') abort.abort();
        tick(150);
      });},
      requestVideoFrameCallback(fn){cb=fn;return 1;},
      cancelVideoFrameCallback(){cb=null;},
      remove(){removed++;}, removeAttribute(){}, pause(){}, load(){},
      play(){
        v.paused=false;
        rates.push(v.playbackRate);
        queueMicrotask(()=>{
          if (late) {
            // Distinguish a real PTS gap from losing the callback at 1.750 s.
            // A second read may repeat the loss or disagree on an earlier picture.
            for (let i=0;i<32;i++) {
              if (i===28) {
                if (mode==='lateSourceGap') continue;
                if (rates.length===1 || mode==='lateRepeat') { count++; continue; }
              }
              frame(i,mode==='lateChanged' && rates.length===2 && i===27 ? 99 : i);
            }
            v.onended();
            return;
          }
          if (terminal) {
            frame(0);frame(1);frame(2);frame(3,2);
            if (rates.length===2 && mode==='terminalWarning') count++;
            frame(4,rates.length===2 && mode==='terminalChange'?9:4);
            if (rates.length===1) {count+=2;frame(7,4,375);}
            v.onended();
            return;
          }
          if (correction) {
            // The extra callback is provisional. Its timestamp and counter
            // never become a retained sample or determine source coverage.
            if (opening) {count++;frame(1,0,rateLead(1));}
            function rateLead(steps) {return steps*62.5/v.playbackRate;}
            frame(mode==='lateStart'?0.1:0,mode==='badReplay'?9:0);
            frame(1);
            if (!opening || mode==='both') {
              count+=2;
              frame(mode==='unseen'?6:4,1,rateLead(3));
            }
            if (mode!=='missing') frame(mode==='uneven'?2.2:2,2);
            if (mode==='hardSkip') count++;
            frame(3,2); // an actual held image
            if (mode==='nextGap') count++;
            frame(4);
            v.onended();
            return;
          }
          if(mode==='gap') count++;
          if(mode==='twice') frame(0);
          if (mode==='segment') {count+=3;frame(3,0,280);}
          frame(0,mode==='disagree'?9:0);
          if(mode==='origin' && rates.length===1) {frame(1,0,114);frame(2);return;}
          if(mode==='leap') {
            frame(1);frame(6,2,500);frame(2);frame(3,2);frame(4);
            v.onended();return;
          }
          if(mode==='segment') {frame(1);frame(2);frame(3,2);frame(4);v.onended();return;}
          if(mode==='coarse') {
            frame(1,0,33);
            tick(16);
            v.picture=1;tick(41);
            frame(2);frame(3,2);frame(4);v.onended();return;
          }
          if (mode==='keepCorrection') {
            frame(1);
            count+=4;frame(6,2,400);
            if (rates.length===2) {frame(7);return;}
            frame(2);frame(3,2);frame(4);v.onended();return;
          }
          if (['more','lost','changed'].includes(mode)) {
            if (rates.length===1) {count++;frame(2);frame(3,2);frame(4);}
            else {
              frame(1);
              if(mode!=='lost') frame(2,mode==='changed'?8:2);
              frame(3,2);frame(4);frame(5);
            }
            v.onended();
            return;
          }
          if (['reset','corrected','eof'].includes(mode) || (['restart','mismatch'].includes(mode) && rates.length===1)) {
            frame(1,mode==='mismatch'?9:1);
            count+=4;
            frame(6,2,400);
            if(rates.length===1) frame(7);
            else {
              if(mode==='reset') frame(7);
              if(mode==='corrected') {frame(2);frame(3,2);frame(4);}
              if(mode!=='reset') v.onended();
            }
            return;
          }
          if (mode==='resetNoGap') {frame(2,0,200);frame(0);return;}
          if (mode==='equal' && rates.length===1) count++;
          if(mode==='backward') {frame(1);frame(2);frame(3);frame(2);return;}
          frame(1,0,6);
          if(mode==='abort') {abort.abort();tick(100);return;}
          if(mode!=='supersede') {v.picture=1;tick(16);}
          frame(2);
          tick(16);
          frame(3,2); // Real hold, no clock lead.
          frame(4,3,5);
          v.picture=4;
          v.onended();
          tick(16);
        });
        return Promise.resolve();
      }
    };
    return v;
  }
  // Observe the same deck indicator the browser updates, without its DOM.
  const lamps=[];
  const quiet=()=>{};
  const capture=runInNewContext(code,{
    task:null, // This capture runs without an automatic preview owner.
    compareLamps:phase=>lamps.push(phase),
    document:{createElement:video}, URL:{createObjectURL:()=> 'blob:clock',revokeObjectURL:()=>revoked++},
    setTimeout:arm,clearTimeout:k=>timers.delete(k),clearInterval:quiet,
    performance:{now:()=>100},$:()=>({valueAsNumber:NaN,append:quiet}),show:quiet,status:quiet,display:quiet,
    File:require('node:buffer').File,localFiles:{},sides:['a','b'],files:{a:new Blob(['fixture'],{type:'video/mp4'})},fromURL:{a:mode==='segment'},hlsSegments:new WeakSet(),CLIP_SECONDS:4,SAMPLE_LIMIT:240,readHeader:async()=>'video/mp4',
    PREVIEW_PIXELS:57600,DECK_PIXELS:32*1024*1024,OVERVIEW_LIMIT:16000,DECK_LIMIT:20000,IDLE_LIMIT:2500,
    canvas(){let picture;return {drawImage:v=>{picture=v.picture;},getImageData:()=>({width:1,height:1,data:[picture]})};}
  });
  const result=capture(abort.signal,{a:0,b:0},true);
  if (mode==='abort'||mode==='abortPrime') await assert.rejects(result,{name:'AbortError'});
  else if (['reset','eof'].includes(mode)) await assert.rejects(result,/did not settle/);
  else if (['terminalChange','terminalWarning','mismatch'].includes(mode)) await assert.rejects(result,/clock jumped/);
  else if (['resetNoGap','backward'].includes(mode)) await assert.rejects(result,/backwards/);
  else {
    const r=await result;
    assert.equal(!!r.metadata[0].clockRestart,['restart','corrected','origin','terminal'].includes(mode));
    if(mode==='corrected') assert.equal(r.metadata[0].callbackMisses,4);
    if (late) {
      const recovered=mode==='lateRecover';
      const warn=mode==='lateRepeat'||mode==='lateChanged';
      const ids=Array.from({length:32},(_,i)=>i).filter(i=>recovered||i!==28);
      assert.deepEqual(Array.from(r.sequences[0],s=>[s.timeUs,s.image.data[0],s.interrupted]),
        ids.map(i=>[62500*i,i,warn&&i===29]),mode);
      assert.equal(r.skipped[0],warn,mode);
      assert.equal(r.metadata[0].countMismatch,warn,mode);
      assert.equal(r.metadata[0].callbackMisses,Number(warn),mode);
    } else if (correction) {
      const clip=r.metadata[0];
      assert.equal(clip.clockCorrections,proven?(mode==='both'?2:1):0,mode);
      assert.equal(r.skipped[0],!proven,mode);
      assert.equal(r.sequences[0].some(s=>s.interrupted),!proven,mode);
      const ticks=[mode==='lateStart'?0.1:0,1,...(mode==='missing'?[]:[mode==='uneven'?2.2:2]),3,4];
      assert.deepEqual(Array.from(r.sequences[0],s=>[s.timeUs,s.image.data[0]]),
        ticks.map(n=>[Math.round(n*62500),n===3?2:Math.floor(n)]),mode);
      assert.equal(clip.callbackMisses, (opening?1:0)+(!opening||mode==='both'?2:0)+
        (mode==='hardSkip'||mode==='nextGap'?1:0),mode);
    } else {
      const keepFirst=['supersede','lost','changed'].includes(mode);
      const wanted=mode==='more'?[0,1,2,3,4,5]:keepFirst?[0,2,3,4]:[0,1,2,3,4];
      assert.deepEqual(Array.from(r.sequences[0],s=>[s.timeUs,s.image.data[0]]),
        wanted.map(n=>[n*62500,n===3?2:n]));
      assert.equal(r.skipped[0],keepFirst||['keepCorrection','leap','segment','corrected','gap','twice','disagree'].includes(mode));
    }
  }
  const retry=(late&&mode!=='lateSourceGap')||terminal||(correction&&!proven)||['keepCorrection','segment','origin','corrected','eof','restart','mismatch','reset','equal','more','lost','changed','supersede','gap','twice','disagree'].includes(mode);
  assert.deepEqual(rates,mode==='abortPrime'?[]:retry?[.5,.25]:[.5]);
  assert.equal(lamps[0],'Reading deck A',mode);
  assert.ok(lamps.every(phase=>phase==='Reading deck A'),mode);
  assert.equal(timers.size,0);
  assert.equal(removed,mode==='abortPrime'?1:rates.length);
  assert.equal(revoked,removed);
}
(async()=>{
  const timeout=setTimeout(()=>{throw Error('Capture did not settle');},3000);
  const modes=[...lateCases,...correctionCases,'terminal','terminalChange','terminalWarning','keepCorrection','segment','leap','coarse','origin',
    'prime','noPaint','abortPrime','gap','twice','normal','more','lost','changed','disagree','corrected','eof','reset','resetNoGap','mismatch','restart','equal','backward','supersede','abort'];
  try { for (const mode of modes) await probe(mode); }
  finally { clearTimeout(timeout); }
  console.log('PASS',modes.length,'cases including paused startup, no paint, gap, extra repeat, early copy, real hold, EOF, retry preserves timestamps and pixels, bad clock, supersession and cancellation.');
})().catch(e=>{console.error(e);process.exitCode=1;});
