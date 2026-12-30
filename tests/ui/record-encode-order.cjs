// node tests/ui/record-encode-order.cjs [--reverse] · H.264 WebCodecs, ffmpeg with libx264, ffprobe
// Also try --hevc or --av1 [--reverse | --source] with a compatible Main encoder.
// Verify a real export, automatic report and paired monitor.
'use strict';
const assert=require('node:assert/strict');
const {execFileSync}=require('node:child_process');
const {createHash}=require('node:crypto');
const {readFileSync}=require('node:fs');
const {advanced}=require('./encoder-panels.cjs');
const digest=file=>createHash('sha256').update(readFileSync(file)).digest('hex');
const hevc=process.argv.includes('--hevc'), av1=process.argv.includes('--av1'), extended=hevc || av1;
const source=process.argv.includes('--source');
assert(!(hevc && av1),'Choose one codec.');
const reverse=process.argv.includes('--reverse'), seconds=extended?2:4;
assert(!source || (extended && !reverse),'Use --source with --hevc or --av1 without --reverse.');
const [from,to]=reverse?[extended?50:60,24]:[24,source?24:extended?50:60];

// A white vertical stripe marks the first and last active rows. Seven binary
// cells across the middle identify up to 100 distinct source pictures.
const markers=['drawbox=x=0:y=0:w=64:h=ih:c=white:t=fill',
    'drawbox=x=80:y=320:w=1120:h=80:c=black:t=fill',
    ...Array.from({length:7},(_,k)=>'drawbox=x='+(80+k*160)+":y=320:w=80:h=80:c=white:t=fill:enable='bitand(n,"+(1<<k)+")'")];
function verifyMain(input,output,receipt,sources) {
    const probe=(path,stream,keys)=>JSON.parse(execFileSync('ffprobe',['-v','error','-threads','1',
        '-select_streams',stream,'-show_data_hash','sha256','-show_entries',keys,'-of','json',path]));
    const audio=path=>probe(path,'a:0','stream=codec_name,channels,sample_rate,start_pts,time_base,duration_ts:stream_tags=language:packet=data_hash,pts,duration:packet_side_data=skip_samples,discard_padding');
    const sound=audio(input);
    assert(sound.packets.length>90);
    const [track]=sound.streams;
    assert.deepEqual([track.codec_name,track.channels,track.sample_rate,track.start_pts,track.tags.language],
        ['aac',2,'48000',0,'eng']);
    assert(sound.packets.every(row=>/^SHA256:[a-f0-9]{64}$/.test(row.data_hash)));
    assert.deepEqual(audio(output),sound,'AAC packet data, clock, edits or language changed');
    const {streams:[v],frames}=probe(output,'v:0','stream=codec_name,codec_tag_string,profile,level,width,height,color_space,color_range,color_primaries,color_transfer,pix_fmt,time_base,duration_ts:frame=key_frame,pts,pkt_size');
    assert.deepEqual([v.codec_name,v.codec_tag_string,v.profile,v.width,v.height],[av1?'av1':'hevc',av1?'av01':'hvc1','Main',352,288]);
    assert.deepEqual([v.color_space,v.color_range,v.color_primaries,v.color_transfer,v.pix_fmt],['bt709','tv','bt709','bt709','yuv420p']);
    const [tick,hz]=v.time_base.split('/').map(Number);
    assert.equal(v.duration_ts*tick,seconds*hz);
    assert.equal(frames.length,sources.length);
    const keys=frames.flatMap((f,i)=>f.key_frame?[i]:[]);
    assert.equal(keys[0],0);
    const gop=Math.max(...keys.map((k,i)=>(keys[i+1]??frames.length)-k));
    assert(gop<=24);
    const kbps=frames.reduce((n,f)=>n+Number(f.pkt_size),0)*8/seconds/1000;
    if(av1) assert(receipt.includes('Level '+(2+Math.floor(v.level/4))+'.'+v.level%4+' · 8-bit 4:2:0 · Limited BT.709 · av01.'));
    else assert(receipt.includes('MP4 Level '+(v.level/30).toFixed(1)+' · 8-bit 4:2:0 · Limited BT.709 · hvc1.'));
    assert(receipt.includes('500 kb/s target') && receipt.includes(kbps.toFixed(1)+' kb/s video average'));
    assert(receipt.includes('Maximum keyframe intervalMeasured'+gop+' frames'));
    assert(receipt.includes(frames.length+(av1?' decoded frames · ':' frames · ')+to.toFixed(3)+' fps average'));
    assert(receipt.includes('AAC passthrough') && receipt.includes(sound.packets.length+' packet times and edits match'));
    const raw=execFileSync('ffmpeg',['-nostdin','-v','error','-threads','1','-i',output,'-an','-filter_threads','1',
        '-vf','extractplanes=y','-fps_mode','passthrough','-threads','1','-f','rawvideo','-'],{maxBuffer:16*1024*1024});
    assert.equal(raw.length,frames.length*352*288);
    for(const [i,f] of frames.entries()){
        assert.equal(f.pts*tick*to,i*hz);
        const bright=(x,y)=>raw[(288*i+y)*352+x]>128;
        assert.deepEqual([43,44,241,242].map(y=>bright(6,y)),[false,true,true,false]);
        let marker=0;
        for(let k=0;k<7;k++) if(bright(33+44*k,143)) marker|=1<<k;
        assert.equal(marker,sources[i],'Wrong source marker in output picture '+i);
    }
    console.log(av1?'AV1 Main':'HEVC Main',kbps.toFixed(1),'kb/s, GOP',gop,frames.length,'markers and clocks, AAC packets',sound.packets.length);
}

