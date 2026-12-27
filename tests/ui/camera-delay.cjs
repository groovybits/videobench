// SPDX-License-Identifier: LGPL-2.1-or-later
// node tests/ui/camera-delay.cjs or VIDEOBENCH_WEBKIT=1 node tests/ui/camera-delay.cjs
'use strict';
const assert=require('node:assert/strict');
const {readFileSync}=require('node:fs');
const {execFileSync}=require('node:child_process');
const ff=(...args)=>execFileSync('ffmpeg',['-nostdin','-v','error','-n','-threads','2',...args]);
const probe=file=>JSON.parse(execFileSync('ffprobe',['-v','error','-show_entries',
    'stream=codec_name,nb_frames,width,height,duration','-of','json',file])).streams;

require('./local-player.cjs')(async (page,fixture)=>{
    const q=id=>page.locator('#'+id);
    await q('options-open').click();
    await q('auto-preview').uncheck();
    await q('options-close').click();
    const input=fixture('delay-30.mov'),output=fixture('copy.mp4');
    // At 600 ticks per second, 18 ticks delay the first picture by 30 ms.
    ff('-f','lavfi','-i','testsrc2=s=320x180:r=30:d=0.6',
        '-f','lavfi','-i','sine=sample_rate=48000:d=0.64',
        '-vf','settb=1/600,setpts=20*N+floor(N/3)+18',
        '-enc_time_base:v','filter','-fps_mode','passthrough','-video_track_timescale','600','-movie_timescale','600',
        '-c:v','libx264','-threads','2','-bf','2','-pix_fmt','yuv420p',
        '-color_range','tv','-colorspace','bt709','-color_trc','bt709','-color_primaries','bt709','-c:a','aac',input);
    const bytes=readFileSync(input);
    const record=async file=>{
        await q('a').setInputFiles(file);
        await q('encoder-open').click();
        await q('encoder-preflight[data-state=ready]').waitFor({timeout:15000});
        await q('encoder-run').click();
        await q('encoder-stop').waitFor({state:'hidden',timeout:40000});
        return q('encoder-status').textContent();
    };
    const status=await record(input);
    assert.match(status,/Copy ready in B/);
    const [download]=await Promise.all([page.waitForEvent('download'),
        q('encoder-view').getByRole('button',{name:'Save MP4',exact:true}).click()]);
    await download.saveAs(output);
    const [v,a]=probe(output);
    assert.deepEqual([v.width,v.height,v.nb_frames,a.codec_name],[320,180,'18','aac']);
    assert.deepEqual(readFileSync(input),bytes);
    const times=file=>JSON.parse(execFileSync('ffprobe',['-v','error','-select_streams','v:0','-show_entries','frame=pts_time','-of','json',file])).frames.map(f=>Number(f.pts_time));
    const before=times(input),after=times(output);
    assert.equal(before[0],0.03);
    assert.equal(after.length,18);
    assert(after.every((t,i)=>Math.abs(t-before[i]+0.03)<0.000002));
    console.log('PASS real REC to B, 30ms camera edit, 18 VFR times, AAC, deck installed, download and original intact');
},'empty');
