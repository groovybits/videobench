// Two local 30 fps sources, audio and a rewind. No upload or network fixtures.
// Record timing as a diagnostic. CI hosts do not share a real display budget.
const assert = require('node:assert/strict');
const {execFileSync} = require('node:child_process');
const run = require('./browser.cjs');

run(async ({p,fixture,click,done,requests})=>{
  await click('clear');
  for (const [side,length,hz,crf] of [['a',24,440,16],['b',25,880,25]]) {
    const file=fixture(side+'-portrait.mp4');
    execFileSync('ffmpeg',['-nostdin','-v','error','-n','-f','lavfi','-i',
      'testsrc2=size=720x1280:rate=30:duration='+length,
      '-f','lavfi','-i','sine=frequency='+hz+':duration='+length,
      '-c:v','libx264','-threads','2','-preset','veryfast','-crf',String(crf),
      '-c:a','aac','-movflags','+faststart',file]);
    await p.locator('#'+side).setInputFiles(file);
  }
  await p.setViewportSize({width:390,height:844});
  const traffic=[];
  p.context().on('request', req=>{
    if(!req.url().startsWith('blob:')) traffic.push(req.method());
  });
  await click('watch');
  await done();
  for (const pass of ['original','rewind']) {
    if(pass==='rewind') {
      await click('rewind');
      assert.equal(await p.locator('#timeline').inputValue(),'0');
      await click('play');
    }
    await p.waitForFunction(()=> {
      const v=[...document.querySelectorAll('#originals video')];
      return v.length===2 && v.every(x=>x.currentTime>.2 && !x.paused);
    },null,{timeout:12000});
    const result=await p.locator('#originals video').evaluateAll(videos=>new Promise((resolve,reject)=>{
      const start=performance.now(), gaps=[];
      const quality=()=>videos.map(v=>{
        const q=v.getVideoPlaybackQuality?.();
        return {seconds:v.currentTime,local:v.currentSrc.startsWith('blob:'),
          frames:q?.totalVideoFrames,dropped:q?.droppedVideoFrames};
      });
      const initial=quality();
      function tick() {
        const elapsed=(performance.now()-start)/1000;
        if(elapsed>38) return reject(new Error('Playback stalled'));
        gaps.push(Math.abs(videos[0].currentTime-videos[1].currentTime)*1000);
        if(videos.every(v=>v.currentTime>=23.4) || videos.some(v=>v.paused)) {
          gaps.sort((a,b)=>a-b);
          resolve({initial,final:quality(),elapsed,observations:gaps.length,
            p95Ms:gaps[Math.floor(.95*gaps.length)],maxMs:gaps.at(-1)});
        } else requestAnimationFrame(tick);
      }
      tick();
    }));
    console.log(pass,JSON.stringify(result));
    assert(result.initial.every(v=>v.local && v.seconds<2));
    assert(result.final.every(v=>v.local && v.seconds>=23.4));
    assert(result.observations>1);
    assert.deepEqual(traffic,[]);
  }
  assert.deepEqual(requests,[]);
});
