// SPDX-License-Identifier: LGPL-2.1-or-later
// From the checkout root, run node tests/ui/webkit-encode.cjs.
// Desktop WebKit with a narrow viewport, generated clips and local routes only.
'use strict';
const assert=require('node:assert/strict');
const {execFileSync}=require('node:child_process');
const {mkdtempSync,writeFileSync,rmSync}=require('node:fs');
const {tmpdir}=require('node:os');
const {join,resolve}=require('node:path');
const {webkit}=require('playwright');
const bench=resolve('lab/videobench');
const ff=(...args)=>execFileSync('ffmpeg',['-nostdin','-v','error','-n','-threads','2','-filter_threads','1',...args],
    {timeout:30000,maxBuffer:4*1024*1024});
const probe=file=>JSON.parse(execFileSync('ffprobe',['-v','error','-select_streams','v:0','-show_entries',
    'stream=codec_name,width,height,color_range,color_space,color_primaries,color_transfer:frame=pts_time','-of','json',file]));
const pixels=file=>ff('-i',file,'-an','-vf','scale=90:160:flags=area:in_range=tv:out_range=tv,format=yuv420p',
    '-fps_mode','passthrough','-f','rawvideo','pipe:1');

async function run() {
    const dir=mkdtempSync(join(tmpdir(),'webkit-encode-'));
    let browser;
    try {
        browser=await webkit.launch();
        const context=await browser.newContext({serviceWorkers:'block',viewport:{width:390,height:844},isMobile:true});
        const files=new Map(['quick-encode.js','engine/avc-clock.js','engine/quality-worker.js',
            'engine/decoder.wasm','engine/vmaf-wasm.js'].map(name=>['/'+name,join(bench,name)]));
        await context.route('**/*',route=>{
            const url=new URL(route.request().url());
            // WebKit implements the worker's FileReaderSync reads with local blob requests.
            if(url.protocol==='blob:')return route.continue();
            if(url.origin!=='https://fixture.invalid')return route.abort();
            if(url.pathname==='/')return route.fulfill({contentType:'text/html',body:'<title>WebKit encode test</title>'});
            const path=files.get(url.pathname);
            return path?route.fulfill({path,contentType:path.endsWith('.wasm')?'application/wasm':
                path.endsWith('.mp4')?'video/mp4':'text/javascript'}):route.abort();
        });
        const page=await context.newPage();
        await page.goto('https://fixture.invalid/');
        for(const size of ['180x320','1080x1920']) {
            const input=join(dir,size+'.mp4');
            ff('-f','lavfi','-i','testsrc2=size='+size+':rate=30','-frames:v','18','-an',
                '-vf','setparams=range=tv:color_primaries=bt709:color_trc=bt709:colorspace=bt709',
                '-c:v','libx264','-threads','2','-preset','veryfast','-pix_fmt','yuv420p',
                '-color_range','tv','-colorspace','bt709','-color_trc','bt709','-color_primaries','bt709',input);
            files.set('/'+size+'.mp4',input);
            const original=probe(input), reference=pixels(input);
            assert.equal(original.frames.length,18);
            assert.equal(original.streams[0].color_range,'tv');
            for(const key of ['color_space','color_primaries','color_transfer'])assert.equal(original.streams[0][key],'bt709');
            const results=await page.evaluate(async size=>{
                const {encodeBrowser}=await import('/quick-encode.js');
                const bytes=await (await fetch('/'+size+'.mp4')).arrayBuffer();
                const results=[];
                // The same coded samples enter the MOV worker and MP4 fast path.
                for(const ext of ['mov','mp4']) {
                    let phase='start';
                    const file=new File([bytes],'input.'+ext,{type:ext==='mov'?'video/quicktime':'video/mp4'});
                    try {
                        const copy=await encodeBrowser(file,{kbps:8000},AbortSignal.timeout(60000),
                            (n,total)=>{phase=n+'/'+total;},stage=>{phase=stage;});
                        const data=await new Promise((ok,fail)=>{
                            const reader=new FileReader();
                            reader.onload=()=>ok(reader.result.split(',')[1]);
                            reader.onerror=()=>fail(reader.error);
                            reader.readAsDataURL(copy);
                        });
                        results.push({ext,data});
                    } catch(e) {results.push({ext,error:phase+' · '+e.message});}
                }
                return results;
            },size);
            for(const {ext,error,data} of results) {
                const label='WebKit '+size+' '+ext;
                assert(!error,label+' failed at '+error);
                const path=join(dir,size+'-'+ext+'.mp4');
                writeFileSync(path,Buffer.from(data,'base64'),{flag:'wx'});
                const copy=probe(path), actual=pixels(path);
                assert.deepEqual(copy.streams,original.streams,label+' geometry or color');
                assert.deepEqual(copy.frames,original.frames,label+' presentation timestamps');
                // Check decoded samples too. Rewriting the tag alone cannot repair a range conversion.
                assert.equal(actual.length,reference.length);
                const area=90*160;
                let worst=0;
                for(let base=0;base<reference.length;base+=area*3/2) {
                    for(const [start,n] of [[0,area],[area,area/4],[area*5/4,area/4]]) {
                        let sum=0;
                        for(let i=base+start;i<base+start+n;i++)sum+=Math.abs(actual[i]-reference[i]);
                        worst=Math.max(worst,sum/n);
                    }
                }
                assert(worst<5,label+' plane mean absolute error '+worst);
                console.log('PASS',label,copy.frames.length,'timestamps, limited BT.709, worst plane MAE',worst.toFixed(2));
            }
        }
    } finally {
        try {await browser?.close();}
        finally {rmSync(dir,{recursive:true,force:true});}
    }
}
run().catch(e=>{console.error(e);process.exitCode=1;});
