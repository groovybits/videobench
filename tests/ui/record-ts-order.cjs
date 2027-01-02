// node tests/ui/record-ts-order.cjs transport.wasm [--reverse] [--letter] [--same] [--source] · H.264 WebCodecs, ffmpeg with libx264, ffprobe
'use strict';
const assert=require('node:assert/strict');
const {execFileSync}=require('node:child_process');
const {createHash}=require('node:crypto');
const {readFileSync}=require('node:fs');
const {advanced}=require('./encoder-panels.cjs');
const digest=file=>createHash('sha256').update(readFileSync(file)).digest('hex');
const sourceRate=process.argv.includes('--source');
const [from,to]=sourceRate || process.argv.includes('--same')?[24,24]:process.argv.includes('--reverse')?[50,24]:[24,50];
const transport=process.argv[2];
const letter=sourceRate || process.argv.includes('--same') || process.argv.includes('--letter'), [width,height]=letter?[352,288]:[640,360];
assert(transport && !transport.startsWith('-'),'Supply the pinned local transport.wasm file.');
require('./local-player.cjs')(async(p,file)=>{
  const q=id=>p.locator('#'+id);
  const input=file('source.mp4'),output=file('encode.ts'),json=file('score.json');
  const download=async(button,target)=>{
    const pending=p.waitForEvent('download',{timeout:15000});
    await button.click();
    const saved=await pending;
    await saved.saveAs(target);
    return saved.suggestedFilename();
  };
  await p.setViewportSize({width:390,height:844});
  await q('options-open').click();
  for(const id of ['auto-preview','auto-ai','auto-audio','auto-mux'])await q(id).uncheck();
  await q('auto-vmaf').check();
  await q('options-close').click();
  execFileSync('ffmpeg',['-nostdin','-n','-v','error','-filter_threads','1','-f','lavfi','-i','testsrc2=s=1280x720:r='+from+':d=2',
      '-f','lavfi','-i','aevalsrc=0.12*sin(2*PI*440*t)|0.12*sin(2*PI*880*t):s=48000:d=2:c=stereo',
      '-vf','setparams=range=limited:color_primaries=bt709:color_trc=bt709:colorspace=bt709',
      '-c:v','libx264','-pix_fmt','yuv420p','-preset','veryfast','-threads:v','1','-crf','16','-bf','0','-g','48',
      '-c:a','aac','-b:a','128k','-metadata:s:a:0','language=eng','-movflags','+faststart+write_colr',input],{timeout:30000});
  const original=digest(input);
  const swapped=file('other.ts');
  execFileSync('ffmpeg',['-nostdin','-n','-v','error','-i',input,'-map','0:v:0','-map','0:a:0',
      '-c','copy','-mpegts_service_id','101','-streamid','0:256','-streamid','1:257',swapped],{timeout:30000});
  await q('a').setInputFiles(input);
  await q('format-a').filter({hasText:from+' fps'}).waitFor();
  await q('options-open').click();
  await q('auto-preview').check();
  await q('options-close').click();
  await q('encoder-open').click();
  await advanced(p);
  await q('delivery-preset').selectOption('15');
  assert.equal(await q('out-container').inputValue(),'ts');
  await q('out-size').selectOption('custom');
  await q('out-width').fill(String(width));
  await q('out-height').fill(String(height));
  if (sourceRate) assert.equal(await q('out-fps').inputValue(),'source');
  else await q('out-fps').selectOption(String(to));
  await q('out-bitrate').fill('500');
  await q('out-bitrate').blur();
  await p.locator('#delivery-to-b:enabled').waitFor({timeout:14000});
  await q('delivery-to-b').focus();await q('delivery-to-b').press('Enter');
  const save=q('encoder-view').getByRole('button',{name:'Save TS',exact:true});
  await save.waitFor({timeout:55000});
  const filename=await download(save,output);
  await q('record-return').click();
  await p.locator('#vmaf-strip:is([data-state=success],[data-state=error])').waitFor({timeout:100000});
  assert.equal(await q('vmaf-strip').getAttribute('data-state'),'success',await q('vmaf-state').textContent());
  await q('tab-vmaf').click();
  await q('vmaf-inspect').click();
  await download(q('vmaf-json'),json);
  await q('vmaf-close').click();
  assert.equal(digest(input),original);
  assert.equal(await q('ts-video-b').inputValue(),'101:256');
  const {alignment,frames,source_sha256,working}=JSON.parse(readFileSync(json,'utf8'));
  assert.deepEqual(source_sha256,[original,digest(output)]);
  const {programs,streams,frames:decoded}=JSON.parse(execFileSync('ffprobe',['-v','error','-threads','1',
      '-show_entries','program=program_id:stream=id,codec_name,width,height,time_base,start_pts:stream_tags=language:frame=media_type,pts',
      '-of','json',output],{timeout:30000}));
  assert.deepEqual(programs.map(p=>p.program_id),[101]);
  assert.deepEqual(streams.map(s=>[Number(s.id),s.codec_name,s.time_base]),[[256,'h264','1/90000'],[257,'aac','1/90000']]);
  assert.equal(streams[1].tags.language,'eng');
  assert.deepEqual([streams[0].width,streams[0].height],[width,height]);
  assert.deepEqual(working.active_picture_b,letter?[0,44,352,198]:undefined);
  assert.deepEqual(working.pad,[[0,0,0,0],[0,0,0,0]]);
  const pts=kind=>decoded.filter(f=>f.media_type===kind).map(f=>f.pts);
  const video=pts('video'),audio=pts('audio');
  assert.equal(video.length,2*to);
  assert.equal(video[0]-audio[0],1920);
  assert(video.every((t,i)=>t-video[0]===i*90000/to));
  assert.deepEqual(alignment.times_us[1],video.map(t=>Math.round(t*100/9)-Math.round(video[0]*100/9)));
  const sources=Array.from({length:2*to},(_,i)=>Math.floor(i*from/to));
  const pairs=sources.flatMap((a,b)=>a===sources[b-1]?[]:[[a,b]]);
  const repeated=2*to-pairs.length, dropped=2*from-pairs.length;
  assert.deepEqual(alignment.pairs,pairs);
  assert.deepEqual(alignment.provenance,{schema:'videobench.encode-order.v1',sources,repeated,dropped});
  assert.deepEqual([alignment.reference_count,alignment.candidate_count],[2*from,2*to]);
  assert.equal(frames.length,pairs.length);
  assert(frames.every(f=>Number.isFinite(f.metrics.neg)));
  await q('tab-report').click();
  await q('mode-wipe').click();
  if(await q('timeline').inputValue()!=='1')await q('rewind').click();
  assert.equal(await q('timeline').getAttribute('max'),String(pairs.length));
  const check=async()=>{
    const position=Number(await q('timeline').inputValue())-1;
    const indices=await Promise.all(['a','b'].map(async side=>Number((await q('clock-'+side).innerText()).match(/\d+/)[0])-1));
    assert.deepEqual(indices,pairs[position]);
    assert.match(await q('details').innerText(),/Encoder order/);
    return position;
  };
  assert.equal(await check(),0);
  await q('next').click();
  assert.equal(await check(),1);
  await q('play').click();
  await p.waitForFunction(()=>document.getElementById('timeline').valueAsNumber>=4);
  await q('play').click();
  assert(await check()>1);
  await q('options-open').click();
  for(const id of ['auto-preview','auto-vmaf'])await q(id).uncheck();
  await q('options-close').click();
  // Neither a new File with the exact bytes nor a substitute with the same
  // name and service is entitled to the original take's encoder receipt.
  for (const path of [output,swapped]) {
    await q('ts-scan-b').setInputFiles({name:filename,mimeType:'video/mp2t',buffer:readFileSync(path)});
    await p.waitForFunction(()=>document.getElementById('ts-video-b').value==='101:256' &&
      !document.getElementById('compare').disabled);
    await q('vmaf-strip').waitFor({state:'hidden'});
    assert.equal(await q('report-quality').textContent(),'');
    await q('tab-vmaf').click();
    await q('vmaf-inspect').click();
    await q('vmaf-file').setInputFiles(json);
    await q('vmaf-feedback[data-state=error]').waitFor();
    // The active encode receipt is checked before content hashes. A new
    // File has no such receipt even if the TS bytes happen to be identical.
    assert.match(await q('vmaf-state').textContent(),/original active encode/);
    assert.equal(await q('report-quality').textContent(),'');
    // A stopped/retry notice is allowed. No measurements or export should survive.
    assert.equal(await q('vmaf-readings').textContent(),'');
    assert(await q('vmaf-json').evaluate(button=>button.hidden));
    await q('vmaf-close').click();
  }
  console.log('PASS TS',from,'to',sourceRate?'Source':to,'fps, verified saved clocks, paired review, automatic score and stale refusals');
},'empty',null,transport);
