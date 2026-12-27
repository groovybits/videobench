// SPDX-License-Identifier: LGPL-2.1-or-later
// Single-deck HLS preview. browser.cjs intercepts every request using local fixtures.
'use strict';
const assert=require('node:assert/strict');
const {execFileSync}=require('node:child_process');
const {readFileSync}=require('node:fs');
const {dirname}=require('node:path');

require('./browser.cjs')(async({p,fixture,media,clips,requests,click,done,text})=>{
    const q=id=>p.locator('#'+id);
    const source='source.mp4', playlist='sample.m3u8', transport='transport.m3u8';
    const ffmpeg=(...args)=>execFileSync('ffmpeg',['-nostdin','-v','error','-n',...args],
        {cwd:dirname(fixture(source)),timeout:30000});
    ffmpeg('-f','lavfi','-i','testsrc2=size=320x192:rate=24:duration=2',
        '-f','lavfi','-i','sine=frequency=440:sample_rate=48000:duration=2',
        '-c:v','libx264','-pix_fmt','yuv420p','-threads:v','1','-bf','0','-g','48',
        '-c:a','aac','-metadata:s:a:0','language=eng',source);
    for(const [type,name,part] of [['fmp4',playlist,'sample0.m4s'],['mpegts',transport,'transport0.ts']]) {
        ffmpeg('-i',source,'-c','copy','-metadata:s:a:0','language=eng','-f','hls',
            '-hls_segment_type',type,'-hls_time','2','-hls_list_size','0',name);
        const manifest=readFileSync(fixture(name),'utf8');
        assert.deepEqual(manifest.split(/\r?\n/).filter(s=>s&&!s.startsWith('#')),[part]);
        assert.match(manifest,/#EXTINF:2(?:\.0+)?,/);
    }
    // A transport playlist should stop before any segment request.
    clips.push(transport);
    await click('options-open');
    for(const id of ['auto-preview','auto-vmaf','auto-audio','auto-mux','auto-ai']) {
        await q(id).uncheck();
        await q(id).dispatchEvent('change');
        assert(!await q(id).isChecked());
    }
    await click('options-close');
    await p.evaluate(()=>{
        const level=document.querySelector('#speaker-level');
        level.value='0';
        level.dispatchEvent(new Event('input'));
        // Observe the player's real Audio element. Retain its exact Blob for independent decoding.
        const blobs=new Map(), create=URL.createObjectURL;
        URL.createObjectURL=blob=>{
            const url=create(blob);
            blobs.set(url,blob);
            return url;
        };
        window.Audio=class extends Audio {
            play() {
                window.monitor={element:this,input:blobs.get(this.src)};
                return super.play();
            }
        };
    });
    async function load(name) {
        await q('feed-a').locator('summary').click();
        await q('url-a').fill(media+name);
        await click('load-a');
        await done();
        assert.equal(await q('url-a').inputValue(),'');
    }
    // Simulate missing and over-limit dimensions on the same source, then
    // restore the real getters. Host codec support varies across browsers.
    async function checkSizes(expectedName,expectedRequests,limit) {
        for (const [width,height,reason] of [
            [0,0,/didn’t report a picture size.*H\.264/],
            [7680,4320,limit]
        ]) {
            const restore=await p.evaluateHandle(([w,h])=>{
                const proto=HTMLVideoElement.prototype;
                const descriptors=Object.getOwnPropertyDescriptors(proto);
                Object.defineProperties(proto,{videoWidth:{get:()=>w},videoHeight:{get:()=>h}});
                return ()=>Object.defineProperties(proto,{
                    videoWidth:descriptors.videoWidth,videoHeight:descriptors.videoHeight
                });
            },[width,height]);
            try {
                await click('play-a');
                await done();
                const message=await text('status');
                assert.match(message,reason);
                if (width || expectedRequests.length) assert.doesNotMatch(message,/Open ENC/);
                else if (await p.evaluate(()=>isSecureContext && !!window.VideoEncoder && !!window.VideoFrame))
                    assert.match(message,/Open ENC.*on B/);
                assert.equal(await q('name-a').textContent(),expectedName);
                assert(await q('play-b').isDisabled());
                assert.deepEqual(requests,expectedRequests);
                assert(!await p.evaluate(()=>!!window.monitor));
            } finally {
                await restore.evaluate(fn=>{fn();});
                await restore.dispose();
            }
        }
    }
    await q('a').setInputFiles(fixture(source));
    await done();
    await checkSizes(source,[],/up to 4K UHD/);
    await load(playlist);
    const loaded=[playlist,'init.mp4','sample0.m4s'];
    assert.deepEqual(requests,loaded);
    assert.equal(await q('name-a').textContent(),'HLS-segment.mp4');
    assert.match(await text('status'),/Loaded one HLS segment in deck A/);
    assert(await q('play-b').isDisabled());
    assert.equal(await q('play-a').getAttribute('aria-pressed'),'false');
    await checkSizes('HLS-segment.mp4',loaded,/up to 1080p/);
    console.log('PASS missing dimensions and known size limit give distinct messages for files and HLS');
    await click('play-a');
    await p.waitForFunction(()=>document.querySelector('#play-a').getAttribute('aria-pressed')==='true',
        null,{timeout:30000});
    assert(!await p.evaluate(()=>!!window.monitor));
    await click('sound-a');
    await p.waitForFunction(()=>{
        const a=window.monitor?.element;
        return a && !a.paused && !a.seeking && !a.error && a.readyState>=2 && a.currentTime>.15;
    });
    const clock=await p.evaluate(()=>monitor.element.currentTime);
    await p.waitForFunction(t=>!monitor.element.paused && !monitor.element.seeking &&
        monitor.element.currentTime>t+.12,clock);
    assert.match(await text('speaker-note'),/Source A/);
    await click('play-a');
    await click('sound-off');
    assert(await p.evaluate(()=>monitor.element.paused));
    const input=Buffer.from(await p.evaluate(()=>new Promise((resolve,reject)=>{
        const reader=new FileReader();
        reader.onload=()=>resolve(reader.result.split(',')[1]);
        reader.onerror=()=>reject(reader.error);
        reader.readAsDataURL(monitor.input);
    })),'base64');
    const streams=JSON.parse(execFileSync('ffprobe',['-v','error','-f','mov','-i','pipe:0',
        '-show_entries','stream=codec_name:stream_tags=language','-of','json'],{input,timeout:10000})).streams;
    assert.deepEqual(streams.map(s=>s.codec_name),['h264','aac']);
    assert.equal(streams[1].tags.language,'eng');
    const pcm=execFileSync('ffmpeg',['-nostdin','-v','error','-f','mov','-i','pipe:0','-map','0:a:0',
        '-ac','1','-ar','48000','-f','s16le','pipe:1'],{input,timeout:10000});
    assert(pcm.length>=144002);
    let hz=0;
    for(let i=24000;i<72000;i++) if(pcm.readInt16LE(i*2)<=0 && pcm.readInt16LE(i*2+2)>0) hz++;
    assert(Math.abs(hz-440)<=1,'Unexpected speaker input '+hz+' Hz');
    assert.deepEqual(requests,loaded);
    console.log('PASS Play A and Sound A · 2 s H.264 fMP4 · advancing audio clock · AAC eng ·',hz,'Hz');

    await load(transport);
    const refusal=await text('status');
    assert.match(refusal,/MPEG-TS segments.*require fMP4.*Scan A/);
    assert.deepEqual(requests,[...loaded,transport]);
    assert.equal(await q('name-a').textContent(),'HLS-segment.mp4');
    assert(await q('play-a').isEnabled() && await q('play-b').isDisabled());
    console.log('PASS',refusal,'Local fixture requests:',requests.join(', '));
},{reels:true});
