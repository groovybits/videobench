// Synthetic 60000/1001 fps H.264 and 48 kHz AAC. No user files.
const assert=require('node:assert/strict');
const {execFileSync}=require('node:child_process');
const {readFileSync}=require('node:fs');

const rate=48000,lead=48048,step=3840;
const ff=(...args)=>execFileSync('ffmpeg',['-nostdin','-v','error',...args],{maxBuffer:32*1024*1024});
// Repeat the same four-second measurement late in 24 s / 25 s portrait clips.
const portrait=process.env.VIDEOBENCH_PORTRAIT==='1';
const preview=process.env.VIDEOBENCH_AVC_PREVIEW==='1';
if (preview) assert(!process.env.VIDEOBENCH_FIXTURE_CLOCK,'Preview needs an unmodified player');
const shift=portrait?18:0;
const startOf=id=>shift+(id==='a'?.5:1.501);
function makePair(fixture){
  const duration=portrait?24:5;
  const size=portrait?'270x480':'320x180';
  // The inserted video is 60 pictures, exactly 1.001 s. Delay the sound by an
  // extra 80 ms halfway through the selected interval.
  const pcm=Buffer.alloc(rate*duration*4);
  let seed=31,level;
  for(let i=0;i<pcm.length/4;i++){
    if(i%960===0) {
      seed=(Math.imul(seed,1664525)+1013904223)>>>0;
      level=.014+.56*Math.pow(seed/4294967296,3);
    }
    pcm.writeFloatLE(level*Math.sin(2*Math.PI*400*i/rate),i*4);
  }
  const mid=(shift+2.5)*rate*4;
  const delayed=Buffer.concat([Buffer.alloc(lead*4),pcm.subarray(0,mid),Buffer.alloc(step*4),pcm.subarray(mid,-step*4)]);
  const clocks=[],audio=[];
  for(const [deck,data] of [['a',pcm],['b',delayed]]){
    const file=fixture('drift-'+deck+'.mp4');
    const bar=portrait?24:35;
    const vf=['drawbox=x=0:y=0:w=iw:h=28:color=black:t=fill'];
    for(let i=0;i<(portrait?11:9);i++) vf.push("drawbox=x="+bar*i+":y=0:w="+bar+":h=28:color=white:t=fill:enable='eq(mod(trunc(n/"+(1<<i)+"),2),1)'");
    if(deck==='b')vf.push('tpad=start_mode=clone:start=60');
    execFileSync('ffmpeg',['-v','error','-n','-f','lavfi','-i',`testsrc2=size=${size}:rate=60000/1001:duration=${duration}`,
      '-f','f32le','-ar','48000','-ac','1','-i','pipe:0','-vf',vf.join(','),'-c:v','libx264','-preset','veryfast',
      '-crf','16','-g','60','-sc_threshold','0','-bf','2','-threads','2','-c:a','aac','-b:a','128k','-movflags','+faststart',file],{input:data});
    const rows=JSON.parse(execFileSync('ffprobe',['-v','error','-select_streams','v:0','-show_entries','frame=best_effort_timestamp_time','-of','json',file])).frames;
    const start=Math.round(startOf(deck)*1e6);
    clocks.push(rows.map(r=>Math.round(+r.best_effort_timestamp_time*1e6)).filter(us=>us>=start&&us<start+4000000));
    const raw=ff('-i',file,'-map','0:a:0','-ac','1','-ar','48000','-f','f32le','pipe:1');
    audio.push(new Float32Array(raw.buffer,raw.byteOffset,raw.length/4));
  }
  assert.equal(clocks[0].length,240);
  assert.deepEqual(clocks[1],clocks[0].map(us=>us+1001000));
  // Independent PCM reference. Compare envelope correlations at every 1 ms.
  const levels=audio.map(samples=>Array.from({length:Math.floor(samples.length/48)},(_,i)=>{
    let sum=0;for(let j=0;j<48;j++)sum+=samples[i*48+j]**2;
    return Math.sqrt(sum/48);
  }));
  function delay(t){
    let best=Infinity,lag;
    for(let d=850;d<=1150;d++){
      let diff=0;
      for(let i=t;i<t+1000;i++)diff+=(levels[0][i]-levels[1][i+d])**2;
      if(diff<best){lag=d;best=diff;}
    }
    return lag;
  }
  const lag=[delay(shift*1000+700),delay(shift*1000+3100)];
  console.log('FFmpeg audio offset before and after in ms',lag);
  assert.deepEqual(lag,[1001,1081]);
  return clocks;
}
const main=async({p,click,done,fixture,text,requests})=>{
  const clocks=makePair(fixture),messages=[];
  p.on('console',m=>{if(m.text().startsWith('clock-')) messages.push(m.text())});
  const el=id=>p.locator('#'+id);
  const exports = [];
  async function csv(label) {
    const [file]=await Promise.all([p.waitForEvent('download'),p.getByRole('button',{name:label}).click()]);
    // Feed unmodified downloads to the same independent checker used on a phone.
    const path=await file.path();
    exports.push(path);
    return readFileSync(path,'utf8').trim().split(/\r?\n/).slice(1).map(l=>l.split(',').map(v=>v===''?null:Number(v)));
  }
  for(const id of ['a','b']){
    await el(id).setInputFiles(fixture('drift-'+id+'.mp4'));
    await el('start-'+id).fill(startOf(id).toFixed(3));
  }
  await el('span').fill('4');await click('compare');await done();
  console.log('Reader',messages,'pairs',await text('count'),await text('status'));
  if (preview) {
    for (const id of ['A','B']) assert((await text('sampling-note')).includes(id+' · AVC decoder preview.'),await text('sampling-note'));
  }
  if (process.env.VIDEOBENCH_FIXTURE_CLOCK) {
    assert.deepEqual(messages.sort(),['clock-direct A 240','clock-direct B 240']);
  }
  assert(Number(await text('count'))>0,await text('status'));
  await click('tab-sync');
  const pic=await csv('Save picture timing');
  const expected=new Map(clocks[0].map((t,i)=>[t,clocks[1][i]]));
  const exact=pic.filter(([a,b])=>expected.get(Math.round(a*1000))===Math.round(b*1000)).length;
  console.log('Exact source clock pairs',exact,'of',pic.length,'offset >1 ms from reference',
    pic.filter(([,,v])=>Math.abs(v-1001)>1).length);
  assert.equal(Number(await text('count')),240);
  assert.equal(pic.length,240);
  for(const [i,[a,b,offset,gap]] of pic.entries()){
    assert.deepEqual([Math.round(a*1000),Math.round(b*1000),offset,gap],[clocks[0][i],clocks[1][i],1001,0]);
  }
  await click('tab-audio');
  for(const id of ['a','b']){
    await click('measure-'+id);
    await el('measure-'+id).filter({hasText:'Measure'}).waitFor({timeout:18000});
    const key='Save '+id.toUpperCase()+' levels';
    assert(await p.getByRole('button',{name:key}).isVisible(),await text('audio-panel'));
    const bins=(await csv(key)).filter(r=>r[0]===1);
    console.log('Audio bins',id,bins.length,bins[0][1],bins.at(-1)[2]);
    const start=startOf(id);
    assert.equal(bins.length,160);
    assert.equal(bins[0][1],start);
    assert(Math.abs(bins.at(-1)[2]-start-4)<.05);
    assert(bins.every((row,i)=>row[1]<row[2]&&(!i||row[1]===bins[i-1][2])));
  }
  await click('tab-sync');
  assert(await p.getByRole('button',{name:'Save A/V timing'}).isVisible(),await text('sync-panel'));
  const sync=await csv('Save A/V timing');
  assert.equal(sync.length,15);
  console.log('Drift',sync.map(r=>r[3]));
  assert(sync.every(([t,v],k)=>t===shift*1000+700+250*k&&v===1001));
  for(const expected of [0,80]){
    const rows=sync.filter(([t,,,d])=>d!==null&&(expected?t>=shift*1000+2900:t<shift*1000+2200));
    assert(rows.length>=3 && rows.every(r=>Math.abs(r[3]-expected)<=15),JSON.stringify(rows));
  }
  if (portrait) {
    assert.equal(exports.length,4);
    execFileSync('python3',['-IB',require('node:path').join(__dirname,'phone-audio.py'),...exports],
      {stdio:'inherit'});
  }
  assert.deepEqual(requests,[]);
  console.log('PASS all 240 source timestamps, 1.001 s picture offset and 80 ms change in sound delay.');
};
// The browser loads the worklet from a real loopback origin.
async function run(test) {
  const {spawn}=require('node:child_process');
  const {once}=require('node:events');
  const {join}=require('node:path');
  const {createInterface}=require('node:readline');
  const {mkdtempSync,rmSync}=require('node:fs');
  const {chromium,webkit,firefox}=require('playwright');
  const dir=mkdtempSync(join(require('node:os').tmpdir(),'graph-clock-'));
  const server=process.env.VIDEOBENCH_MP4BOX && process.env.VIDEOBENCH_FIXTURE_CLOCK
    ? require('./packet-worker.cjs').startServer() : spawn('python3',['-B','tools/serve.py','--port','0'],{cwd:join(__dirname,'../..'),stdio:['ignore','pipe','inherit']});
  const lines=createInterface({input:server.stdout});
  let browser;
  try {
    const [url]=await once(lines,'line',{signal:AbortSignal.timeout(8000)});
    assert.match(url,/^http:\/\/127\.0\.0\.1:\d+\/videobench\/$/);
    const web=process.env.VIDEOBENCH_WEBKIT==='1';
    browser=web?await webkit.launch():process.env.VIDEOBENCH_FIREFOX==='1'?await firefox.launch():
      await chromium.launch({executablePath:process.env.CHROME_PATH||undefined,args:['--mute-audio']});
    const p=await browser.newPage({viewport:{width:web?390:1440,height:web?755:800},isMobile:web,hasTouch:web,serviceWorkers:'block'});
    const requests=[];
    p.on('pageerror',e=>requests.push(e.message));
    p.on('request',r=>{
      if(r.url().startsWith('blob:')) return;
      if(new URL(r.url()).origin!==new URL(url).origin || (r.method()!=='GET'&&(!r.url().includes('/_queue/')||r.postData())))requests.push(r.url());
    });
    if (process.env.VIDEOBENCH_FIXTURE_CLOCK) await require('./fixture-reader.cjs')(p,url);
    p.setDefaultTimeout(9000);
    const click=id=>p.locator('#'+id).click();
    const done=()=>p.locator('#show-tapes:enabled').waitFor({state:'attached',timeout:65000});
    await p.goto(url+(preview?'#avc-preview':''));
    await done();
    if (preview) {
      assert(!await p.isChecked('#avc-control'));
      await p.check('#avc-control');
    }
    await test({p,click,done,fixture:name=>join(dir,name),text:id=>p.locator('#'+id).innerText(),requests});
  } finally {
    await browser?.close();
    lines.close();server.kill();
    rmSync(dir,{recursive:true,force:true});
  }
}
module.exports=run;
if (require.main===module) run(main).catch(e=>{console.error(e);process.exitCode=1});
