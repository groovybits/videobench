// SPDX-License-Identifier: LGPL-2.1-or-later
// Generated MOV controls only. Run with Node, Playwright, Chrome and FFmpeg.
'use strict';
const assert = require('node:assert/strict');
const {execFileSync} = require('node:child_process');
const {readFileSync,writeFileSync} = require('node:fs');
const run = require('./local-player.cjs');
const ff = (...args) => execFileSync('ffmpeg',
    ['-nostdin','-n','-v','error','-filter_threads','1',...args], {timeout:90000,maxBuffer:4*1024**2});
const probe = file => JSON.parse(execFileSync('ffprobe',['-v','error','-show_entries',
    'stream=codec_type,codec_name,width,height,pix_fmt,time_base,color_range,color_primaries,color_space,color_transfer:stream_side_data=rotation:frame=pts',
    '-of','json',file], {timeout:30000}));
const tags = s => [s.color_range,s.color_primaries,s.color_transfer,s.color_space];
function rawTags(file) {
    // Container nclx tags can mask an inconsistent AVC sequence header.
    const input=ff('-i',file,'-map','0:v:0','-c:v','copy','-bsf:v','h264_mp4toannexb','-f','h264','pipe:1');
    return tags(JSON.parse(execFileSync('ffprobe',['-v','error','-f','h264','-show_entries',
        'stream=color_range,color_primaries,color_transfer,color_space','-of','json','pipe:0'],
        {input,timeout:30000})).streams[0]);
}
function clock({frames,streams:[stream]}) {
    const [n,d] = stream.time_base.split('/').map(Number);
    return frames.map(frame=>Math.round((frame.pts-frames[0].pts)*n*1e6/d));
}

// Ignore rotation metadata in both decoders. Apply only the known fixture turn
// to the original, so a metadata-only fix or a double rotation fails here.
function checkPixels(source, output, turn, count) {
    const samples = (file, rotation) => ff('-noautorotate','-threads','2','-i',file,'-an',
        '-vf',rotation+'scale=90:160:flags=area:in_range=tv:out_range=tv,format=yuv420p',
        '-fps_mode','passthrough','-f','rawvideo','pipe:1');
    const a = samples(source,'transpose='+(turn===-90?'clock':'cclock')+',');
    const b = samples(output,'');
    const area = 90*160, stride = area*3/2;
    assert.equal(a.length,count*stride);
    assert.equal(b.length,a.length);
    let worst = 0;
    for (let base=0; base<a.length; base+=stride) {
        for (const [start,n] of [[0,area],[area,area/4],[area*5/4,area/4]]) {
            let sum = 0;
            for (let i=base+start; i<base+start+n; ++i) sum += Math.abs(a[i]-b[i]);
            worst = Math.max(worst,sum/n);
        }
    }
    assert(worst < 8,'Unexpected upright Y/U/V mean absolute difference '+worst);
    return worst.toFixed(2);
}

