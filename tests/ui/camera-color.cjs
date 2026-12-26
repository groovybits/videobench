// SPDX-License-Identifier: LGPL-2.1-or-later
// node tests/ui/camera-color.cjs or VIDEOBENCH_WEBKIT=1 node tests/ui/camera-color.cjs
'use strict';
const assert=require('node:assert/strict');
const {readFileSync,writeFileSync}=require('node:fs');
const {execFileSync}=require('node:child_process');
const ff=(...args)=>execFileSync('ffmpeg',['-nostdin','-v','error','-n','-threads','2',...args]);
const probe=file=>JSON.parse(execFileSync('ffprobe',['-v','error','-show_entries',
    'stream=codec_name,nb_frames,width,height,duration','-of','json',file])).streams;

require('./local-player.cjs')(async (page,fixture)=>{
    const q=id=>page.locator('#'+id);
    await q('options-open').click();
    await q('auto-preview').uncheck();
    await q('options-close').click();
    const master=fixture('landscape.mov'),input=fixture('portrait.mov'),output=fixture('copy.mp4');
    ff('-f','lavfi','-i','testsrc2=s=480x360:r=30','-f','lavfi','-i','sine=sample_rate=48000',
        '-t','1','-c:v','libx264','-bf','2','-pix_fmt','yuv420p','-color_range','tv',
        '-colorspace','smpte170m','-color_primaries','bt709','-color_trc','bt709','-x264-params','colorprim=bt709:transfer=bt709:colormatrix=smpte170m','-c:a','aac',master);
    ff('-display_rotation','-90','-i',master,'-c','copy','-movflags','write_colr',input);
    // An origin shift paired with an exact clockwise rotation. The container
    // and bitstream disagree about the SDR transfer function.
    const bytes=readFileSync(input),matrix=Buffer.alloc(36);
    [0,65536,0,-65536,0,0,0,0,1<<30].forEach((n,i)=>matrix.writeInt32BE(n,i*4));
    const tk=bytes.indexOf(matrix), colr=bytes.indexOf('nclc');
    assert(tk>0 && colr>0);
    bytes.writeInt32BE(360*65536,tk+24);
    bytes.writeUInt16BE(13,colr+6);
    writeFileSync(input,bytes);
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
    assert.match(status,/rendered by this device/);
    const [download]=await Promise.all([page.waitForEvent('download'),
        q('encoder-view').getByRole('button',{name:'Save MP4',exact:true}).click()]);
    await download.saveAs(output);
    const [v,a]=probe(output);
    assert.deepEqual([v.width,v.height,v.nb_frames,+v.duration,a.codec_name],[360,480,'30',1,'aac']);
    assert.deepEqual(readFileSync(input),bytes);
    const pixels=file=>ff('-i',file,'-frames:v','1','-vf','scale=90:120','-pix_fmt','gray','-f','rawvideo','pipe:1');
    const first=pixels(input),copy=pixels(output);
    assert.equal(copy.length,10800);
    const error=copy.reduce((total,v,i)=>total+Math.abs(v-first[i]),0)/copy.length;
    assert(error<14,'Unexpected orientation or luma error '+error);
    console.log('PASS 360 × 480 display conversion, H.264 + AAC, original retained, luma MAE',error.toFixed(2));
    await q('encoder-close').click();
    const hdr=fixture('hdr.mov');
    bytes.writeUInt16BE(16,colr+6);
    writeFileSync(hdr,bytes,{flag:'wx'});
    assert.match(await record(hdr),/Encoding stopped.*MOV color tags \d+-16-\d+/i);
    assert.equal(await q('encoder-view').getByRole('button',{name:'Save MP4',exact:true}).count(),0);
    console.log('PASS conflicting HDR transfer tags kept out of SDR conversion');
},'empty');