function verifyMovie(file,fps) {
    const {streams:[video],frames}=JSON.parse(execFileSync('ffprobe',['-v','error','-select_streams','v:0',
        '-threads','1','-show_entries','stream=codec_name,width,height,time_base,duration_ts,field_order:frame=pts',
        '-of','json',file],{timeout:30000}));
    assert.deepEqual([video.codec_name,video.width,video.height,frames.length],['h264',1280,720,seconds*fps]);
    assert.equal(video.field_order,'progressive');
    const [tick,hz]=video.time_base.split('/').map(Number);
    assert.equal(video.duration_ts*tick,seconds*hz);
    for(const [i,frame] of frames.entries()) {
        assert(Math.abs(frame.pts*tick*fps-i*hz)<=tick*fps,'picture timestamp '+i);
    }
}

require('./local-player.cjs')(async(p,file)=>{
    const q=id=>p.locator('#'+id);
    const input=file('source.mp4'),output=file('encode.mp4'),json=file('score.json');
    execFileSync('ffmpeg',['-nostdin','-n','-v','error','-f','lavfi','-i','testsrc2=s=1280x720:r='+from+':d='+seconds,
        ...(extended?['-f','lavfi','-i','aevalsrc=0.12*sin(2*PI*440*t)|0.12*sin(2*PI*880*t):s=48000:d=2:c=stereo',
            '-c:a','aac','-b:a','128k','-metadata:s:a:0','language=eng','-filter_threads','1']:['-an']),
        '-vf',(extended?markers.join(',')+',':'')+'setparams=range=limited:color_primaries=bt709:color_trc=bt709:colorspace=bt709',
        '-c:v','libx264','-pix_fmt','yuv420p','-preset','veryfast','-threads',extended?'1':'2','-crf','16',
        '-bf','0','-g','60','-movflags','+faststart+write_colr',input],{timeout:30000});
    verifyMovie(input,from);
    const original=digest(input);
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
    await q('a').setInputFiles(input);
    await q('format-a').filter({hasText:from+' fps'}).waitFor();
    await q('options-open').click();
    await q('auto-preview').check();
    await q('options-close').click();
    await q('encoder-open').click();
    await advanced(p);
    assert.deepEqual(await Promise.all(['encoder-from','encoder-to','out-container','out-codec']
        .map(id=>q(id).inputValue())),['a','b','mp4','h264']);
    if(extended) {
        await q('delivery-preset').selectOption(av1?'17':'16');
        assert.equal(await q('out-codec').inputValue(),av1?'av1':'hevc');
        await q('out-size').selectOption('custom');
        await q('out-width').fill('352');
        await q('out-height').fill('288');
    } else await q('out-size').selectOption('source');
    if(source) assert.equal(await q('out-fps').inputValue(),'source');
    else await q('out-fps').selectOption(String(to));
    await q('out-bitrate').fill(extended?'500':'4000');
    if(!await q('out-gop').isVisible())await q('delivery-coding').locator('summary').click();
    await q('out-gop').fill(extended?'24':'60');
    await q('out-gop').blur();
    await q('encoder-preflight[data-state=ready]').waitFor({timeout:45000});
    await q('delivery-to-b').focus();
    await q('delivery-to-b').press('Enter');
    const save=q('encoder-view').getByRole('button',{name:av1?'Save AV1 MP4':'Save MP4',exact:true});
    await save.waitFor({timeout:60000});
    const filename=await download(save,output);
    const receipt=extended?await q('encoder-view').locator('.encoder-check').textContent():'';
    await q('record-return').click();
    await p.locator('#vmaf-strip:is([data-state=success],[data-state=error])').waitFor({timeout:300000});
    assert.equal(await q('vmaf-strip').getAttribute('data-state'),'success',await q('vmaf-state').textContent());
    await q('tab-vmaf').click();
    await q('vmaf-inspect').click();
    await download(q('vmaf-json'),json);
    await q('vmaf-close').click();
    if(!extended) verifyMovie(output,to);
    assert.equal(digest(input),original);
    const {alignment,frames,source_sha256,working}=JSON.parse(readFileSync(json,'utf8'));
    assert.deepEqual(source_sha256,[original,digest(output)]);
    // Each source picture contributes at most once, at its first output occurrence.
    const sources=Array.from({length:seconds*to},(_,i)=>Math.floor(i*from/to));
    if(extended) {
        verifyMain(input,output,receipt,sources);
        assert.deepEqual(working.active_picture_b,[0,44,352,198]);
        assert.deepEqual(working.pad,[[0,0,0,0],[0,0,0,0]]);
    }
    const pairs=sources.flatMap((a,b)=>a===sources[b-1]?[]:[[a,b]]);
    const repeated=seconds*to-pairs.length,dropped=seconds*from-pairs.length;
    assert.deepEqual(alignment.provenance,{schema:'videobench.encode-order.v1',sources,repeated,dropped});
    assert.deepEqual([alignment.reference_count,alignment.candidate_count],[seconds*from,seconds*to]);
    assert.deepEqual(alignment.pairs,pairs);
    assert.equal(frames.length,pairs.length);
    assert(frames.every(f=>Number.isFinite(f.metrics.neg)));
    await q('tab-report').click();
    await q('mode-wipe').click();
    if(await q('timeline').inputValue()!=='1')await q('rewind').click();
    await q('report-quality').waitFor();
    await q('details').waitFor();
    const summary=await q('report-quality').innerText();
    assert(summary.includes(repeated+' repeated outputs') && summary.includes(dropped+' skipped inputs'));
    const read=()=>p.evaluate(()=>{
        const el=id=>document.getElementById(id), text=id=>el(id).innerText;
        const canvas=el('image'),ctx=canvas.getContext('2d'),{width:w,height:h}=canvas;
        const pixels=[0,1].map(side=>{
            let sum=0;
            for(let y=1;y<h;y+=11) {
                const row=ctx.getImageData(side*Math.floor(w/2),y,Math.floor(w/2),1).data;
                for(let x=0;x<row.length;x+=4)sum+=(x+1)*(row[x]+row[x+1]+row[x+2]);
            }
            return sum;
        });
        return {at:el('timeline').valueAsNumber-1,total:Number(el('timeline').max),pixels,
            indices:['a','b'].map(side=>Number(text('clock-'+side).match(/\d+/)?.[0])-1),
            split:el('mode-wipe').getAttribute('aria-pressed'),playing:el('play').getAttribute('aria-pressed'),
            position:text('position'),details:text('details')};
    });
    const check=s=>{
        assert.equal(s.split,'true');
        assert.equal(s.playing,'false');
        assert.equal(s.total,pairs.length);
        assert.deepEqual(s.position.match(/\d+/g).map(Number),[s.at+1,s.total]);
        assert.deepEqual(s.indices,pairs[s.at]);
        assert.match(s.details,/Encoder order/);
        assert.doesNotMatch(s.details,/Hash distance|NaN|undefined/);
    };
    const first=await read();check(first);assert.equal(first.at,0);
    await q('play').click();
    await p.waitForFunction(()=>document.querySelector('#play[aria-pressed=true]') &&
        document.getElementById('timeline').valueAsNumber>=3);
    await q('play').click();
    const paused=await read();check(paused);
    assert(paused.at>first.at && paused.pixels.every((n,i)=>n!==first.pixels[i]));
    await p.waitForTimeout(180); // Must stay still for several picture intervals.
    assert.deepEqual(await read(),paused);
    await q('next').click();
    const next=await read();check(next);assert.equal(next.at,paused.at+1);
    await q('prev').click();
    assert.deepEqual(await read(),paused);

    // Keep the same display name while replacing the file behind B.
    await q('options-open').click();
    for(const id of ['auto-preview','auto-vmaf'])await q(id).uncheck();
    await q('options-close').click();
    await q('b').setInputFiles({name:filename,mimeType:'video/mp4',buffer:readFileSync(input)});
    await q('format-b').filter({hasText:from+' fps'}).waitFor();
    await q('vmaf-strip').waitFor({state:'hidden'});
    assert.equal(await q('report-quality').textContent(),'');
    if(extended) {
        await q('tab-vmaf').click();
        await q('vmaf-inspect').click();
        await q('vmaf-file').setInputFiles(json);
        await q('vmaf-feedback[data-state=error]').waitFor();
        assert.match(await q('vmaf-state').textContent(),/does not match/);
        await q('vmaf-close').click();
    }
    console.log(av1?'PASS AV1':hevc?'PASS HEVC':'PASS H.264',from,'to',source?'Source':to,'fps, saved files, automatic score, transport and stale B');
},'empty');
