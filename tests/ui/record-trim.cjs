// SPDX-License-Identifier: LGPL-2.1-or-later
// Run with node tests/ui/record-trim.cjs, or set VIDEOBENCH_WEBKIT=1.
// Compare downloaded recordings with locally generated, untrimmed originals.
'use strict';
const assert=require('node:assert/strict');
const {quick}=require('./encoder-panels.cjs');
const {execFileSync}=require('node:child_process');
const {readFileSync}=require('node:fs');
const {createHash}=require('node:crypto');

const ff=(...args)=>execFileSync('ffmpeg',['-nostdin','-v','error','-n','-threads','2',...args],{timeout:60000});
const probe=(file,...args)=>JSON.parse(execFileSync('ffprobe',['-v','error',...args,'-of','json',file],
    {maxBuffer:8*1024*1024,timeout:30000}));
const packets=file=>probe(file,'-select_streams','a:0','-show_packets','-show_data_hash','sha256',
    '-show_entries','packet=pts,data_hash').packets;
const hash=file=>createHash('sha256').update(readFileSync(file)).digest('hex');

function verify(source,copy,frames,seconds,trimmed) {
    const {streams}=probe(copy,'-show_entries','stream=codec_name,width,height,nb_frames,duration,start_time,sample_rate');
    const [video,audio]=streams;
    assert.deepEqual(streams.map(t=>t.codec_name),['h264','aac']);
    assert.deepEqual([video.width,video.height,Number(video.nb_frames)],[320,180,frames]);
    for (const stream of streams) {
        assert.equal(Number(stream.start_time),0);
        assert.equal(Number(stream.duration),seconds);
    }
    assert.equal(audio.sample_rate,'48000');
    const all=packets(source), actual=packets(copy);
    // Retain the original priming edit. A final AAC packet can extend
    // beyond the last picture, but the playback edit must end with it.
    const expected=all.filter(p=>p.pts<seconds*48000);
    assert.equal(expected.length<all.length,trimmed);
    assert.equal(actual.length,expected.length);
    assert(actual[0].pts<0 && actual[1].pts===0);
    for (const [i,p] of actual.entries()) {
        assert.match(p.data_hash,/^SHA256:[0-9a-f]{64}$/);
        assert.equal(p.pts,expected[i].pts,'AAC clock at packet '+i);
        assert.equal(p.data_hash,expected[i].data_hash,'AAC bytes at packet '+i);
    }
    ff('-xerror','-i',copy,'-map','0:v','-map','0:a','-f','null','-');
}

require('./local-player.cjs')(async (page,fixture)=>{
    const q=id=>page.locator('#'+id);
    await q('options-open').click();
    await q('auto-preview').uncheck();
    await q('options-close').click();
    for (const [name,fps,duration,frames,seconds] of [
        ['duration.mov',20,300,2400,120],
        ['frames.mp4',60,100,3600,60],
        ['short.mov',24,2,48,2]
    ]) {
        const input=fixture(name), output=fixture(name+'-copy.mp4');
        const sourceFrames=fps*duration, trimmed=seconds<duration;
        ff('-f','lavfi','-i','testsrc2=s=320x180:r='+fps,'-f','lavfi','-i','sine=sample_rate=48000',
            '-t',String(duration),'-c:v','libx264','-threads','2','-preset','veryfast','-bf',fps===60?'3':'0',
            '-pix_fmt','yuv420p','-color_range','tv','-colorspace','bt709','-color_trc','bt709',
            '-color_primaries','bt709','-c:a','aac',input);
        const before=hash(input);
        await q('a').evaluate(input=>input.addEventListener('change',()=>{window.testMaster=input.files[0];},
            {capture:true,once:true}));
        await q('a').setInputFiles(input);
        await q('encoder-open').click();
        await quick(page);
        if (duration===300) {
            await page.getByRole('button',{name:/Fine detail/}).click();
            await q('encoder-preflight[data-state=ready]').filter({hasText:/may exceed 64 MiB/}).waitFor({timeout:15000});
        }
        await page.getByRole('button',{name:/Smaller file/}).click();
        assert(await q('encoder-copy-audio').isChecked());
        const preflight=q('encoder-preflight');
        await q('encoder-preflight[data-state=ready]').waitFor({timeout:15000}).catch(async error=>{
            throw Error(name+' · '+await preflight.textContent(),{cause:error});
        });
        const message=(await preflight.innerText()).replaceAll(',','');
        if (trimmed) {
            assert(message.includes('Only the first '+seconds+' s ('+frames+' of '+sourceFrames+' frames)'),message);
            assert(message.includes('full '+duration+' s original stays on A'),message);
        } else assert.doesNotMatch(message,/only the first|trimmed/i);
        const plan=await page.evaluate(async()=>{
            const {inspectRecordingInput}=await import('./quick-encode.js');
            const info=await inspectRecordingInput(window.testMaster,{},new AbortController().signal);
            return info.trim ?? null;
        });
        assert.deepEqual(plan,trimmed?{sourceFrames,sourceSeconds:duration,frames,seconds}:null);
        assert(await q('encoder-run').isEnabled());
        await q('encoder-run').click();
        await q('encoder-stop').waitFor({state:'hidden',timeout:180000});
        const status=await q('encoder-status').textContent();
        assert.match(status,/Copy ready in B/);
        assert.equal(await q('name-a').textContent(),name);
        if (trimmed) {
            const receipt=(await q('record-trim').innerText()).replaceAll(',','');
            assert(receipt.includes('B contains the first '+seconds+' s ('+frames+' of '+sourceFrames+' frames)'),receipt);
            assert(receipt.includes('full '+duration+' s original stays on A'),receipt);
            assert.equal(Number(await q('span').inputValue()),seconds);
        } else {
            assert(await q('record-trim').isHidden());
            assert.equal(await q('span').inputValue(),'');
        }
        const [download]=await Promise.all([page.waitForEvent('download'),
            q('encoder-view').getByRole('button',{name:'Save MP4',exact:true}).click()]);
        await download.saveAs(output);
        verify(input,output,frames,seconds,trimmed);
        assert.equal(hash(input),before);
        await q('encoder-close').click();
        await q('play-a').click();
        await page.waitForFunction(duration=>Math.abs(document.querySelector('#originals video')?.duration-duration)<0.005,duration);
        await q('play-a').click();
        console.log('PASS',name,sourceFrames,'→',frames,'frames,',seconds,'s, AAC packets, full original on A');
    }
},'empty');
