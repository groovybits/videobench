// node tests/ui/record-rate.cjs [--hevc | --av1] · Chrome, ffmpeg with libx264, ffprobe.
// Test generated pictures and compressed AAC independently of the player.
'use strict';
const codec=process.argv.includes('--av1')?'av1':process.argv.includes('--hevc')?'hevc':'h264';
const assert=require('node:assert/strict');
const {execFileSync}=require('node:child_process');
const {writeFileSync}=require('node:fs');
const ffmpeg=(...args)=>execFileSync('ffmpeg',['-nostdin','-v','error','-n',...args],{timeout:15000,maxBuffer:8*1024*1024});
const inspect=(file,stream,fields)=>JSON.parse(execFileSync('ffprobe',['-v','error','-select_streams',stream,
    '-show_data_hash','sha256','-show_entries',fields,'-of','json',file],{timeout:15000}));
const audio=file=>inspect(file,'a','stream=sample_rate,channels,time_base,start_pts,duration_ts:packet=pts,duration,size,data_hash:packet_side_data=skip_samples,discard_padding');

require('./local-player.cjs')(async(page,file)=>{
    const original=file('stripe.mp4');
    ffmpeg('-f','lavfi','-i',"nullsrc=s=320x192:r=30:d=1,geq=lum='if(between(X,10*N,10*N+7),220,30)':cb=128:cr=128,setparams=range=limited:color_primaries=bt709:color_trc=bt709:colorspace=bt709",
        '-f','lavfi','-i','sine=f=880:r=48000:d=1','-c:a','aac','-c:v','libx264','-pix_fmt','yuv420p',
        '-colorspace','bt709','-color_range','tv','-color_primaries','bt709','-color_trc','bt709','-threads','1',original);
    const reference=audio(original);
    assert(reference.packets.length>40);
    const picker=await page.evaluateHandle(()=>document.createElement('input'));
    await picker.evaluate(input=>input.type='file');
    await picker.setInputFiles(original);
    for(const fps of ['source','24000/1001','24','25','30000/1001','30','50','60000/1001','60']){
        const transportOutput=codec==='h264' && fps==='30000/1001';
        const {bytes,track,sound}=await picker.evaluate(async(input,{fps,transportOutput,codec})=>{
            const {encodeBrowser}=await import('./quick-encode.js');
            let track,sound;
            const movie=await encodeBrowser(input.files[0],{fps,codec,kbps:900,gop:15,
                transportOutput,copyAudio:true,onVerified:t=>track=t,onAudio:a=>sound=a},new AbortController().signal);
            return {bytes:[...new Uint8Array(await movie.arrayBuffer())],track,sound};
        },{fps,transportOutput,codec});
        const output=file('output-'+fps.replace('/','-')+'.mp4');
        writeFileSync(output,Buffer.from(bytes));
        assert.equal(sound.status,'copied');
        assert.deepEqual(audio(output),reference,'AAC packet timing, priming, data and tail at '+fps);
        const [n,d=1]=(fps==='source'?'30':fps).split('/').map(Number);
        const count=Math.round(n/d);
        const {streams:[video],frames}=inspect(output,'v','stream=codec_name,time_base,duration_ts,profile,pix_fmt,color_transfer,color_primaries,color_space,color_range:frame=pts,key_frame');
        const [tick,hz]=video.time_base.split('/').map(Number);
        assert.equal(video.codec_name,codec);
        if(codec!=='h264'){
            assert.equal(video.profile,'Main');
            assert.deepEqual([video.pix_fmt,video.color_transfer,video.color_primaries,video.color_space,video.color_range],
                ['yuv420p','bt709','bt709','bt709','tv']);
        }
        let lastKey=-1,interval=0;
        for(const [i,frame] of frames.entries()){
            if(frame.key_frame)lastKey=i;
            assert(lastKey>=0);
            interval=Math.max(interval,i-lastKey+1);
        }
        assert.equal(track.maxGop,interval);
        assert.equal(video.duration_ts*tick,hz);
        assert.equal(frames.length,count);
        assert.equal(track.frames,count);
        assert(track.maxGop<=15);
        const stride=320*192;
        const planes=ffmpeg('-i',output,'-vf','extractplanes=y','-fps_mode','passthrough','-f','rawvideo','-');
        assert.equal(planes.length,stride*count);
        let seen=new Set();
        for(let i=0;i<count;i++){
            assert.equal(frames[i].pts*tick*n,i*d*hz);
            const source=Math.floor(i*d*30/n);
            seen.add(source);
            // One bright stripe advances by 10 pixels per source frame.
            const row=i*stride+stride/2;
            const markers=[];
            for(let k=0;k<30;k++) if(planes[row+10*k+4]>128) markers.push(k);
            assert.deepEqual(markers,[source],'Wrong picture for '+fps+' at frame '+i);
        }
        if(fps!=='source') {
            assert.equal(track.requestedFps,fps);
            assert.equal(track.dropped,30-seen.size);
            assert.equal(track.repeated,count-seen.size);
        }
        console.log(codec,fps,count,'pictures, verified PTS, luma, duration and AAC');
    }
    const limits=await page.evaluate(async codec=>{
        const {checkRecordingEncoder}=await import('./quick-encode.js');
        return Promise.all([{fps:'60',codec},{fps:'31',codec},{fps:'30',codec:'vp9'}].map(async plan=>{
            try { await checkRecordingEncoder({videoSeconds:61},[plan],new AbortController().signal); }
            catch(error) { return error.message; }
        }));
    },codec);
    assert.match(limits[0],/3,600/);
    assert(limits.slice(1).every(text=>/supported frame rate/.test(text)));
},'empty');
