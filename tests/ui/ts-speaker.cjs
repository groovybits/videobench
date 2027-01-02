// SPDX-License-Identifier: LGPL-2.1-or-later
// Explicit solo playback. Inspect the actual local blob supplied to the speaker.
// Generated tones only. No comparison, device access or system audio capture.
'use strict';
const assert=require('node:assert/strict');
const {execFileSync}=require('node:child_process');
const {writeFileSync}=require('node:fs');
const ff=(...args)=>execFileSync('ffmpeg',['-nostdin','-v','error','-n',...args],{timeout:20000});

require('./local-player.cjs')(async(page,file)=>{
    const q=id=>page.locator('#'+id);
    const master=file('tones.mp4');
    ff('-f','lavfi','-i','testsrc2=s=320x192:r=25:d=2',
        '-f','lavfi','-i','sine=f=440:r=48000:d=2','-f','lavfi','-i','sine=f=880:r=48000:d=2',
        '-map','0:v','-map','1:a','-map','2:a','-c:v','libx264','-bf','0','-threads','1',
        '-vf','setparams=range=tv:color_primaries=bt709:color_trc=bt709:colorspace=bt709','-c:a','aac',master);
    function make(name,...args) {
        ff('-i',master,'-map','0:v','-map','0:a:0',...args,'-c','copy',file(name));
    }
    make('single.ts','-mpegts_service_id','101');
    make('multiple.ts','-map','0:a:1','-mpegts_service_id','101');
    make('services.ts','-map','0:v','-map','0:a:1',
        '-program','program_num=101:st=0:st=1','-program','program_num=202:st=2:st=3');
    await q('options-open').click();
    for (const id of ['auto-vmaf','auto-preview','auto-audio','auto-ai']) {
        await q(id).uncheck();
        await q(id).dispatchEvent('change');
    }
    await q('options-close').click();
    await q('speaker-level').evaluate(el=>{el.value='0';el.dispatchEvent(new Event('input'))});
    await page.evaluate(()=>{
        const create=URL.createObjectURL, revoke=URL.revokeObjectURL;
        window.monitor={tracks:new Map(),played:[],revoked:[]};
        URL.createObjectURL=blob=>{
            const url=create(blob);
            if(blob.type==='audio/mp4')monitor.tracks.set(url,blob);
            return url;
        };
        URL.revokeObjectURL=url=>{monitor.revoked.push(url);revoke(url)};
        window.Audio=class extends Audio {
            play(){monitor.played.push(this);return super.play()}
        };
    });
    const count=()=>page.evaluate(()=>monitor.played.length);
    async function open(name,program=101,pid=256) {
        const before=await count();
        if(name)await q('a').setInputFiles(file(name));
        if(!name || name==='services.ts')await q('ts-video-a').selectOption(program+':'+pid);
        await page.waitForFunction(({program,pid})=>document.querySelector('#name-a').title===
            'Program '+program+' · Video PID '+pid && !document.querySelector('#play-a').disabled,{program,pid});
        await q('play-a').click();
        // The speed control becomes available when solo playback opens.
        await q('speed').selectOption('0.25');
        await page.waitForFunction(()=>document.querySelector('#play-a').getAttribute('aria-pressed')==='true');
        assert.match(await q('sampling-note').textContent(),/No pairing attempted/);
        assert.equal(await count(),before,'Muted playback must not start audio');
    }
    async function hear(expected,name) {
        const before=await count();
        await q('sound-a').click();
        await page.waitForFunction(n=>{
            const a=monitor.played[n];
            return a && !a.paused && !a.seeking && a.readyState>=2 && a.currentTime>.35;
        },before);
        const reading=await page.evaluate(n=>{
            const a=monitor.played[n], clock=document.querySelector('#counter-a').textContent;
            return {time:a.currentTime,clock:Number(clock.split(':')[1]),url:a.src};
        },before);
        assert(Math.abs(reading.time-reading.clock)<.15,JSON.stringify(reading));
        await q('play-a').click();
        assert(await page.evaluate(n=>monitor.played[n].paused&&!monitor.played[n].hasAttribute('src'),before));
        const b64=await page.evaluate(url=>new Promise((resolve,reject)=>{
            const r=new FileReader();
            r.onload=()=>resolve(r.result.split(',')[1]);
            r.onerror=reject;
            r.readAsDataURL(monitor.tracks.get(url));
        }),reading.url);
        const path=file(name+'.m4a');
        writeFileSync(path,Buffer.from(b64,'base64'));
        const pcm=ff('-i',path,'-ac','1','-ar','48000','-f','s16le','pipe:1');
        // Some decoders emit the padded tail of the final 1024-sample AAC
        // packet. Check the exact presentation and prove any extra samples
        // are from that packet. Never tolerate lost or shifted samples.
        const expectedSamples=48000*2;
        const {streams:[stream],packets}=JSON.parse(execFileSync('ffprobe',['-v','error','-select_streams','a:0',
            '-show_entries','stream=codec_name,time_base,start_pts,duration_ts:packet=pts',
            '-of','json',path],{timeout:20000}));
        assert.deepEqual([stream.codec_name,stream.time_base,stream.start_pts,stream.duration_ts],
            ['aac','1/48000',0,expectedSamples]);
        const padded=Math.ceil(expectedSamples/1024)*1024;
        if (pcm.length!==2*expectedSamples) {
            assert.equal(pcm.length,2*padded);
            assert.equal(packets.at(-1).pts+1024,padded);
            assert(packets.every((pkt,i)=>pkt.pts===packets[0].pts+i*1024));
            assert(packets[0].pts<=0 && packets[0].pts>=-1024);
            console.log(name,'final AAC packet padding',padded-expectedSamples,'samples');
        }
        let hz=0;
        for(let i=12000;i<60000;i++)if(pcm.readInt16LE(i*2)<0 && pcm.readInt16LE(i*2+2)>=0)hz++;
        assert(Math.abs(hz-expected)<=1,name+' measured '+hz);
        console.log(name,hz,'Hz, audio',reading.time,'picture',reading.clock);
        return reading.url;
    }
    // Stall the actual AAC packet read. Mute before the first chunk resolves,
    // then release it. A late completion must not create a URL or play.
    await page.evaluate(()=>{
        const read=Blob.prototype.arrayBuffer;
        Blob.prototype.arrayBuffer=async function(){
            const note=document.getElementById('speaker-note').textContent;
            if (!note.includes('Opening AAC · Program 101 · PID 257')) { monitor.ignored=[note,this.size];return read.call(this); }
            Blob.prototype.arrayBuffer=read;
            const bytes=await read.call(this);
            await new Promise(done=>{monitor.release=done});
            return bytes;
        };
    });
    await open('single.ts');
    await q('sound-a').click();
    await page.waitForFunction(()=>!!monitor.release).catch(async error=>{
        const state=await page.evaluate(()=>({
            ignored: monitor.ignored, playing:document.getElementById('play-a').getAttribute('aria-pressed'),
            cue:document.getElementById('counter-a').textContent,
            speaker:document.getElementById('speaker-note').textContent
        }));
        throw Error('Single AAC did not reach the stalled read: '+JSON.stringify(state),{cause:error});
    });
    await q('sound-a').click();
    await page.evaluate(()=>{monitor.release();return new Promise(done=>requestAnimationFrame(()=>requestAnimationFrame(done)))});
    assert.equal(await count(),0);
    assert.equal(await page.evaluate(()=>monitor.tracks.size),0);
    assert.equal(await q('speaker-note').textContent(),'Muted');
    const first=await hear(440,'single');
    await open('services.ts',202,258);
    assert(await page.evaluate(url=>monitor.revoked.includes(url),first));
    const second=await hear(880,'second service');
    await open(null,101,256);
    assert(await page.evaluate(url=>monitor.revoked.includes(url),second));
    await hear(440,'first service');
    await open('multiple.ts');
    const before=await count();
    await q('sound-a').click();
    await q('speaker-note').filter({hasText:/Sound unavailable/}).waitFor({state:'attached'});
    assert.equal(await count(),before,'Ambiguous AAC reached playback');
    // Ordinary MP4 must keep using the native movie element.
    await q('sound-a').click();
    await q('play-a').click();
    ff('-i',master,'-map','0:v','-map','0:a:0','-c','copy',file('movie.mp4'));
    await q('a').setInputFiles(file('movie.mp4'));
    await q('play-a').click();
    await page.waitForFunction(()=>document.querySelector('#originals video')?.currentTime>.05);
    await q('sound-a').click();
    await page.waitForFunction(()=>{
        const movie=document.querySelector('#originals video');
        return movie && !movie.paused && movie.currentTime>.25 && !movie.muted;
    });
    assert.equal(await count(),before,'Native movie started a separate audio element');
    console.log('PASS mute cancellation, single AAC, program switch, cleanup, ambiguous refusal and native movie');
},'empty');
