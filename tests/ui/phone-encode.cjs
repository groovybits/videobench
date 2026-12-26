// SPDX-License-Identifier: LGPL-2.1-or-later
// Synthetic inputs. Add --webkit for the phone-sized WebKit picker test.
'use strict';
const assert = require('node:assert/strict');
const {execFileSync} = require('node:child_process');
const {readFileSync,writeFileSync} = require('node:fs');
const run = process.argv.includes('--webkit')?require('./phone-webkit.cjs'):require('./local-player.cjs');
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
    function prores(name,hlg) {
        const file=fixture(name+'.mov');
        const color=hlg?'color_primaries=bt2020:color_trc=arib-std-b67:colorspace=bt2020nc':
            'color_primaries=bt709:color_trc=bt709:colorspace=bt709';
        ff('-f','lavfi','-i','testsrc2=s=640x360:r=60,format=yuv422p10le',
            '-vf','settb=1/600,setpts=10*N+floor(N/2),setparams=range=tv:'+color,
            '-enc_time_base:v','filter','-fps_mode','passthrough','-frames:v',String(count),
            '-threads','2','-c:v','prores_ks','-profile:v','3','-movflags','write_colr',file);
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
        const file=source+'-translated-'+x+'.mov';
        writeFileSync(file,bytes,{flag:'wx'});
        return file;
    }
    // Use a dedicated local picker so unrelated deck previews cannot supply pixels.
    await page.evaluate(()=>{
        const input=document.createElement('input');
        input.type='file'; input.hidden=true; input.id='phone-fixture'; document.body.append(input);
    });
    async function encode(source, options={kbps:8000}, cancel=false,limited=false) {
        await page.locator('#phone-fixture').setInputFiles(source);
        return page.evaluate(async ({settings,cancel,limited})=>{
            const {encodeBrowser}=await import('./quick-encode.js');
            const file=document.getElementById('phone-fixture').files[0];
            const controller=new AbortController();
            const signal=AbortSignal.any([controller.signal,AbortSignal.timeout(120000)]);
            let progress;
            const stages=[], supported=VideoEncoder.isConfigSupported;
            if (limited) VideoEncoder.isConfigSupported=async config=>{
                if (config.codec==='avc1.42002a') throw new TypeError('Profile unavailable');
                if (config.height>1280 || config.latencyMode==='quality') return {supported:false};
                return supported.call(VideoEncoder,config);
            };
            try {
                const result=await encodeBrowser(file,settings,signal,(done,total)=>{
                    progress=[done,total];
                    if (cancel && done===1) controller.abort();
                },(stage,detail)=>{if(stage==='preparing')stages.push(detail);});
                const encoded=await new Promise((resolve,reject)=>{
                    const reader=new FileReader();
                    reader.onload=()=>resolve(reader.result.split(',')[1]);
                    reader.onerror=()=>reject(reader.error);
                    reader.readAsDataURL(result);
                });
                return {encoded,progress,type:result.type,stages};
            } catch (error) { return {error:error.message,errorName:error.name,progress}; }
            finally { if (limited) VideoEncoder.isConfigSupported=supported; }
        },{settings:options,cancel,limited});
    }
    function tagged(name,signal,...options) {
        const file=fixture(name+'.mov');
        ff('-f','lavfi','-i','testsrc2=s=640x360:r=30','-frames:v',String(count),
            '-vf','setparams='+signal,'-c:v','libx264','-threads','2','-crf','16','-movflags','write_colr',...options,file);
        return file;
    }
    const srgb='color_primaries=bt709:color_trc=iec61966-2-1:colorspace=bt709';
    for (const [name,profile] of [['srgb',srgb],['p3','color_primaries=smpte432:color_trc=bt709:colorspace=bt709'],
        ['sd','color_primaries=smpte170m:color_trc=smpte170m:colorspace=smpte170m']]) {
        const original=tagged(name,'range=tv:'+profile);
        const source=translated(transform(original,-90,name+'-rotated'),360);
        const result=await encode(source);
        assert(!result.error,name+' '+result.error);
        const out=fixture(name+'-copy.mp4');
        writeFileSync(out,Buffer.from(result.encoded,'base64'),{flag:'wx'});
        const after=probe(out), before=probe(source);
        assert.deepEqual(clock(after),clock(before));
        assert.deepEqual([after.streams[0].width,after.streams[0].height],[360,640]);
        assert.deepEqual(tags(after.streams[0]),tags(before.streams[0]));
        assert.deepEqual(rawTags(out),tags(before.streams[0]));
        console.log('PASS rotated AVC',name,'original tags and clock, worst plane MAE',checkPixels(source,out,-90,count));
    }
    const conflict=readFileSync(fixture('srgb.mov'));
    const colr=conflict.indexOf('nclc');
    assert(colr>0);
    conflict.writeUInt16BE(1,colr+6);
    const mismatch=fixture('conflicting.mov');
    writeFileSync(mismatch,conflict,{flag:'wx'});
    for(const invalid of [mismatch,
        tagged('repeated','range=tv:'+srgb,'-x264-params','repeat-headers=1'),
        tagged('pq','range=tv:color_primaries=bt2020:color_trc=smpte2084:colorspace=bt2020nc')]) {
        const result=await encode(invalid);
        assert.match(result.error,/color|profile|range/i);
        assert(!result.encoded);
    }
    console.log('PASS refused conflicting AVC, inline parameter sets and PQ');
    const partial=tagged('partial','range=tv:color_primaries=bt709:colorspace=bt709');
    const partialCopy=await encode(partial);
    assert(!partialCopy.error,partialCopy.error);
    assert(!Buffer.from(partialCopy.encoded,'base64').includes(Buffer.from('nclx')),
        'Incomplete SDR metadata must not become an explicit BT.709 claim');
    // QuickTime nclc has no range bit. Author the container separately from
    // the AVC VUI to cover cameras that only describe color in one place.
    const names={1:'bt709',6:'smpte170m',13:'iec61966-2-1'};
    const planeBytes=file=>ff('-noautorotate','-threads','2','-i',file,'-an',
        '-fps_mode','passthrough','-c:v','rawvideo','-pix_fmt','+','-f','rawvideo','pipe:1');
    function checkPlanes(source,output,full) {
        // Decode without a pixel format conversion, including yuvj420p.
        // Verify numeric conversion rather than trusting a changed range tag.
        const a=planeBytes(source), b=planeBytes(output);
        const area=360*480, stride=area*3/2;
        assert.equal(a.length,count*stride);
        assert.equal(b.length,a.length);
        let worst=0;
        for(let base=0;base<a.length;base+=stride) {
            for(const [start,n] of [[0,area],[area,area/4],[area*5/4,area/4]]) {
                let error=0, unchanged=0;
                for(let i=base+start;i<base+start+n;++i) {
                    const expected=!full?a[i]:start===0?16+Math.round(a[i]*219/255):
                        128+Math.round((a[i]-128)*224/255);
                    error+=Math.abs(b[i]-expected);
                    unchanged+=Math.abs(b[i]-a[i]);
                }
                if(full) assert(error<unchanged/2,'A range relabel is not a sample conversion');
                worst=Math.max(worst,error/n);
            }
        }
        assert(worst<3,'Unexpected portrait Y/U/V plane MAE '+worst);
        return worst.toFixed(2);
    }
    async function portraitSDR(name,outer,inner,expected,full=false) {
        const mov=fixture(name+'.mov');
        const signal=inner?['-vf','setparams=range='+(full?'pc':'tv')+
            ':color_primaries='+inner[0]+':color_trc='+inner[1]+':colorspace='+inner[2]]:[];
        ff('-f','lavfi','-i','testsrc2=s=360x480:r=30','-frames:v',String(count),
            ...signal,'-c:v','libx264','-threads','2','-crf','16','-movflags','write_colr',mov);
        const data=readFileSync(mov), pos=data.indexOf('nclc');
        assert(pos>0 && pos===data.lastIndexOf('nclc') && data.readUInt32BE(pos-8)===18);
        assert.equal(data.toString('ascii',pos-4,pos),'colr');
        outer.forEach((v,i)=>data.writeUInt16BE(v,pos+4+2*i));
        const source=fixture(name+'-camera.mov');
        writeFileSync(source,data,{flag:'wx'});
        const vui=inner?[full?'pc':'tv',...inner.map(v=>names[v])]:Array(4).fill(undefined);
        assert.deepEqual(rawTags(source),vui,'Unexpected source AVC VUI for '+name);
        const before=probe(source), result=await encode(source);
        assert(!result.error,name+' '+result.error);
        assert.deepEqual(result.progress,[count,count]);
        const label=(full?'Full to limited SDR':'Original SDR')+' · '+expected.join('-');
        assert(result.stages.some(stage=>stage.includes(label)),name+' stages '+result.stages);
        const out=fixture(name+'-copy.mp4'), bytes=Buffer.from(result.encoded,'base64');
        writeFileSync(out,bytes,{flag:'wx'});
        const box=bytes.indexOf('nclx');
        assert(box>0 && box===bytes.lastIndexOf('nclx'));
        assert.deepEqual([4,6,8].map(i=>bytes.readUInt16BE(box+i)),expected);
        assert.equal(bytes[box+10],0,'The output nclx must signal limited range');
        const after=probe(out), [stream]=after.streams;
        assert.deepEqual([stream.codec_name,stream.width,stream.height,stream.pix_fmt],['h264',360,480,'yuv420p']);
        assert.deepEqual(clock(after),clock(before));
        const outputTags=['tv',...expected.map(v=>names[v])];
        assert.deepEqual(tags(stream),outputTags);
        assert.deepEqual(rawTags(out),outputTags,'Check SPS independently of the container');
        console.log('PASS 360×480',name,label,'clock and tags, worst plane MAE',checkPlanes(source,out,full));
    }
    await portraitSDR('nclc-116',[1,1,6],null,[1,1,6]);
    await portraitSDR('nclc-616',[6,1,6],null,[6,1,6]);
    await portraitSDR('partial-transfer',[1,2,6],[1,2,6],[1,2,6]);
    await portraitSDR('partial-primaries',[2,1,6],null,[2,1,6]);
    await portraitSDR('split-tags',[2,1,6],[1,2,6],[1,1,6]);
    await portraitSDR('full-116',[1,1,6],[1,1,6],[1,1,6],true);
    await portraitSDR('full-srgb',[1,13,1],[1,13,1],[1,13,1],true);
    async function verify(source, turn, size, hlg=false, codec=hlg?'hevc':'h264') {
        const before=probe(source), [original]=before.streams, expected=clock(before);
        assert.equal(original.side_data_list.find(d=>d.rotation!=null)?.rotation,turn);
        assert.equal(original.codec_name,codec);
        assert.equal(original.pix_fmt,codec==='prores'?'yuv422p10le':hlg?'yuv420p10le':'yuv420p');
        assert.deepEqual(tags(original),hlg?['tv','bt2020','arib-std-b67','bt2020nc']:['tv','bt709','bt709','bt709']);
        assert.equal(expected.length,count);
        assert(Math.abs((expected[2]-expected[1])-expected[1])>1000,'Fixture lost its variable clock');
        const result=await encode(source);
        assert(!result.error,result.error);
        assert.equal(result.type,'video/mp4');
        assert.deepEqual(result.progress,[count,count]);
        const output=fixture(codec+(hlg?'out-hlg.mp4':'out-sdr.mp4'));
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
    for (const hlg of [false,true]) {
        const source=prores('pro-'+hlg,hlg);
        await verify(transform(source,-90,'pro-portrait-'+hlg),-90,[360,640],hlg,'prores');
    }
    // Test direct MP4 HEVC and the H.264 encoder fallback separately.
    const hevc=movie('standard-hevc','1920x1080',true);
    const mp4=fixture('rotated-hevc.mp4');
    ff('-display_rotation','-90','-i',hevc,'-c','copy','-tag:v','hvc1',mp4);
    const denied=await encode(mp4,{kbps:4000,width:1080,height:1920},false,true);
    assert.match(denied.error,/No H.264 encoder accepted 1080 × 1920/);
    const smaller=await encode(mp4,{kbps:4000},false,true);
    assert(!smaller.error,smaller.error);
    assert(smaller.stages.some(v=>v.includes('720 × 1280 · Auto fit · Low latency')));
    const scaled=fixture('scaled.mp4');
    writeFileSync(scaled,Buffer.from(smaller.encoded,'base64'),{flag:'wx'});
    const after=probe(scaled);
    assert.deepEqual([after.streams[0].width,after.streams[0].height],[720,1280]);
    assert.deepEqual(rawTags(scaled),tags(probe(mp4).streams[0]));
    const originalTimes=clock(probe(mp4));
    assert.equal(after.frames.length,originalTimes.length);
    assert(clock(after).every((t,i)=>Math.abs(t-originalTimes[i])<=1));
    checkPixels(mp4,scaled,-90,count);
    console.log('PASS HEVC MP4 with simulated encoder restrictions, explicit size refusal and automatic fit');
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
    const unknown=fixture('unsupported.mov'), dual=fixture('two-tracks.mov'), long=fixture('sixty.mov');
    ff('-i',avc,'-c:v','mpeg4',unknown);
    assert.match((await encode(unknown)).error,/recording uses mp4v/);
    ff('-i',avc,'-map','0:v','-map','0:v','-c:v','copy',dual);
    assert.match((await encode(dual)).error,/2 video tracks/);
    ff('-f','lavfi','-i','color=s=320x180:r=60:d=61','-c:v','libx264','-preset','ultrafast',long);
    const prefix=await encode(transform(long,90,'portrait-minute'),{kbps:1500});
    assert(!prefix.error,prefix.error);
    assert.deepEqual(prefix.progress,[3600,3600]);
    console.log('PASS actionable codec, video track count and 60 fps portrait recording limit');
    process.exitCode=0;
});
