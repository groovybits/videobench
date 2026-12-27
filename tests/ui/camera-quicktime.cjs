// node tests/ui/camera-quicktime.cjs or VIDEOBENCH_WEBKIT=1 node tests/ui/camera-quicktime.cjs
'use strict';
const assert=require('node:assert/strict');
const {readFileSync,writeFileSync}=require('node:fs');
const {execFileSync}=require('node:child_process');
const ff=(...args)=>execFileSync('ffmpeg',['-nostdin','-v','error','-n',...args]);
const probe=(file,stream,fields)=>JSON.parse(execFileSync('ffprobe',['-v','error','-select_streams',stream,
    '-show_data_hash','sha256','-show_entries',fields,'-of','json',file]));
const video=file=>probe(file,'v:0','stream=codec_name,width,height,duration:frame=pts_time');
const audio=file=>probe(file,'a:0','stream=codec_name:packet=pts_time,data_hash');
const pixels=file=>ff('-i',file,'-frames:v','1','-vf','scale=90:120','-pix_fmt','gray','-f','rawvideo','pipe:1');

require('./local-player.cjs')(async (page,fixture)=>{
    const q=id=>page.locator('#'+id), source=fixture('camera.mov');
    ff('-f','lavfi','-i','testsrc2=s=480x360:r=30:d=1','-f','lavfi','-i','sine=sample_rate=48000:d=1',
        '-c:v','libx264','-bf','2','-threads','2','-pix_fmt','yuv420p','-color_range','tv',
        '-colorspace','smpte170m','-color_primaries','bt709','-color_trc','bt709',
        '-x264-params','colorprim=bt709:transfer=bt709:colormatrix=smpte170m','-c:a','aac','-movflags','write_colr',source);
    const raw=readFileSync(source), moov=raw.indexOf('moov'), matrix=raw.indexOf('tkhd',moov)+44;
    assert(moov>raw.indexOf('mdat') && matrix>moov+44);
    [0,65536,0,-65536,0,0,360*65536,0,1<<30].forEach((v,i)=>raw.writeInt32BE(v,matrix+4*i));
    // Extend the video sample entry only. All sample offsets precede the movie index.
    let pos=moov-4,end;
    for(const name of ['moov','trak','mdia','minf','stbl','stsd','avc1']) {
        pos=raw.indexOf(name,pos+4)-4;
        assert(pos>=moov-4);
        end=pos+raw.readUInt32BE(pos);
        raw.writeUInt32BE(end-pos+4,pos);
    }
    const bytes=Buffer.concat([raw.subarray(0,end),Buffer.alloc(4),raw.subarray(end)]);
    const colr=bytes.indexOf('nclc',pos);
    assert(colr>pos && colr<end);
    // MOV muxers can leave primaries and transfer unspecified. Set nclc explicitly.
    bytes.writeUInt16BE(1,colr+4);
    bytes.writeUInt16BE(6,colr+8);
    for(const transfer of [1,13]) for(const preset of ['Balanced','Smaller file']) {
        const name=transfer+'-'+preset, input=fixture(name+'.mov'),output=fixture(name+'.mp4');
        bytes.writeUInt16BE(transfer,colr+6);
        writeFileSync(input,bytes,{flag:'wx'});
        await page.reload();
        await q('options-open').click();
        for(const id of ['auto-preview','auto-audio','auto-vmaf']) await q(id).uncheck();
        await q('options-close').click();
        await q('a').setInputFiles(input);
        await q('encoder-open').click();
        const button=q('quick-panel').getByRole('button',{name:new RegExp(preset)});
        await button.click();
        assert.equal(await button.getAttribute('aria-pressed'),'true');
        await q('encoder-preflight[data-state=ready]').waitFor({timeout:15000});
        await q('encoder-run').click();
        await q('encoder-stop').waitFor({state:'hidden',timeout:40000});
        const status=await q('encoder-status').textContent();
        assert.match(status,/Copy ready in B/,name+' · '+status);
        if(transfer===13) assert.match(status,/rendered by this device/);
        else assert.doesNotMatch(status,/rendered by this device/);
        const [download]=await Promise.all([page.waitForEvent('download'),
            q('encoder-view').getByRole('button',{name:'Save MP4',exact:true}).click()]);
        await download.saveAs(output);
        const before=video(input),after=video(output),v=after.streams[0],aac=audio(output);
        assert.deepEqual([v.codec_name,v.width,v.height,+v.duration,after.frames.length],['h264',360,480,1,30]);
        assert.deepEqual(after.frames.map(f=>f.pts_time),before.frames.map(f=>f.pts_time));
        assert.equal(aac.streams[0].codec_name,'aac');
        assert(aac.packets.length>0);
        assert.deepEqual(aac.packets,audio(input).packets);
        const first=pixels(input),copy=pixels(output);
        assert.equal(copy.length,10800);
        assert(copy.reduce((sum,x,i)=>sum+Math.abs(x-first[i]),0)/copy.length<14,'Check portrait orientation');
        assert.deepEqual(readFileSync(input),bytes);
        console.log('PASS padded portrait MOV',name,'30 picture timestamps and',aac.packets.length,'AAC packets');
    }
},'empty');
