// A fresh offline page generates, encodes, measures, muxes and reads its own MP4.
'use strict';
const {chromium}=require('playwright');
const {mkdtempSync,writeFileSync,rmSync}=require('node:fs');
const {tmpdir}=require('node:os');
const {join}=require('node:path');
const {execFileSync}=require('node:child_process');
const assert=require('node:assert/strict');

async function make() {
  const video={codec:'avc1.42001f',width:320,height:180,framerate:24,bitrate:500000,avc:{format:'avc'}};
  const audio={codec:'mp4a.40.2',sampleRate:48000,numberOfChannels:2,bitrate:128000,aac:{format:'aac'}};
  const starts=[4000,22000,40000],n=1753;
  const input=new Float32Array(48000);
  starts.forEach((start,k)=>{
    const lo=[450,780,1150][k], hi=[6800,5200,7800][k];
    for(let j=0;j<n;j++){
      const phase=2*Math.PI*(lo*j+(hi-lo)*j*j/(2*(n-1)))/48000;
      input[start+j]=.65*(Math.sin(Math.PI*j/(n-1))**2)*Math.sin(phase);
    }
  });
  for (const [name,config] of [['VideoEncoder',video],['AudioEncoder',audio]]) {
    if (!window[name] || !(await window[name].isConfigSupported(config)).supported)
      throw Error('This browser cannot encode '+config.codec+' with WebCodecs');
  }
  const V=[],A=[],errors=[];
  const callbacks=dest=>({error:e=>errors.push(e.message),output:(c,meta)=>{
    if(meta.decoderConfig){
      const config=new Uint8Array(meta.decoderConfig.description);
      if(dest.config && (dest.config.length!==config.length || config.some((n,i)=>dest.config[i]!==n)))
        errors.push('codec configuration changed');
      dest.config=config;dest.decoder=meta.decoderConfig;
    }
    const b=new Uint8Array(c.byteLength);c.copyTo(b);
    dest.push({timestamp:c.timestamp,bytes:b,type:c.type,chunk:c});
  }});
  const ve=new VideoEncoder(callbacks(V)),ae=new AudioEncoder(callbacks(A));
  const ctx=new OffscreenCanvas(320,180).getContext('2d',{alpha:false});
  const clock=i=>Math.round(i*1e6/24);
  ve.configure(video);
  ae.configure(audio);
  try {
    for(let i=0;i<24;i++) {
      ctx.fillStyle='#142333';ctx.fillRect(0,0,320,180);
      ctx.fillStyle=starts.includes(i*2000)?'#fff':'#234';ctx.fillRect(0,0,320,30);
      ctx.fillStyle='white';ctx.fillRect(8+i*12,65,24,50);
      const frame=new VideoFrame(ctx.canvas,{timestamp:clock(i),duration:clock(i+1)-clock(i)});
      ve.encode(frame,{keyFrame:i%12===0}); frame.close();
    }
    for(let i=0;i<input.length;i+=1024) {
      const samples=input.subarray(i,i+1024);
      const data=new Float32Array(samples.length*2);
      data.set(samples);data.set(samples,samples.length);
      const block=new AudioData({format:'f32-planar',numberOfFrames:samples.length,numberOfChannels:2,
        sampleRate:48000,timestamp:Math.round(i*1e6/48000),data});
      ae.encode(block);block.close();
    }
    await Promise.all([ae.flush(),ve.flush()]);
  } finally {ae.close();ve.close();}
  if(errors.length||V.length!==24||V.some((c,i)=>c.timestamp!==clock(i))||!A.length)throw Error('output mismatch');
  const pcm=[];
  const decoder=new AudioDecoder({error:e=>errors.push(e.message),output:f=>{
    const data=new Float32Array(f.numberOfFrames);f.copyTo(data,{planeIndex:0,format:'f32-planar'});pcm.push(...data);f.close();
  }});
  if(!A.config?.length || !V.config?.length)throw Error('missing codec configuration');
  decoder.configure(A.decoder);
  for(const data of A)decoder.decode(data.chunk);
  await decoder.flush();decoder.close();
  if(pcm.length!==A.length*1024)throw Error('fixture expects 1024 samples per AAC packet');
  // Locate the three known chirps independently. Do not assume a fixed codec delay.
  const markers=signal=>starts.map(start=>{
    let lag=0,peak=-1;
    for(let k=-3000;k<=5000;k++){
      let cross=0,xx=0,yy=0;
      for(let j=0;j<n;j++){
        const x=input[start+j],y=signal[start+j+k]||0;
        cross+=x*y;xx+=x*x;yy+=y*y;
      }
      const r=cross/Math.sqrt(xx*yy);
      if(r>peak){peak=r;lag=k;}
    }
    return {lag,peak};
  });
  const before=markers(pcm),delay=before[0].lag;
  if(errors.length||delay<0||before.some(m=>m.lag!==delay||m.peak<0.96))throw Error('unverified delay');
  const bytes=window.fixtureMux(V,A,delay);
  const blob=new Blob([bytes],{type:'video/mp4'});
  const element=document.createElement('video');
  element.muted=true;element.playsInline=true;
  const url=URL.createObjectURL(blob);
  const wait=event=>new Promise((resolve,reject)=>{
    const timer=setTimeout(()=>reject(Error('timeout '+event)),4000);
    element.addEventListener(event,()=>{clearTimeout(timer);resolve();},{once:true});
    element.onerror=()=>reject(Error('video decode failed'));
  });
  const readback={};
  try{
    const ready=wait('loadeddata');element.src=url;await ready;
    readback.width=element.videoWidth;readback.height=element.videoHeight;readback.duration=element.duration;
    const frameCtx=new OffscreenCanvas(320,180).getContext('2d',{willReadFrequently:true});
    readback.flashes=[];
    for(let i=0;i<24;i++){
      const sought=wait('seeked');element.currentTime=(i+.5)/24;await sought;
      frameCtx.drawImage(element,0,0);
      if(frameCtx.getImageData(150,10,1,1).data[0]>180) readback.flashes.push(i);
    }
  }catch(e){readback.videoError=e.message;}
  finally{element.removeAttribute('src');element.load();URL.revokeObjectURL(url);}
  try{
    const context=new OfflineAudioContext(2,48000,48000);
    const decoded=await context.decodeAudioData(await blob.arrayBuffer());
    readback.channels=decoded.numberOfChannels;readback.audioLength=decoded.length;readback.audioMarkers=markers(decoded.getChannelData(0));
  }catch(e){readback.audioError=e.message;}
  return {bytes:Array.from(bytes),online:navigator.onLine,delay,readback};
}

