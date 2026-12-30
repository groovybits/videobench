// SPDX-License-Identifier: LGPL-2.1-or-later
'use strict';
// Generated H.264 and AAC transport input. Inspect the saved MP4 independently.
const assert=require('node:assert/strict');
const {advanced:showAdvanced,quick}=require('./encoder-panels.cjs');
const {execFileSync}=require('node:child_process');
const fs=require('node:fs');
const hash=path=>require('node:crypto').createHash('sha256').update(fs.readFileSync(path)).digest('hex');
const ff=(...args)=>execFileSync('ffmpeg',['-nostdin','-v','error','-n',...args],{timeout:20000,maxBuffer:4000000});
const probe=path=>JSON.parse(execFileSync('ffprobe',['-v','error','-count_frames','-show_entries',
    'stream=codec_name,id,channels,nb_read_frames,start_time:stream_tags=language','-of','json',path],{timeout:20000})).streams;
const tones={eng:440,spa:880};
function hz(path,index) {
    const raw=ff('-i',path,'-map','0:a:'+index,'-ar','48000','-ac','1','-f','s16le','pipe:1');
    assert(raw.length>=2*60001);
    let cycles=0;
    for(let i=12000;i<60000;i++)
        if(raw.readInt16LE(i*2)<0 && raw.readInt16LE(i*2+2)>=0) cycles++;
    return cycles;
}
require('./local-player.cjs')(async(page,file)=>{
    console.log('Browser',page.context().browser().version());
    const q=id=>page.locator('#'+id);
    const a=q('encoder-ts-audio'), run=q('encoder-run'), notice=q('encoder-ts-notice');
    const master=file('two.mp4');
    ff('-f','lavfi','-i','testsrc2=s=320x180:r=30:d=2','-f','lavfi','-i','sine=f=440:r=48000:d=2',
        '-f','lavfi','-i','sine=f=880:r=48000:d=2','-map','0:v','-map','1:a','-map','2:a',
        '-metadata:s:a:0','language=eng','-metadata:s:a:1','language=spa','-c:a','aac',
        '-vf','setparams=range=tv:color_primaries=bt709:color_trc=bt709:colorspace=bt709',
        '-c:v','libx264','-g','30','-threads','1',master);
    const cases=[[0,1],[1,0]].map(order=>{
        const name='order-'+order.join('')+'.ts', path=file(name);
        ff('-i',master,'-map','0:v','-map','0:a:'+order[0],'-map','0:a:'+order[1],'-c','copy','-mpegts_service_id','101',path);
        const streams=probe(path), languages=order.map(i=>['eng','spa'][i]);
        assert.deepEqual(streams.map(s=>Number(s.id)),[256,257,258]);
        assert.deepEqual(streams.map(s=>s.codec_name),['h264','aac','aac']);
        assert.deepEqual(streams.slice(1).map(s=>s.tags.language),languages);
        const measured=languages.map((language,i)=>hz(path,i));
        for(const [i,val] of measured.entries()) {
            assert.equal(streams[i+1].channels,1);
            assert(Math.abs(val-tones[languages[i]])<=1);
        }
        console.log('Input',name,languages,measured);
        return {name,path,languages,digest:hash(path)};
    });
    async function quiet() {
        await q('options-open').click();
        for(const id of ['auto-vmaf','auto-preview','auto-audio','auto-ai']) {
            await q(id).uncheck();
            await q(id).dispatchEvent('change');
        }
        await q('options-close').click();
    }

    await page.setViewportSize({width:390,height:844});
    await quiet();
    for(const [i,side] of ['a','b'].entries()) {
        const {name,path,digest}=cases[i];
        await q(side).setInputFiles(path);
        await page.waitForFunction(({side,name})=>{
            const deck=document.querySelector('#name-'+side);
            return deck.textContent.includes(name) && deck.title==='Program 101 · Video PID 256';
        },{side,name},{timeout:15000});
        await q('format-'+side).click();
        await q('format-view[open]').waitFor();
        console.log(side,await q('stream-download-note').textContent());
        assert(await q('stream-download').isEnabled());
        const [copy]=await Promise.all([page.waitForEvent('download'),q('stream-download').click()]);
        assert.equal(copy.suggestedFilename(),name);
        const target=await copy.path();
        assert.equal(hash(target),digest);
        assert.deepEqual(probe(target),probe(path));
        console.log('PASS',side,name,'original TS all tracks',digest);
        await q('format-close').click();
    }
},'empty');
