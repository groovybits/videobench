// Local files only. All picture analysis and scoring are off throughout.
'use strict';
const assert=require('node:assert/strict');
const {execFileSync}=require('node:child_process');
const {join}=require('node:path');
require('./local-player.cjs')(async(page,fixture)=>{
    const q=id=>page.locator('#'+id), host=q('stream-monitor');
    const deck=id=>host.locator('[data-deck='+id+']');
    const track=(side,n)=>deck(side).locator('[data-track="'+n+'"]');
    const issues=[];
    await page.route(/\/engine\/(?:quality-)?worker\.js(?:\?|$)/,r=>{
        issues.push('Unexpected analysis'); return r.abort();
    });
    const ff=(...args)=>execFileSync('ffmpeg',['-nostdin','-v','error','-n',...args],{timeout:20000});
    ff('-f','lavfi','-i','testsrc2=s=320x180:r=24:d=5',
        '-f','lavfi','-i','sine=frequency=440:sample_rate=48000:duration=4',
        '-itsoffset','0.75','-f','lavfi','-i','sine=frequency=880:sample_rate=48000:duration=2.75',
        '-map','0:v','-map','1:a','-map','2:a','-c:v','libx264','-threads','2',
        '-filter:a:0',"volume='2+1.8*sin(t*8)':eval=frame,volume=0:enable='between(t,1.4,2.1)'",'-filter:a:1',"volume='if(lt(t,0.5),0.5,3+2*sin(t*7))':eval=frame",
        '-c:a','pcm_s16le','-streamid','0:7','-streamid','1:17','-streamid','2:29',
        '-use_stream_ids_as_track_ids','1',fixture('tones.mov'));
    ff('-i',fixture('tones.mov'),'-map','0:v','-map','0:a:0','-c:v','copy','-c:a','aac',fixture('copy.mp4'));
    // FFmpeg applies input offsets to the filter clock. Read the actual
    // stored samples rather than assuming a tone starts at filter time 0.
    const reference=[0,1].map(i=>ff('-i',fixture('tones.mov'),'-map','0:a:'+i,'-f','s16le','pipe:1'));
    const readPeak=(index,ms)=>{
        const end=(ms-(index?750:0))*48;
        let peak=0;
        for (let i=end-4800;i<end;i++)
            peak=Math.max(peak,Math.abs(reference[index].readInt16LE(2*i)));
        return peak?(20*Math.log10(peak/32768)).toFixed(1)+' dBFS':'−∞ dBFS';
    };
    const {packets}=JSON.parse(execFileSync('ffprobe',['-v','error','-select_streams','v','-show_entries',
        'packet=pts_time,size','-of','json',fixture('tones.mov')]));
    // Count the complete first second of track 17 and the 250 ms of 29
    // present before 1 s. FFprobe groups PCM into packets crossing 1 s.
    const pcm=reference[0].subarray(0,48000*2).length+reference[1].subarray(0,12000*2).length;
    const payload=packets.filter(p=>+p.pts_time>=0 && +p.pts_time<1).reduce((n,p)=>n+Number(p.size),pcm);
    await q('options-open').click();
    for (const id of ['auto-vmaf','auto-preview','auto-audio','auto-mux','auto-ai']) {
        if(await q(id).isChecked()) await q(id).uncheck();
    }
    await q('auto-vmaf').dispatchEvent('change');
    await q('options-close').click();
    const tab=name=>q('tab-'+name).click();
    await tab('streams');
    await q('a').setInputFiles(fixture('tones.mov'));
    const d=deck('a');
    await track('a',29).waitFor();
    assert.equal(await d.locator('.sm-rate').count(),4);
    assert.equal(await d.locator('.sm-wave').count(),0);
    assert.equal(await page.locator('video:not([paused])').evaluateAll(v=>v.filter(x=>!x.paused).length),0);
    await d.getByRole('button',{name:'Measure audio tracks'}).click();
    await track('a',29).locator('.sm-wave').waitFor();
    const slider=d.locator('input'), peak=n=>track('a',n).locator('.sm-meters span').first().innerText();
    await slider.fill('500000');
    assert.equal(await peak(29),'—');
    await slider.fill('1000000');
    assert.equal(await peak(17),readPeak(0,1000));
    assert.equal(await peak(29),readPeak(1,1000));
    assert.equal(await track('a','all').locator('.sm-now').innerText(),(8*payload/1e6).toFixed(2)+' Mb/s');
    // Even a one-millisecond keyboard step can leave a track's coverage.
    await slider.fill('3999000');
    assert.equal(await peak(17),readPeak(0,4000));
    await slider.press('ArrowRight');
    assert.equal(await slider.inputValue(),'4000000');
    assert.equal(await peak(17),'—');
    assert.equal(await track('a',17).locator('.sm-now').innerText(),'—');
    await slider.fill('1750000');
    assert.equal(await peak(17),'−∞ dBFS');
    assert.equal(await peak(29),readPeak(1,1800));
    await slider.press('ArrowRight');
    assert.equal(await slider.inputValue(),'1751000');
    await tab('picture');
    assert.equal(await d.locator('.sm-track').count(),1);
    assert.equal(await slider.inputValue(),'1751000');
    await tab('audio');
    assert.equal(await d.locator('.sm-track').count(),2);
    assert.equal(await peak(17),'−∞ dBFS');
    await tab('streams');
    await q('b').setInputFiles(fixture('copy.mp4'));
    await track('b',2).waitFor();
    assert.equal(await host.locator('.sm-track').count(),7);
    assert.equal(await slider.inputValue(),'1751000');
    await q('options-open').click();
    await q('auto-audio').check();
    await q('options-close').click();
    await track('b',2).locator('.sm-wave').waitFor();
    await slider.fill('1000000');
    const widths=[320,390,768,1180,1440];
    for (const width of widths) {
        await page.setViewportSize({width,height:950});
        assert(await host.evaluate(el=>el.scrollWidth<=el.clientWidth+1 && [...el.querySelectorAll('.sm-card')].every(c=>c.scrollWidth<=c.clientWidth+1)),'layout '+width);
        if (process.env.MONITOR_SHOTS && [320,390,1440].includes(width))
            await host.screenshot({path:join(process.env.MONITOR_SHOTS,'streams-'+width+'.png')});
    }
    await q('play-b').click();
    await page.waitForFunction(()=>document.querySelector('[data-deck="b"].sm-card input').valueAsNumber>300000);
    await q('play-b').click();
    const other=deck('b').locator('input');
    assert.equal(await slider.inputValue(),'1000000');
    await other.fill('2200000');
    assert.equal(await q('timeline').inputValue(),'2200');
    await tab('audio');
    assert.equal(await other.inputValue(),'2200000');
    await tab('streams');
    assert.equal(await other.inputValue(),'2200000');
    console.log('PASS automatic audio, native source clock, scrub and independent A/B');
    await q('a').setInputFiles(fixture('copy.mp4'));
    await track('a',2).locator('.sm-wave').waitFor();
    assert.equal(await d.locator('[data-track="29"]').count(),0);
    assert.equal(await slider.inputValue(),'0');
    assert.equal(await d.locator('.sm-track').count(),3);
    await q('eject-a').click();
    assert.equal(await d.locator('canvas').count(),0);
    assert.equal(await deck('b').locator('.sm-track').count(),3);
    await q('eject-b').click();
    assert(await host.isHidden());
    assert.deepEqual(issues,[]);
    console.log('PASS load, manual audio, independent IDs, silence, gaps, clock, tabs, both decks, five widths and eject');
},'empty');
