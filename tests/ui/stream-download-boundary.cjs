'use strict';
const assert=require('node:assert/strict');
const {execFileSync}=require('node:child_process');
const {readFileSync}=require('node:fs');
const ff=(...args)=>execFileSync('ffmpeg',['-nostdin','-v','error','-n',...args]);
require('./local-player.cjs')(async(page,file)=>{
    const q=id=>page.locator('#'+id);
    await page.setViewportSize({width:320,height:740});
    await q('options-open').click();
    for(const id of ['auto-vmaf','auto-preview','auto-audio','auto-ai'])await q(id).uncheck();
    await q('options-close').click();
    const mp4=file('input.mp4'), mov=file('VideoBench-TS-Review-master.mov'), init=file('init.mp4');
    ff('-f','lavfi','-i','testsrc2=s=320x180:r=24:d=1','-f','lavfi','-i','sine=f=433:r=48000:d=1',
        '-c:v','libx264','-threads:v','1','-g','24','-c:a','aac',mp4);
    ff('-i',mp4,'-c','copy',mov);
    ff('-i',mp4,'-c','copy','-f','hls','-hls_segment_type','fmp4','-hls_time','1',file('input.m3u8'));
    const fragmented=file('fragmented.mp4');
    ff('-i',mp4,'-c','copy','-movflags','+frag_keyframe+empty_moov',fragmented);
    const packets=path=>Number(execFileSync('ffprobe',['-v','quiet','-select_streams','v:0','-count_packets',
        '-show_entries','stream=nb_read_packets','-of','csv=p=0',path],{encoding:'utf8'}).trim().replace('N/A','0'));
    assert.equal(packets(init),0);
    assert.equal(packets(mov),24);
    assert.equal(packets(fragmented),24);
    // Keep the sample index but end the media box halfway through it.
    // Unlike the initialization file this partial movie still contains pictures.
    const partial=file('incomplete.mp4'),fast=file('fast.mp4');
    ff('-i',mp4,'-c','copy','-movflags','+faststart',fast);
    const fastBytes=readFileSync(fast),at=fastBytes.indexOf('mdat')-4;
    assert(at>fastBytes.indexOf('moov') && at+fastBytes.readUInt32BE(at)===fastBytes.length);
    const cut=fastBytes.subarray(0,at+Math.floor((fastBytes.length-at)/2));
    cut.writeUInt32BE(cut.length-at,at);
    require('node:fs').writeFileSync(partial,cut);
    assert(packets(partial)>0 && packets(partial)<packets(fast));
    const cases=[
        ['incomplete.mp4',partial,false],
        ['init.mp4',init,false],
        ['camera (AV1 playback).mp4',mp4,false],
        ['VideoBench-TS-Review-master.mov',mov,true],
        ['movie.mp4',mp4,true],
        ['fragmented.mp4',fragmented,true],
    ];
    const failures=[];
    let writes=0;
    page.on('download',()=>++writes);
    for (const [name,src,allowed] of cases) {
        const data=readFileSync(src);
        await q('b').setInputFiles({name,mimeType:name.endsWith('.mov')?'video/quicktime':'video/mp4',buffer:data});
        await q('format-b').filter({hasText:'H.264'}).click();
        await q('format-view[open]').waitFor();
        const enabled=await q('stream-download').isEnabled(), note=await q('stream-download-note').textContent();
        console.log(name,packets(src),'video packets',enabled,note);
        if (name==='incomplete.mp4') assert.match(note,/Missing media/);
        if (enabled!==allowed) failures.push(name);
        for (const id of ['stream-download','format-close']) {
            const box=await q(id).boundingBox();
            assert(box && box.x>=0 && box.x+box.width<=320.5);
        }
        if(allowed && enabled) {
            const [saved]=await Promise.all([page.waitForEvent('download'),q('stream-download').click()]);
            assert.equal(saved.suggestedFilename(),name);
            assert(readFileSync(await saved.path()).equals(data));
        }
        await q('format-close').click();
    }
    assert.deepEqual(failures,[]);
    assert.equal(writes,3);
    // Hold one actual header read until after a new File with the same name
    // replaces it. No copied button handler or synthetic download.
    await page.evaluate(()=>{
        const slice=File.prototype.slice;
        File.prototype.slice=function(start,end,...rest) {
            const part=slice.call(this,start,end,...rest);
            if(this.name==='replaced.mp4' && start===0 && end===8) {
                File.prototype.slice=slice;
                const read=part.arrayBuffer.bind(part);
                part.arrayBuffer=async()=>{
                    await new Promise(resolve=>{window.releaseOldRead=resolve;});
                    const result=await read();
                    window.oldReadFinished=true;
                    return result;
                };
            }
            return part;
        };
    });
    const replace=path=>q('b').setInputFiles({name:'replaced.mp4',mimeType:'video/mp4',buffer:readFileSync(path)});
    await replace(mp4);
    await page.waitForFunction(()=>!!window.releaseOldRead);
    await q('format-b').click();
    await q('format-view[open]').waitFor();
    assert(await q('stream-download').isDisabled());
    await replace(init);
    await q('format-view').waitFor({state:'hidden'});
    await q('format-b').filter({hasText:'H.264'}).click();
    await page.evaluate(()=>window.releaseOldRead());
    await page.waitForFunction(()=>window.oldReadFinished);
    assert(await q('stream-download').isDisabled());
    assert.match(await q('stream-download-note').textContent(),/headers only/i);
    assert.equal(writes,3);
    await q('format-close').click();
    await replace(mp4);
    await q('format-b').filter({hasText:'24 fps'}).click();
    const [copy]=await Promise.all([page.waitForEvent('download'),q('stream-download').click()]);
    assert.equal(copy.suggestedFilename(),'replaced.mp4');
    assert(readFileSync(await copy.path()).equals(readFileSync(mp4)));
    assert.equal(writes,4);
    console.log('PASS init-only, AV1 preview label, real MOV, MP4 and fragmented MP4, delayed same-name replacement at 320px.');
},'empty');