async function run() {
  const executable=process.env.CHROME_PATH ? {executablePath:process.env.CHROME_PATH} : {channel:'chrome'};
  const browser=await chromium.launch({...executable,headless:true,
    args:['--disable-background-networking','--disable-extensions','--mute-audio','--host-resolver-rules=MAP * ~NOTFOUND']});
  let data;
  try {
    const ctx=await browser.newContext({serviceWorkers:'block',offline:true});
    const origin='https://fixture.invalid/';
    await ctx.route('**/*',r=>r.request().url()===origin
      ? r.fulfill({contentType:'text/html',body:'<!doctype html><title>Generated MP4 test</title>'})
      : r.abort());
    const page=await ctx.newPage();
    await page.goto(origin);
    await page.addScriptTag({path:join(__dirname,'fixture-mux.js')});
    data=await page.evaluate(make);
    const {readback:r,online,delay,bytes}=data;
    if (r.videoError || r.audioError)throw Error(r.videoError || r.audioError);
    assert.equal(online,false);
    assert.deepEqual([r.width,r.height,r.duration,r.channels,r.audioLength],[320,180,1,2,48000]);
    assert.deepEqual(r.flashes,[2,11,20]);
    assert.deepEqual(r.audioMarkers.map(m=>m.lag),[0,0,0]);
    assert(r.audioMarkers.every(m=>m.peak>.95));
    console.log('PASS Chrome',browser.version(),bytes.length,'MP4 bytes, measured AAC delay',delay,
      'samples, three markers aligned after browser decode');
  } finally {
    await browser.close();
  }
  // Only after the browser wrote and checked the complete file, run independent native decoders.
  const folder=mkdtempSync(join(tmpdir(),'videobench-proof-'));
  try {
    writeFileSync(join(folder,'browser.mp4'),Buffer.from(data.bytes),{flag:'wx'});
    execFileSync(process.env.PYTHON || 'python3',['-IB',join(__dirname,'verify.py')],
      {cwd:folder,stdio:'inherit',timeout:30000});
  } finally {
    rmSync(folder,{recursive:true,force:true});
  }
}
run().catch(e=>{console.error(e);process.exitCode=1;});
