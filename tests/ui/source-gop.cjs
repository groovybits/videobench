// SPDX-License-Identifier: LGPL-2.1-or-later
// Real WebCodecs encodes of generated clips. FFprobe independently reads
// the pictures to check size, keyframe spacing and the presentation clock.
'use strict';
const assert=require('node:assert/strict');
const {execFileSync}=require('node:child_process');
const {writeFileSync}=require('node:fs');

require('./local-player.cjs')(async(page,fixture)=>{
    const ff=(...args)=>execFileSync('ffmpeg',['-nostdin','-n','-v','error',...args],{timeout:30000});
    const probe=file=>JSON.parse(execFileSync('ffprobe',['-v','error','-select_streams','v:0',
        '-show_entries','frame=key_frame,pts_time:stream=width,height','-of','json',file],{timeout:30000}));
    function make(name,size,frames) {
        const path=fixture(name+'.mp4');
        ff('-f','lavfi','-i','testsrc2=size='+size+':rate=12','-frames:v',String(frames),
            '-c:v','libx264','-threads','2','-bf','0','-preset','ultrafast',path);
        return path;
    }
    const source=make('source','320x180',27), portrait=fixture('portrait.mov');
    ff('-display_rotation','-90','-i',source,'-c','copy',portrait);
    await page.evaluate(()=>{
        const input=document.createElement('input');
        input.type='file'; input.id='source-gop'; input.hidden=true;
        document.body.append(input);
    });
    async function encode(path,settings,mode) {
        await page.locator('#source-gop').setInputFiles(path);
        return page.evaluate(async({settings,mode})=>{
            const {encodeBrowser}=await import('./quick-encode.js');
            const file=document.getElementById('source-gop').files[0];
            const original=VideoEncoder.prototype.encode,support=VideoEncoder.isConfigSupported;
            const requests=[];
            let receipt,index=0;
            VideoEncoder.prototype.encode=function(frame,options) {
                if (options.keyFrame) requests.push(index);
                index++;
                return original.call(this,frame,mode==='ignore'?{keyFrame:index===1}:options);
            };
            if (mode==='limited') VideoEncoder.isConfigSupported=async config=>
                config.width>1280?{supported:false}:support.call(VideoEncoder,config);
            try {
                const output=await encodeBrowser(file,{kbps:1500,copyAudio:false,...settings,
                    onVerified:track=>{receipt=track;}},AbortSignal.timeout(30000));
                const encoded=await new Promise((resolve,reject)=>{
                    const reader=new FileReader();
                    reader.onload=()=>resolve(reader.result.split(',')[1]);
                    reader.onerror=()=>reject(reader.error);
                    reader.readAsDataURL(output);
                });
                return {encoded,receipt,requests};
            } catch (error) { return {error:error.message,receipt,requests}; }
            finally {
                VideoEncoder.prototype.encode=original;
                VideoEncoder.isConfigSupported=support;
            }
        },{settings,mode});
    }
    async function verify(path,name,size,settings,requested,mode) {
        const result=await encode(path,settings,mode);
        assert(!result.error,result.error);
        const copy=fixture(name+'.mp4');
        writeFileSync(copy,Buffer.from(result.encoded,'base64'),{flag:'wx'});
        const {frames,streams:[stream]}=probe(copy);
        assert.deepEqual([stream.width,stream.height],size);
        assert.deepEqual([result.receipt.width,result.receipt.height],size);
        assert.deepEqual(frames.map(r=>r.pts_time),probe(path).frames.map(r=>r.pts_time));
        assert.deepEqual(result.requests,requested);
        if (settings.gop) {
            const keys=frames.flatMap((row,i)=>row.key_frame?[i]:[]);
            assert.equal(keys[0],0);
            const longest=Math.max(...keys.map((k,i)=>(keys[i+1]??frames.length)-k));
            assert(longest<=settings.gop);
            assert.equal(result.receipt.maxGop,longest);
        } else assert(!('maxGop' in result.receipt));
    }
    await verify(source,'exact',[320,180],{sourceSize:true,gop:5},[0,5,10,15,20,25]);
    await verify(portrait,'rotated',[180,320],{sourceSize:true,gop:600},[0]);
    await verify(source,'all-keys',[160,90],{width:160,height:90,gop:1},Array.from({length:27},(_,i)=>i));
    await verify(source,'quick',[320,180],{},[0,24]);
    console.log('PASS source dimensions, rotation, GOP 1/5/600, FFprobe keyframes, timestamps and default 2 s requests');

    const tooLarge=make('oversize','2048x1152',3), hd=make('hd','1440x810',3);
    assert.match((await encode(tooLarge,{sourceSize:true})).error,/Source size 2048 × 1152.*1920.*FFmpeg/);
    assert.match((await encode(hd,{sourceSize:true},'limited')).error,/No H.264 encoder accepted 1440 × 810/);
    await verify(hd,'auto',[1280,720],{},[0],'limited');
    for (const gop of [0,601,1.5,'1',null]) assert.match((await encode(source,{gop})).error,/GOP/);
    for (const settings of [{sourceSize:1},{sourceSize:true,width:320,height:180}])
        assert.match((await encode(source,settings)).error,/Source size/);
    const ignored=await encode(source,{gop:1},'ignore');
    assert.match(ignored.error,/exceeded the requested GOP/);
    assert(!ignored.receipt && !ignored.encoded);
    console.log('PASS oversized and unsupported Source refusals, Auto fallback, invalid settings and ignored keyframe requests');
},'empty');
