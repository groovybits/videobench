// SPDX-License-Identifier: LGPL-2.1-or-later
// Run with local-player in Chrome and again with VIDEOBENCH_WEBKIT=1.
const assert=require('node:assert/strict');
const {execFileSync}=require('node:child_process');
const {readFileSync}=require('node:fs');
const {quick}=require('./encoder-panels.cjs');
const ff=(...args)=>execFileSync('ffmpeg',['-nostdin','-v','error','-n',...args]);
const pcm=path=>ff('-i',path,'-map','0:a:0','-f','s16le','pipe:1');

require('./local-player.cjs')(async(page,file)=>{
    await page.setViewportSize({width:390,height:844});
    const q=id=>page.locator('#'+id);
    function clip(name,fps,tone) {
        const path=file(name);
        ff('-f','lavfi','-i','testsrc2=size=640x360:rate='+fps+':duration=2',
            '-f','lavfi','-i','sine=sample_rate=48000:frequency='+tone+':duration=2',
            '-vf','setparams=range=tv:color_primaries=bt709:color_trc=bt709:colorspace=bt709',
            '-c:v','libx264','-threads:v','2','-c:a','aac',path);
        return path;
    }
    const a=clip('source.mp4',30,440), other=clip('replacement.mp4',24,880);
    const original=pcm(a);
    assert(original.length>=48000*2*2 && original.some(byte=>byte!==0));
    assert(!pcm(other).equals(original));
    let downloads=0;
    page.on('download',()=>downloads++);
    async function download(button) {
        const [copy]=await Promise.all([page.waitForEvent('download'),button.click()]);
        return copy.path();
    }
    async function inspect(side,fps,expected,keepOpen=false) {
        await q('format-'+side).filter({hasText:fps+' fps'}).click();
        await q('format-view[open]').waitFor();
        assert.match(await q('format-title').textContent(),new RegExp('Tape '+side.toUpperCase()));
        for(const id of ['stream-download','format-close']) {
            const box=await q(id).boundingBox();
            assert(box && box.x>=0 && box.x+box.width<=390.5,id+' must fit on a phone');
        }
        const path=await download(q('stream-download'));
        assert(readFileSync(path).equals(readFileSync(expected)),side+' downloaded the wrong file');
        assert(pcm(path).equals(pcm(expected)),side+' changed audio');
        if(!keepOpen) await q('format-close').click();
    }
    await q('options-open').click();
    for(const id of ['auto-preview','auto-audio','auto-vmaf']) await q(id).uncheck();
    await q('options-close').click();
    await q('a').setInputFiles(a);
    await inspect('a',30,a);


    for (const [name,re] of [['VideoBench-HLS-Review-demo.mp4',/review copy only/i],['VideoBench-TS-Review-demo.mp4',/review copy only/i],['service (TS preview).mp4',/program preview only/i]]) {
        await q('b').setInputFiles({name,mimeType:'video/mp4',buffer:readFileSync(other)});
        await page.waitForFunction(name=>document.getElementById('name-b').title===name,name);
        await q('format-b').filter({hasText:'24 fps'}).click();
        await q('format-view[open]').waitFor();
        const note=await q('stream-download-note').textContent();
        console.log(name,note);
        assert.match(note,re);
        assert(await q('stream-download').isDisabled());
        assert(await q('stream-download-note').isVisible());
        await q('format-close').click();
    }
    assert.equal(downloads,1);
    await inspect('a',30,a);
    assert.equal(downloads,2);
    console.log('PASS refused labeled review copies and program preview. A unchanged.');
},'empty');
