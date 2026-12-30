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

    await q('encoder-open').click();
    await quick(page);
    await q('encoder-preflight[data-state=ready]').waitFor({timeout:30000});
    await q('encoder-run').click();
    const save=q('encoder-view').getByRole('button',{name:'Save MP4',exact:true});
    await save.waitFor({timeout:30000});
    const encoded=await download(save);
    assert(!readFileSync(encoded).equals(readFileSync(a)));
    assert(pcm(encoded).equals(original));
    await q('encoder-close').click();
    await inspect('b',30,encoded);
    const title='Two complete files';
    const row=q('local-tapes').locator('article').filter({hasText:title});
    await q('show-tapes').click();
    await q('tape-title').fill(title);
    await q('save-tape').click();
    await row.waitFor();
    await page.reload();
    await q('options-open').click();
    for(const id of ['auto-preview','auto-audio','auto-vmaf']) await q(id).uncheck();
    await q('options-close').click();
    await q('show-tapes').click();
    await row.getByRole('button',{name:'Load',exact:true}).click();
    await q('tape-window').waitFor({state:'hidden'});
    await inspect('a',30,a);
    await inspect('b',30,encoded,true);

    // A fresh selection with the same visible name must retire the old inspector.
    const name=await q('format-file').textContent();
    await q('b').setInputFiles({name,mimeType:'video/mp4',buffer:readFileSync(other)});
    await q('format-view').waitFor({state:'hidden'});
    await q('format-b').filter({hasText:'24 fps'}).waitFor();
    assert.equal(downloads,5,'source replacement triggered a stale download');
    await inspect('b',24,other);
    await inspect('a',30,a);
    assert.equal(downloads,7,'each explicit gesture must produce exactly one download');
    console.log('PASS 390px Stream info, restored pair, original A, encoded B after ENC, same-name B replacement and decoded AAC');
},'empty');
