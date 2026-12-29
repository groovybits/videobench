// Render only generated AAC tones in a temporary, muted Chromium context.
// Run with CHROME_PATH set to an H.264/AAC-capable Chromium executable.
const assert = require('node:assert/strict');
const {readFileSync} = require('node:fs');
const {execFileSync} = require('node:child_process');
const {join} = require('node:path');
const run = require('./browser.cjs');

// Read the mix in the audio render thread. The output channels remain silent.
// Report block statistics only. No microphone, speaker or system capture.
const processor = `
class Meter extends AudioWorkletProcessor {
  process(inputs,outputs) {
    const samples=inputs[0][0];
    let power=0, rises=0;
    if(samples) for (const x of samples) {
      power+=x*x;
      if(this.prev<=0 && x>0) rises++;
      this.prev=x;
    }
    const n=outputs[0][0].length;
    this.port.postMessage([currentFrame,n,Math.sqrt(power/n),rises]);
    return true;
  }
}
registerProcessor('meter',Meter);`;

async function installMeter() {
  const ctx=new AudioContext({sampleRate:48000});
  await ctx.audioWorklet.addModule('./pcm-meter.js');
  const meter=new AudioWorkletNode(ctx,'meter',{channelCount:1,channelCountMode:'explicit'});
  const silent=ctx.createGain();
  silent.gain.value=0;
  meter.connect(silent).connect(ctx.destination);
  const rows=[],events=[],sources=[];
  meter.port.onmessage=e=>rows.push(e.data);
  function attach(el) {
    sources.push(ctx.createMediaElementSource(el));
    sources.at(-1).connect(meter);
    const id=sources.length;
    for(const name of ['playing','pause','seeking','seeked','waiting','stalled']) {
      el.addEventListener(name,()=>events.push([name,id,ctx.currentTime,el.currentTime,el.muted]));
    }
  }
  window.Audio=class extends Audio {
    constructor(...args) {super(...args);attach(this);}
  };
  window.probe={ctx,rows,events,attach,meter};
  await ctx.resume();
}

function summarize({rows,events,rate,start,end,change}) {
  const sound=rows.filter(r=>r[2]>.003);
  assert(sound.length,'No rendered tone');
  const time=r=>r[0]/rate-start;
  const first=time(sound[0]),last=time(sound.at(-1));
  const gaps=[];
  for(let i=1;i<rows.length;i++) {
    assert.equal(rows[i][0],rows[i-1][0]+rows[i-1][1],'missing worklet block');
  }
  for(let i=1;i<sound.length;i++) {
    const n=sound[i][0]-sound[i-1][0]-sound[i-1][1];
    if(n)gaps.push([time(sound[i]),n/rate]);
  }
  const pitch=(a,b)=>{
    const window=rows.filter(r=>time(r)>=a && time(r)<b);
    assert(window.length>30,'pitch window too short');
    return Math.round(window.reduce((v,r)=>v+r[3],0)*rate/window.reduce((v,r)=>v+r[1],0));
  };
  const seeks=events.filter(r=>r[0]==='seeking' && !r[4]).map(e=>[e[1],e[2]-start,e[3]]);
  return {first,last,change:change===null?null:change-start,end:end-start,
    hz:[pitch(first+.15,first+.55),pitch(last-.55,last-.15)],gaps,seeks};
}

