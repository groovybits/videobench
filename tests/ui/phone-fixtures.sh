#!/bin/sh
# Generate synthetic iPhone Safari controls in a new directory. See IPHONE.md.
set -eu
[ "$#" -eq 1 ] || { echo 'Usage: sh tests/ui/phone-fixtures.sh NEW_DIRECTORY' >&2; exit 2; }
node - "$1" <<'JS'
const assert = require('node:assert/strict');
const {execFileSync} = require('node:child_process');
const {mkdirSync,writeFileSync} = require('node:fs');
const {resolve,join} = require('node:path');
const dir=resolve(process.argv[2]);
mkdirSync(dir,{mode:0o700}); // Refuse an existing path, including a previous run.
const ff=(args,input)=>execFileSync('ffmpeg',['-nostdin','-v','error','-n','-filter_threads','1',
  '-filter_complex_threads','1','-threads','1',...args],{input,maxBuffer:8*1024*1024});
const encode=['-c:v','libx264','-threads:v','1','-pix_fmt','yuv420p','-preset','veryfast',
  '-crf','16','-g','60','-sc_threshold','0','-bf','2','-movflags','+faststart'];
const aac=['-c:a','aac','-threads:a','1','-b:a','128k'];
const format='size=270x480:rate=60000/1001';
const [a,b,cut,other]=['A.mp4','B.mp4','cut.mp4','other.mp4'].map(name=>join(dir,name));

// Same start offset, tone, amplitude sequence and late audio edit as graph-clock.cjs.
const rate=48000,mid=20.5*rate*4,step=3840*4;
const pcm=Buffer.alloc(24*rate*4);
let seed=31,level;
for(let i=0;i<pcm.length/4;i++) {
  if(i%960===0) {
    seed=(Math.imul(seed,1664525)+1013904223)>>>0;
    level=.014+.56*Math.pow(seed/4294967296,3);
  }
  pcm.writeFloatLE(level*Math.sin(2*Math.PI*400*i/rate),i*4);
}
const delayed=Buffer.concat([Buffer.alloc(48048*4),pcm.subarray(0,mid),Buffer.alloc(step),pcm.subarray(mid,-step)]);
const bars=['drawbox=x=0:y=0:w=iw:h=28:color=black:t=fill'];
for(let i=0;i<11;i++) bars.push("drawbox=x="+24*i+":y=0:w=24:h=28:color=white:t=fill:enable='eq(mod(trunc(n/"+(1<<i)+"),2),1)'");
for(const [file,data] of [[a,pcm],[b,delayed]]) {
  const vf=file===a?bars:bars.concat('tpad=start_mode=clone:start=60');
  ff(['-f','lavfi','-i','testsrc2='+format+':duration=24','-f','f32le','-ar','48000','-ac','1','-i','pipe:0',
    '-vf',vf.join(','),...encode,...aac,file],data);
}
ff(['-i',a,'-an','-vf',"trim=start_frame=1109:end_frame=1349,select='not(between(n,120,131))',settb=1/60000,setpts=N*1001",...encode,cut]);
ff(['-f','lavfi','-i','testsrc='+format+':duration=4','-f','lavfi','-i',
    'sine=frequency=880:sample_rate=48000:duration=4',...encode,...aac,other]);

// Pair independent FFprobe clocks by the source IDs actually decoded from each bar strip.
function pictures(file) {
  const {frames}=JSON.parse(execFileSync('ffprobe',['-v','error','-threads','1','-select_streams','v:0',
    '-show_entries','frame=best_effort_timestamp_time','-of','json',file]));
  const pixels=ff(['-i',file,'-an','-vf','crop=264:28:0:0,scale=11:1:flags=area,format=gray',
    '-threads:v','1','-f','rawvideo','-']);
  assert.equal(pixels.length,frames.length*11);
  return frames.map((f,i)=>{
    let id=0;
    for(let bit=0;bit<11;bit++) if(pixels[i*11+bit]>128) id|=1<<bit;
    return {id,us:Math.round(+f.best_effort_timestamp_time*1e6)};
  });
}
const windowAt=(file,start)=>pictures(file).filter(f=>f.us>=start && f.us<start+4000000);
const ref=windowAt(a,18500000), candidate=windowAt(b,19501000), edited=pictures(cut);
assert.deepEqual(ref.map(f=>f.id),Array.from({length:240},(_,i)=>1109+i));
assert.deepEqual(candidate,ref.map(({id,us})=>({id,us:us+1001000})));
assert.deepEqual(edited.map(f=>f.id),ref.filter((_,i)=>i<120||i>131).map(f=>f.id));
for(const [name,frames] of [['B',candidate],['cut',edited]]) {
  const rows=['a_time_us,b_time_us,b_minus_a_us,picture_id'];
  for(const {id,us} of frames) {
    const start=ref[id-1109].us;
    rows.push([start,us,us-start,id].join(','));
  }
  writeFileSync(join(dir,'expected-'+name+'.csv'),rows.join('\n')+'\n',{flag:'wx'});
  console.log(name,frames.length,'expected pairs');
}
// Check the encoded audio independently of the browser's drift estimator.
const levels=[a,b].map(file=>{
  const raw=ff(['-i',file,'-map','0:a:0','-threads:a','1','-ac','1','-ar','48000','-f','f32le','-']);
  return Array.from({length:Math.floor(raw.length/192)},(_,i)=>{
    let sum=0;
    for(let j=0;j<48;j++) sum+=raw.readFloatLE(i*192+j*4)**2;
    return Math.sqrt(sum/48);
  });
});
function delay(t) {
  let best=Infinity,lag;
  for(let d=850;d<=1150;d++) {
    let error=0;
    for(let i=t;i<t+1000;i++) error+=(levels[0][i]-levels[1][i+d])**2;
    if(error<best) {best=error;lag=d;}
  }
  return lag;
}
const lags=[delay(18700),delay(21100)];
assert.deepEqual(lags,[1001,1081]);
console.log('Decoded sound delays in ms',lags);
console.log('Synthetic controls written to',dir);
JS