process.exitCode=1;
run(async (page, fixture) => {
    const count = 8;
    function movie(name, size, hlg=false, frames=count) {
        const file=fixture(name+'.mov');
        const color=hlg?'color_primaries=bt2020:color_trc=arib-std-b67:colorspace=bt2020nc':
            'color_primaries=bt709:color_trc=bt709:colorspace=bt709';
        ff('-f','lavfi','-i','testsrc2=s='+size+':r=60,format='+(hlg?'yuv420p10le':'yuv420p'),
            '-vf','settb=1/600,setpts=10*N+floor(N/2),setparams=range=tv:'+color,
            '-enc_time_base:v','filter','-fps_mode','passthrough','-frames:v',String(frames),
            '-threads','2','-preset','ultrafast','-crf','16','-bf','0',
            ...(hlg?['-c:v','libx265','-tag:v','hvc1','-x265-params','pools=none:frame-threads=1:log-level=error']:
                ['-c:v','libx264']),file);
        return file;
    }
    function transform(source, turn, name) {
        const file=fixture(name+'.mov');
        ff(...(turn==='mirror'?['-display_hflip']:['-display_rotation',String(turn)]),
            '-i',source,'-map','0:v:0','-c','copy',file);
        return file;
    }
    function translated(source, x) {
        // QuickTime rotates the 640×360 raster clockwise, then shifts the
        // origin right by its coded height in signed 16.16 display units.
        const bytes=readFileSync(source), matrix=Buffer.alloc(36);
        [0,65536,0,-65536,0,0,0,0,1<<30].forEach((n,i)=>matrix.writeInt32BE(n,i*4));
        const offset=bytes.indexOf(matrix);
        assert(offset>0 && offset===bytes.lastIndexOf(matrix),'Expected one generated MOV display matrix');
        bytes.writeInt32BE(x*65536,offset+24);
        const file=fixture('translated-'+x+'.mov');
        writeFileSync(file,bytes,{flag:'wx'});
        return file;
    }
    // Use a dedicated local picker so unrelated deck previews cannot supply pixels.
    await page.evaluate(()=>{
        const input=document.createElement('input');
        input.type='file'; input.hidden=true; input.id='phone-fixture'; document.body.append(input);
    });
    async function encode(source, options={kbps:8000}, cancel=false) {
        await page.locator('#phone-fixture').setInputFiles(source);
        return page.evaluate(async ({settings,cancel})=>{
            const {encodeBrowser}=await import('./quick-encode.js');
            const file=document.getElementById('phone-fixture').files[0];
            const controller=new AbortController();
            const signal=AbortSignal.any([controller.signal,AbortSignal.timeout(120000)]);
            let progress;
            try {
                const result=await encodeBrowser(file,settings,signal,(done,total)=>{
                    progress=[done,total];
                    if (cancel && done===1) controller.abort();
                });
                const encoded=await new Promise((resolve,reject)=>{
                    const reader=new FileReader();
                    reader.onload=()=>resolve(reader.result.split(',')[1]);
                    reader.onerror=()=>reject(reader.error);
                    reader.readAsDataURL(result);
                });
                return {encoded,progress,type:result.type};
            } catch (error) { return {error:error.message,errorName:error.name,progress}; }
        },{settings:options,cancel});
    }
    async function verify(source, turn, size, hlg=false) {
        const before=probe(source), [original]=before.streams, expected=clock(before);
        assert.equal(original.side_data_list.find(d=>d.rotation!=null)?.rotation,turn);
        assert.equal(original.codec_name,hlg?'hevc':'h264');
        assert.equal(original.pix_fmt,hlg?'yuv420p10le':'yuv420p');
        assert.deepEqual(tags(original),hlg?['tv','bt2020','arib-std-b67','bt2020nc']:['tv','bt709','bt709','bt709']);
        assert.equal(expected.length,count);
        assert(Math.abs((expected[2]-expected[1])-expected[1])>1000,'Fixture lost its variable clock');
        const result=await encode(source);
        assert(!result.error,result.error);
        assert.equal(result.type,'video/mp4');
        assert.deepEqual(result.progress,[count,count]);
        const output=fixture(hlg?'out-hlg.mp4':'out-sdr.mp4');
        writeFileSync(output,Buffer.from(result.encoded,'base64'),{flag:'wx'});
        const after=probe(output), [stream]=after.streams, actual=clock(after);
        assert.equal(after.streams.length,1);
        assert.equal(stream.codec_name,'h264');
        assert.equal(stream.pix_fmt,'yuv420p');
        assert.deepEqual([stream.width,stream.height],size);
        assert(!stream.side_data_list?.some(d=>d.rotation),'Export should be upright');
        assert.deepEqual(tags(stream),tags(original));
        assert.deepEqual(rawTags(output),tags(original),'Raw H.264 SPS must match the original color signal');
        assert.equal(actual.length,count);
        assert(actual.every((t,i)=>Math.abs(t-expected[i])<=1),
            'Presentation times changed. Expected '+expected+' µs, got '+actual);
        const error=checkPixels(source,output,turn,count);
        console.log('PASS',original.codec_name,original.color_transfer,turn+'° → upright H.264 8-bit',
            size.join('×'),count+' VFR timestamps, worst plane MAE',error);
    }
    const avc=movie('avc','640x360'), portrait=transform(avc,-90,'portrait');
    const stopped=await encode(portrait,undefined,true);
    assert.equal(stopped.errorName,'AbortError');
    assert.deepEqual(stopped.progress,[1,count]);
    assert(!stopped.encoded);
    await verify(translated(portrait,360),-90,[360,640]);
    await verify(transform(movie('hevc','3840x2160',true),90,'uhd'),90,[1080,1920],true);
    const plain=fixture('untagged.mov');
    ff('-f','lavfi','-i','testsrc2=s=640x360:r=24','-frames:v','4','-c:v','libx264',plain);
    const copy=await encode(transform(plain,180,'upside-down'));
    assert(!copy.error,copy.error);
    const raw=Buffer.from(copy.encoded,'base64');
    assert(!raw.includes(Buffer.from('nclx')),'Untagged MOV must not gain a claimed color profile');
    const untagged=fixture('untagged.mp4');
    writeFileSync(untagged,raw,{flag:'wx'});
    assert.deepEqual(rawTags(untagged).slice(1),[undefined,undefined,undefined]);
    for (const invalid of [transform(avc,45,'tilted'),transform(avc,'mirror','mirror'),translated(portrait,359)]) {
        const refusal=await encode(invalid);
        assert.match(refusal.error,/transform|rotation|mirror|orientation|right.angle/i);
    }
    assert.match((await encode(movie('wide','3842x1080',false,2))).error,/size|bounds|3840|dimensions|limit/i);
    assert.match((await encode(avc,{kbps:4000,width:361,height:640})).error,/even|dimension/i);
    console.log('PASS SPS colors, cancellation, translated rotation and refusal of tilt, reflection, shift and invalid sizes');
    process.exitCode=0;
});
