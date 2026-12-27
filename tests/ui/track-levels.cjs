// SPDX-License-Identifier: LGPL-2.1-or-later
// Local generated tracks only. Run with VIDEOBENCH_WEBKIT=1 for WebKit.
'use strict';
const assert=require('node:assert/strict');
const {execFileSync}=require('node:child_process');
const fs=require('node:fs');
const {tmpdir}=require('node:os');
const {join}=require('node:path');
const {pathToFileURL}=require('node:url');
const {chromium,webkit}=require('playwright');
const engine=process.env.VIDEOBENCH_WEBKIT==='1'?webkit:chromium;
const source=name=>fs.readFileSync(join('lab/videobench',name+'.js'),'utf8');
const parser=source('console').split('// BEGIN TRACK BITRATES')[1].split('// END TRACK BITRATES')[0];
const close=(value,want,tolerance=.002)=>assert.ok(Math.abs(value-want)<tolerance,value+' vs '+want);

async function run(dir) {
    const make=(name,a,b,codec,offset=0)=>{
        const path=join(dir,name);
        execFileSync('ffmpeg',['-v','error','-nostdin','-n','-f','lavfi','-i','color=s=64x64:r=10:d=2',
            '-f','lavfi','-i','aevalsrc='+a,'-itsoffset',String(offset),'-f','lavfi','-i','aevalsrc='+b,
            '-map','0:v','-map','1:a','-map','2:a','-c:v','libx264','-threads','1','-c:a',codec,
            ...(codec==='alac'?['-sample_fmt','s16p']:[]),'-streamid','0:7','-streamid','1:17',
            '-streamid','2:29','-use_stream_ids_as_track_ids','1',path],{timeout:30000});
        return fs.readFileSync(path);
    };
    const tones=['0.5*sin(440*2*PI*t)*lt(t\\,1):s=48000:d=1.5','0.25*sin(880*2*PI*t):s=48000:d=1'];
    const pcm=make('two.mov',...tones,'pcm_s16le',.75);
    const alac=make('lossless.mov',...tones,'alac',.75);
    const aac=make('stereo.mp4','0.5*sin(440*2*PI*t)*gte(t\\,0.1)|0.25*sin(880*2*PI*t):s=44100:d=1.25',
        '0.125*sin(220*2*PI*t):s=48000:d=1.75','aac');
    const browser=await engine.launch(engine===webkit?{executablePath:process.env.WEBKIT_PATH}:
        {executablePath:process.env.CHROME_PATH,args:['--mute-audio','--disable-background-networking',
            '--disable-extensions','--host-resolver-rules=MAP * ~NOTFOUND']});
    try {
        // WebKit requires internal Blob reads. Block every network request.
        const page=await browser.newPage({offline:engine!==webkit,serviceWorkers:'block'});
        const errors=[];
        page.on('pageerror',e=>errors.push(e.message));
        await page.route(/^https?:/,r=>{errors.push(r.request().url());return r.abort();});
        const html=join(dir,'test.html');
        fs.writeFileSync(html,'<!doctype html><input type=file>');
        await page.goto(pathToFileURL(html).href);
        await page.addScriptTag({type:'module',content:source('audio-meter')+'\n'+parser+`
            window.measure=async cancel=>{
                const file=document.querySelector('input').files[0], ctrl=new AbortController();
                if (cancel) {
                    const slice=file.slice.bind(file);
                    file.slice=(...args)=>{ctrl.abort();return slice(...args);};
                }
                try {return await trackLevels(file,ctrl.signal,trackBitrates);}
                catch (e) {if (cancel) return e.name;throw e;}
            } `});
        await page.waitForFunction(()=>typeof window.measure==='function',null,{timeout:3000});
        async function measure(buffer,cancel=false) {
            await page.locator('input').setInputFiles({name:'test.mov',mimeType:'video/quicktime',buffer});
            return page.evaluate(cancel=>window.measure(cancel),cancel);
        }
        function verify(rows) {
            assert.deepEqual(rows.map(r=>[r.track,r.startUs,r.endUs,r.stepUs,r.channels.length]),
                [[17,0,1500000,100000,1],[29,750000,1750000,100000,1]]);
            const a=rows[0].channels[0], b=rows[1].channels[0];
            assert.equal(a.min.length,15);
            assert.equal(b.max.length,18);
            for (const values of Object.values(b)) assert.deepEqual(values.slice(0,7),Array(7).fill(null));
            const [env]=rows[1].envelopes;
            assert.equal(env.offset,75);
            assert.equal(env.max.length,100);
            close(env.max[0],.25,.001);
            close(env.min[0],-.25,.001);
            assert.equal(rows[0].envelopes[0].max[119],0);
            close(a.min[8],-.5);close(a.max[8],.5);
            close(a.peak[8],-6.0206);close(a.rms[8],-9.0309);
            assert.equal(a.peak[11],-Infinity);
            assert.equal(a.rms[11],-Infinity);
            for (const i of [7,8,11,17]) {close(b.peak[i],-12.0412);close(b.rms[i],-15.0515);}
        }
        verify(await measure(pcm));
        const lossless=await measure(alac);
        if (lossless.length || (engine===webkit && process.platform==='darwin')) verify(lossless);
        const [left,right]=await measure(aac);
        assert.deepEqual([left.track,left.endUs,left.channels.length,right.track,right.endUs,right.channels.length],
            [17,1250000,2,29,1750000,1]);
        // A missed 1024-sample priming edit would make the second
        // 100 ms window more than a decibel too quiet.
        assert(left.channels[0].rms[0]<-38);
        close(left.channels[0].rms[1],-9.03,.5);
        close(left.channels[0].rms[9],-9.03,.35);
        close(left.channels[1].rms[9],-15.05,.35);
        close(right.channels[0].rms[9],-21.07,.35);
        const invalid=Buffer.from(pcm), edit=invalid.lastIndexOf('elst');
        assert(edit>0 && invalid.readUInt32BE(edit+8)===2);
        invalid.writeUInt32BE(0,edit+20); // Empty edit is not at normal speed.
        assert.deepEqual((await measure(invalid)).map(t=>t.track),[17]);
        assert.deepEqual(await measure(pcm.subarray(0,-10)),[]);
        assert.equal(await measure(pcm,true),'AbortError');
        assert.deepEqual(errors,[]);
        console.log('PASS',engine.name(),browser.version(),'isolated PCM, AAC,',
            lossless.length?'ALAC,':'ALAC unavailable,','gaps, partial bins, silence, edits, malformed input and abort');
    } finally {await browser.close();}
}
const dir=fs.mkdtempSync(join(tmpdir(),'track-levels-'));
run(dir).finally(()=>fs.rmSync(dir,{recursive:true,force:true})).catch(e=>{console.error(e);process.exitCode=1;});