run(async ({p,click,fixture,done,requests})=>{
  assert.equal(p.context().browser().browserType().name(),'chromium');
  const base=new URL('./',p.url()).href;
  await p.route(base+'pcm-meter.js',r=>r.continue());
  const bench=readFileSync(join(__dirname,'../../lab/videobench/bench.js'),'utf8');
  // Keep the built-in 23-pair picture map. Substitute the test files for
  // demo tones to exercise normal media decoders with a known 125 ms edit.
  await p.route(base+'bench.js?*',r=>r.fulfill({contentType:'text/javascript',body:bench+`
    window.keepClips=()=>{window.saved={...files}};
    window.useClips=()=>{
      Object.assign(files,window.saved);
      delete result.tones;
      visit(0);
      const t=result.pairs.map(p=>result.sequences[1][p.candidate].timeUs-result.sequences[0][p.reference].timeUs);
      return [result.pairs.length,t[8],t[9]];
    };
    window.shortShift=()=>{
      // One 125 ms discrepancy in a map with no lasting change of clock.
      // The next kept picture returns to the original offset.
      const b=result.sequences[1];
      for(let i=10;i<b.length;i++) b[i].timeUs+=125000;
      const t=result.pairs.map(p=>b[p.candidate].timeUs-result.sequences[0][p.reference].timeUs);
      return t.slice(8,12);
    };`}));
  await p.reload();await done();
  await p.evaluate(installMeter);
  // Positive control. Schedule an 80 ms hole on the audio clock.
  await p.evaluate(()=>{
    const {ctx,meter}=probe;
    const sine=ctx.createOscillator(),gain=ctx.createGain();
    sine.connect(gain).connect(meter);
    const start=probe.start=ctx.currentTime+.05;
    gain.gain.setValueAtTime(.08,start);
    gain.gain.setValueAtTime(0,start+.7);
    gain.gain.setValueAtTime(.08,start+.78);
    sine.start(start);sine.stop(start+1.5);
  });
  await p.waitForFunction(()=>probe.ctx.currentTime-probe.start>1.6);
  const check=summarize(await p.evaluate(()=>({rows:probe.rows,events:[],start:probe.start,
    end:probe.ctx.currentTime,rate:probe.ctx.sampleRate,change:null})));
  assert.equal(check.gaps.length,1);
  assert(Math.abs(check.gaps[0][1]-.08)<.006,'80 ms silence beyond two render blocks');
  console.log('Calibration gap in seconds',check.gaps[0][1]);
  for(const [id,hz] of [['a',440],['b',880]]) {
    const file=fixture(id+'-pcm.mp4');
    execFileSync('ffmpeg',['-nostdin','-v','error','-n','-f','lavfi','-i',
      'testsrc2=size=160x96:rate=24:duration=4','-f','lavfi','-i',
      'sine=frequency='+hz+':sample_rate=48000:duration=4','-c:v','libx264','-threads','1',
      '-preset','ultrafast','-c:a','aac','-b:a','128k',file]);
    await p.setInputFiles('#'+id,file);
  }
  await p.evaluate(()=>window.keepClips());
  async function measure(name,initial,swap) {
    const original=name==='source';
    if (original) {
      await click('watch');await done();
      await p.evaluate(()=>document.querySelectorAll('#originals video').forEach(probe.attach));
    } else if (await p.isEnabled('#rewind')) await click('rewind');
    await p.evaluate(()=>{
      probe.rows.length=0;probe.events.length=0;
      probe.start=probe.ctx.currentTime;
      probe.change=null;
    });
    await click('sound-'+initial);
    if(!original) await click('play');
    if (swap) {
      await p.waitForFunction(()=>probe.ctx.currentTime-probe.start>.88);
      await p.evaluate(()=>{probe.change=probe.ctx.currentTime;document.querySelector('#sound-b').click();});
    }
    await p.waitForFunction(()=>probe.ctx.currentTime-probe.start>2.68);
    const data=await p.evaluate(()=>{
      const {ctx,rows,events,start,change}=probe;
      return {rows,events,rate:ctx.sampleRate,start,end:ctx.currentTime,change};
    });
    const note=await p.textContent('#speaker-note');
    await click('play');await click('sound-'+(swap?'b':initial));
    const stats=summarize(data);
    console.log(name,JSON.stringify(stats));
    assert(stats.first<.35 && stats.last>=stats.end-.10,'output must span the measurement');
    const from=initial==='a'?440:880, to=swap?880:from;
    assert(Math.abs(stats.hz[0]-from)<10 && Math.abs(stats.hz[1]-to)<10,'wrong source pitch');
    // Startup, explicit speaker changes and the lasting edit are measured
    // separately from continuous sound. Never ignore a gap between them.
    const edited=name==='edit'||name==='switch';
    const seeks=stats.seeks.filter(([,at])=>at>stats.first+.15);
    const nearSwitch=t=>swap && Math.abs(t-stats.change)<.15;
    const cuts=seeks.filter(([,at])=>!nearSwitch(at));
    assert.equal(cuts.length,Number(edited),'unexpected decoder seek');
    if(edited) assert(Math.abs(cuts[0][2]-1.125)<.1,'wrong edit cue');
    if(name==='brief') assert.match(note,/2 timing jumps/);
    for(const [end,duration] of stats.gaps) {
      assert(duration<.10,'sustained interruption');
      assert(end<stats.first+.15 || nearSwitch(end) || cuts.some(([,t])=>Math.abs(t-end)<.10),
        'silence during continuous playback');
    }
    return stats;
  }
  await measure('source','a',true);
  await click('clear');
  await require('./test-card.cjs')(p);await done();
  assert.deepEqual(await p.evaluate(()=>window.useClips()),[23,0,-125000]);
  await measure('reference','a',false);
  await measure('edit','b',false);
  await measure('switch','a',true);
  assert.deepEqual(await p.evaluate(()=>window.shortShift()),[0,-125000,0,0]);
  await measure('brief','b',false);
  await p.evaluate(()=>probe.ctx.close());
  assert.deepEqual(requests,[]);
  console.log('PASS generated source, skipped preview, lasting edit, speaker switch and short reversible lag.');
},{audioMeter:processor});
