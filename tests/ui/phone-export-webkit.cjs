// SPDX-License-Identifier: LGPL-2.1-or-later
// Exercise the real player controls in mobile-layout WebKit with generated video.
// Run from the checkout root with Playwright WebKit, FFmpeg with libx265 and FFprobe.
'use strict';
const {webkit}=require('playwright');
const {once}=require('node:events'),assert=require('node:assert/strict'),os=require('node:os');
const {execFileSync:exec,spawn}=require('node:child_process'),{join}=require('node:path');
const {mkdtempSync,rmSync}=require('node:fs');
(async()=>{
const tmp=mkdtempSync(join(os.tmpdir(),'videobench-phone-check-'));
const src=join(tmp,'source.mov'), mov=join(tmp,'camera.mov');
const revision='0123456789abcdef'.repeat(2)+'01234567';
const server=spawn('python3',['-B','tools/serve.py','--port','0'],{stdio:['ignore','pipe','inherit'],env:{...process.env,VIDEOBENCH_REVISION:revision}});
let b;
try {
 const [url]=await once(require('node:readline').createInterface({input:server.stdout}),'line',{signal:AbortSignal.timeout(8000)});
 assert.match(url,/^http:\/\/127\.0\.0\.1:\d+\/videobench\/$/);
 b=await webkit.launch();
 const p=await b.newPage({viewport:{width:390,height:844},hasTouch:true,isMobile:true,serviceWorkers:'block',acceptDownloads:true});
 p.on('pageerror',e=>console.error(e.message));
 await p.goto(url);
 for(const width of [320,375,390,430,768,1280]) {
  await p.setViewportSize({width,height:844});
  const badge=p.locator('#player-version');
  const pos=await badge.boundingBox();
  const label=await badge.innerText();
  assert.equal(label,await p.locator('body').getAttribute('data-player-build'));
  assert(label.endsWith('+'+revision.slice(0,8)));
  const bounds=await p.locator('header').evaluate(el=>[el.scrollWidth,el.clientWidth]);
  console.log(width,label,!!pos,bounds);
  assert(bounds[0]<=bounds[1]+1);
  assert(pos && pos.x>=0 && pos.x+pos.width<=width);
 }
 await p.setViewportSize({width:390,height:844});
 function ff(...args){exec('ffmpeg',['-v','error','-nostdin','-n','-filter_threads','1',...args],{timeout:90000})}
 ff('-f','lavfi','-i','testsrc2=s=1280x720:r=30,format=yuv420p10le','-t','24','-vf','setparams=range=tv:color_primaries=bt2020:color_trc=arib-std-b67:colorspace=bt2020nc','-c:v','libx265','-x265-params','pools=2:frame-threads=1:log-level=error','-preset','ultrafast','-crf','27','-tag:v','hvc1',src);
 ff('-display_rotation','-90','-i',src,'-map','0:v','-c','copy','-tag:v','hvc1',mov);
 const tags=JSON.parse(exec('ffprobe',['-v','error','-select_streams','v:0','-show_entries','stream=color_range,color_space,color_transfer,color_primaries','-of','json',mov])).streams[0];console.log('Source',tags);assert.equal(tags.color_transfer,'arib-std-b67');
 // No color profile can be inferred from BT.2020 matrix coefficients alone.
 const partial=join(tmp,'incomplete.mov');
 ff('-f','lavfi','-i','testsrc2=s=640x360:r=30,format=yuv420p10le','-frames:v','4',
    '-vf','setparams=range=tv:colorspace=bt2020nc','-c:v','libx265',
    '-x265-params','pools=2:frame-threads=1:log-level=error','-tag:v','hvc1',partial);
 await p.locator('#a').setInputFiles(partial);
 await p.locator('#encoder-open').click();
    await require('./encoder-panels.cjs').quick(p);
 await p.locator('#encoder-run').click();
 await p.locator('#encoder-stop').waitFor({state:'hidden',timeout:30000});
 assert.match(await p.locator('#encoder-status').innerText(),/Opening the video decoder.*HEVC.*Color tags/);
 await p.locator('#encoder-close').click();
 await p.locator('#a').setInputFiles(mov);
 await p.locator('#encoder-open').click();
    await require('./encoder-panels.cjs').quick(p);
 await p.locator('#encoder-run').click();
 await p.locator('#encoder-stop').waitFor({state:'hidden',timeout:160000});
 const msg=await p.locator('#encoder-status').innerText();
 console.log('WebKit UI',msg);assert.match(msg,/Copy ready in B/);
 const [out]=await Promise.all([p.waitForEvent('download'),p.getByText('Save MP4',{exact:true}).click()]);
 const info=JSON.parse(exec('ffprobe',['-v','error','-select_streams','v:0','-count_frames','-show_entries','stream=codec_name,width,height,color_transfer,nb_read_frames','-of','json',await out.path()])).streams[0];
 console.log('Output',info);
 assert.equal(info.color_transfer,tags.color_transfer);
 assert.deepEqual([info.codec_name,info.width,info.height,info.nb_read_frames],['h264',720,1280,'720']);
} finally{server.kill();await b?.close();rmSync(tmp,{recursive:true,force:true})}
})().catch(e=>{console.error(e);process.exitCode=1});
