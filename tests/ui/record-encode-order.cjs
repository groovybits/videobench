// node tests/ui/record-encode-order.cjs [--reverse] · H.264 WebCodecs, ffmpeg with libx264, ffprobe
// Verify a real 24 → 60 or 60 → 24 export, automatic report and paired monitor.
'use strict';
const assert=require('node:assert/strict');
const {execFileSync}=require('node:child_process');
const {createHash}=require('node:crypto');
const {readFileSync}=require('node:fs');
const {advanced}=require('./encoder-panels.cjs');
const digest=file=>createHash('sha256').update(readFileSync(file)).digest('hex');
const [from,to]=process.argv.includes('--reverse')?[60,24]:[24,60];

function verifyMovie(file,fps) {
    const {streams:[video],frames}=JSON.parse(execFileSync('ffprobe',['-v','error','-select_streams','v:0',
        '-show_entries','stream=codec_name,width,height,time_base,duration_ts,field_order:frame=pts',
        '-of','json',file],{timeout:30000}));
    assert.deepEqual([video.codec_name,video.width,video.height,frames.length],['h264',1280,720,4*fps]);
    assert.equal(video.field_order,'progressive');
    const [tick,hz]=video.time_base.split('/').map(Number);
    assert.equal(video.duration_ts*tick,4*hz);
    for(const [i,frame] of frames.entries()) {
        assert(Math.abs(frame.pts*tick*fps-i*hz)<=tick*fps,'picture timestamp '+i);
    }
}

require('./local-player.cjs')(async(p,file)=>{
    const q=id=>p.locator('#'+id);
    const input=file('source.mp4'),output=file('encode.mp4'),json=file('score.json');
    execFileSync('ffmpeg',['-nostdin','-n','-v','error','-f','lavfi','-i','testsrc2=s=1280x720:r='+from+':d=4',
        '-vf','setparams=range=limited:color_primaries=bt709:color_trc=bt709:colorspace=bt709',
        '-an','-c:v','libx264','-pix_fmt','yuv420p','-preset','veryfast','-threads','2','-crf','16',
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
    await q('out-size').selectOption('source');
    await q('out-fps').selectOption(String(to));
    await q('out-bitrate').fill('4000');
    if(!await q('out-gop').isVisible())await q('delivery-coding').locator('summary').click();
    await q('out-gop').fill('60');
    await q('out-gop').blur();
    await q('encoder-preflight[data-state=ready]').waitFor({timeout:45000});
    await q('delivery-to-b').focus();
    await q('delivery-to-b').press('Enter');
    const save=q('encoder-view').getByRole('button',{name:'Save MP4',exact:true});
    await save.waitFor({timeout:60000});
    const filename=await download(save,output);
    await q('record-return').click();
    await p.locator('#vmaf-strip:is([data-state=success],[data-state=error])').waitFor({timeout:300000});
    assert.equal(await q('vmaf-strip').getAttribute('data-state'),'success',await q('vmaf-state').textContent());
    await q('tab-vmaf').click();
    await q('vmaf-inspect').click();
    await download(q('vmaf-json'),json);
    await q('vmaf-close').click();
    verifyMovie(output,to);
    assert.equal(digest(input),original);
    const {alignment,frames,source_sha256}=JSON.parse(readFileSync(json,'utf8'));
    assert.deepEqual(source_sha256,[original,digest(output)]);
    // Each source picture contributes at most once, at its first output occurrence.
    const sources=Array.from({length:4*to},(_,i)=>Math.floor(i*from/to));
    const pairs=sources.flatMap((a,b)=>a===sources[b-1]?[]:[[a,b]]);
    const repeated=4*to-pairs.length,dropped=4*from-pairs.length;
    assert.deepEqual(alignment.provenance,{schema:'videobench.encode-order.v1',sources,repeated,dropped});
    assert.deepEqual([alignment.reference_count,alignment.candidate_count],[4*from,4*to]);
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
    console.log('PASS H.264',from,'to',to,'fps, saved files, automatic score, transport and stale B');
},'empty');
