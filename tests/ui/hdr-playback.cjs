// Synthetic HDR-tagged sources only. Test moving pictures in original playback.
// A canvas can be tone-mapped. This cannot measure display luminance or color.
const assert=require('node:assert/strict');
const {execFileSync:exec}=require('node:child_process');
const {readFileSync}=require('node:fs');
const run=require('./browser.cjs');
const checkVideosReleased=require('./videos-released.cjs');

function make(file,codec,transfer){
  const hevc=codec==='hevc';
  exec('ffmpeg',['-nostdin','-v','error','-n','-f','lavfi','-i',
    'testsrc2=size=192x112:rate=15:duration=2,format=yuv420p10le,'+
    'setparams=range=tv:color_primaries=bt2020:color_trc='+transfer+':colorspace=bt2020nc',
    '-an','-pix_fmt','yuv420p10le','-color_range','tv','-color_primaries','bt2020',
    '-color_trc',transfer,'-colorspace','bt2020nc','-threads','1',
    ...(hevc?['-c:v','libx265','-preset','ultrafast','-tag:v','hvc1','-x265-params',
      'pools=none:frame-threads=1:log-level=error:colorprim=9:colormatrix=9:transfer='+(transfer==='smpte2084'?16:18),'-movflags','+faststart']:
      ['-c:v','libvpx-vp9','-deadline','realtime','-cpu-used','6','-profile:v','2','-b:v','400k']),file]);
  const [meta]=JSON.parse(exec('ffprobe',['-v','error','-count_frames','-show_entries',
    'stream=codec_name,pix_fmt,color_range,color_space,color_transfer,color_primaries,nb_read_frames','-of','json',file])).streams;
  assert.deepEqual(meta,{codec_name:codec,pix_fmt:'yuv420p10le',color_range:'tv',color_space:'bt2020nc',
    color_transfer:transfer,color_primaries:'bt2020',nb_read_frames:'30'});
  return meta;
}

async function directError(p,file,type) {
  // Only classify a rejection as unsupported when the browser also rejects
  // the same media bytes outside VideoBench.
  return p.evaluate(async({bytes,type})=>{
    const video=document.createElement('video');
    video.muted=video.playsInline=true;
    const url=URL.createObjectURL(new Blob([new Uint8Array(bytes)],{type}));
    try {
      return await new Promise(resolve=>{
        const timer=setTimeout(()=>resolve('timeout'),4500);
        const finish=code=>{clearTimeout(timer);resolve(code)};
        video.onerror=()=>finish(video.error.code);
        video.onloadeddata=()=>finish('decoded');
        video.src=url;
        video.play().catch(e=>{if(e.name!=='NotSupportedError')finish(e.name)});
      });
    } finally {
      video.pause();video.removeAttribute('src');video.load();URL.revokeObjectURL(url);
    }
  },{bytes:[...readFileSync(file)],type});
}

run(async({p,click,text,done,fixture,requests})=>{
  const browser=p.context().browser();
  console.log(browser.browserType().name(),browser.version());
  const result=[];
  for (const codec of ['hevc','vp9']){
    for (const trc of ['smpte2084','arib-std-b67']){
      const ext=codec==='hevc'?'mp4':'webm';
      const file=fixture(trc+'.'+ext);
      const meta=make(file,codec,trc);
      await click('clear');
      await p.locator('#a').setInputFiles(file);
      await click('play-a');
      await done();
      const video=p.locator('#originals video');
      if(!(await video.count())){
        const status=await text('status');
        assert.match(status,/Cannot play this file/,status);
        const reason=await directError(p,file,'video/'+ext);
        assert([3,4].includes(reason),'VideoBench rejected playable or unverified input: '+reason);
        result.push({meta,outcome:'browser rejected',reason});
      } else {
        assert.equal(await video.count(),1);
        assert.equal(await text('identity'),'Source playback');
        const sample=await video.evaluate(async v=>{
          const canvas=document.createElement('canvas');
          canvas.width=48;canvas.height=28;
          const ctx=canvas.getContext('2d',{willReadFrequently:true});
          let first,at;
          return new Promise((resolve,reject)=>{
            const timeout=setTimeout(()=>reject(Error('No moving output')),6000);
            const next=()=>{
              if(v.error)return reject(Error(v.error.message));
              if(v.readyState>=2 && v.currentTime>=.05) {
                ctx.drawImage(v,0,0,48,28);
                const pixels=ctx.getImageData(0,0,48,28).data;
                if(!first){first=pixels;at=v.currentTime}
                if(v.currentTime-at>=.5) {
                  clearTimeout(timeout);
                  let changed=0;
                  for(let i=0;i<pixels.length;i+=4)if(Math.abs(pixels[i+1]-first[i+1])>10)changed++;
                  return resolve({pixelsChanged:changed,from:at,to:v.currentTime,size:[v.videoWidth,v.videoHeight]});
                }
              }
              requestAnimationFrame(next);
            };
            next();
          });
        });
        assert.deepEqual(sample.size,[192,112]);
        assert(sample.pixelsChanged>=12,JSON.stringify(sample));
        result.push({meta,outcome:'moving picture',...sample});
      }
      console.log(JSON.stringify(result.at(-1)));
    }
  }
  await click('clear');
  await checkVideosReleased(p);
  assert.deepEqual(requests,[]);
  console.log('Moving-picture playback:',result.filter(r=>r.outcome==='moving picture').length,'of',result.length);
}, {defaultGraphics:process.env.VIDEOBENCH_DEFAULT_GRAPHICS==='1'});
