// node tests/ui/apple-record.cjs or VIDEOBENCH_WEBKIT=1 node tests/ui/apple-record.cjs
// Exercise the real Record editor with a simulated Apple bridge and generated local clips.
'use strict';
const assert=require('node:assert/strict');
const {execFileSync}=require('node:child_process');
const {readFileSync}=require('node:fs');
const {randomUUID}=require('node:crypto');
require('./local-player.cjs')(async(page,fixture)=>{
    const q=id=>page.locator('#'+id), engine=q('record-engine'), run=q('encoder-run');
    const names=()=>Promise.all(['a','b'].map(side=>q('name-'+side).textContent()));
    const chunk=192*1024,issues=[];
    // This suite must never execute analysis or scoring, including on dialog close.
    await page.route(/\/engine\/(?:quality-)?worker\.js(?:\?|$)/,route=>{
        issues.push('Unexpected analysis worker');
        return route.abort();
    });
    page.on('dialog',async d=>{
        issues.push('Unexpected native dialog: '+d.message());
        await d.dismiss();
    });
    const ff=(...args)=>execFileSync('ffmpeg',['-nostdin','-v','error','-n',...args]);
    for(const side of ['a','b']) {
        ff('-f','lavfi','-i','testsrc2=s=640x360:r=24:d=1','-vf',side==='a'?'null':'hflip',
            '-an','-c:v','libx264','-threads','2','-preset','ultrafast','-crf','15',fixture(side+'.mp4'));
    }
    ff('-i',fixture('b.mp4'),'-c','copy',fixture('copy.mov'));
    const audio=new Map();
    for(const rate of [32000,44100,48000]) {
        const path=fixture('audio-'+rate+'.mp4');
        ff('-i',fixture('a.mp4'),'-f','lavfi','-i','sine=frequency=440:sample_rate='+rate+':duration=1',
            '-c:v','copy','-c:a','aac',path);
        audio.set(rate,readFileSync(path));
    }
    const a=readFileSync(fixture('a.mp4')),b=readFileSync(fixture('b.mp4')),mov=readFileSync(fixture('copy.mov'));
    assert([a,b,mov].every(bytes=>bytes.length>chunk),'Exercise more than one bridge message');

    async function open(rate=0) {
        await q('options-open').click();
        for(const id of ['auto-vmaf','auto-audio','auto-preview','auto-ai','auto-mux']) {
            if(await q(id).isChecked()) await q(id).uncheck();
            assert(!await q(id).isChecked());
        }
        // A new B defaults to scoring unless an explicit off change was received.
        await q('auto-vmaf').dispatchEvent('change');
        await q('options-close').click();
        await q('a').setInputFiles(rate?{name:'a.mp4',mimeType:'video/mp4',buffer:audio.get(rate)}:fixture('a.mp4'));
        await q('b').setInputFiles(fixture('b.mp4'));
        await q('encoder-open').click();
    }
    await open();
    assert(await engine.isHidden());
    await q('encoder-close').click();
    let job;
    await page.exposeFunction('appleRequest',async msg=>{
        try {
            const {id,input,output,mode}=job;
            job.ops.push(msg.op);
            if(msg.op==='start') {
                assert.deepEqual(msg,{op:'start',codec:job.codec,container:job.container,size:input.length,
                    bitrateKbps:4000,keepAudio:job.keepAudio});
                return {id,progress:!!job.metadata};
            }
            assert.equal(msg.id,id);
            assert.equal(Object.keys(msg).length,{append:4,encode:2,progress:2,omitMetadata:2,read:3,close:2}[msg.op]);
            if(msg.op==='append') {
                assert.equal(msg.offset,job.sent);
                const bytes=input.subarray(job.sent,job.sent+chunk);
                assert(bytes.length && bytes.toString('base64')===msg.base64,'Wrong input or chunk boundary');
                job.sent+=bytes.length;
                return true;
            }
            if(msg.op==='progress')return 0;
            if(msg.op==='encode' && job.metadata) {
                if(job.metadata==='malformed')return {metadataTracks:0};
                if(job.metadata==='late')return new Promise(resolve=>{job.reply=()=>resolve({metadataTracks:2});});
                return {metadataTracks:job.metadata==='escape'?1:2};
            }
            if(msg.op==='encode' || msg.op==='omitMetadata') {
                if(msg.op==='omitMetadata') assert.equal(job.metadata,'accept');
                assert.equal(job.sent,input.length);
                if(mode==='reject') throw Error('Synthetic encoding failure');
                if(mode==='cancel') return new Promise(resolve=>{
                    // Simulate a lost encode reply. The editor still has to unlock.
                    job.cancel=()=>{ job.closed=true; };
                    job.finish=resolve;
                });
                // Earlier Apple builds omitted the rate and always returned 48 kHz.
                if(job.rate) return {bytes:output.length,frames:24,samples:mode==='bad-count'?44100:job.rate,
                    width:640,height:360,hasAudio:true,audioChannels:1,...(job.legacy?{}:{audioSampleRate:job.rate}),
                    firstVideoUs:0,videoEndUs:1000000,
                    audioEndUs:1000000,videoKbps:2400};
                return {bytes:output.length,frames:24,samples:0,width:640,height:360,hasAudio:false,audioChannels:0,
                    firstVideoUs:0,videoEndUs:1000000,audioEndUs:0,videoKbps:2400};
            }
            if(msg.op==='read') {
                assert.equal(msg.offset,job.read);
                const bytes=output.subarray(job.read,job.read+chunk);
                assert(bytes.length);
                job.read+=bytes.length;
                return mode==='short'?'AQ==':bytes.toString('base64');
            }
            assert.equal(msg.op,'close');
            job.cancel?.();
            return true;
        } catch(error) {
            if(error.message!=='Synthetic encoding failure')issues.push(error.message);
            throw error;
        }
    });
    await page.addInitScript(()=>{
        Object.defineProperty(window,'webkit',{configurable:true,value:{messageHandlers:{
            videoBenchRecord:{postMessage:msg=>window.appleRequest(msg)}
        }}});
    });

    // Opt in on machines with an HEVC decoder and FFmpeg built with libx265.
    // A real first picture must succeed even if both paused preloads would fail.
    async function checkHEVC(scenario) {
        await page.evaluate(scenario=>{
            const log=window.pictureCheck={frames:[],preloads:0,starts:0};
            const video=HTMLVideoElement.prototype, load=video.load, canPlay=video.canPlayType;
            document.addEventListener('play',()=>log.starts++,true);
            video.load=function(){
                if (this.closest('#encoder-view') && this.hasAttribute('src')) {
                    log.preloads++;
                    return this.dispatchEvent(new Event('error'));
                }
                return load.call(this);
            };
            video.canPlayType=function(type){
                if (scenario==='unsupported' && type.includes('hvc1.')) return '';
                return canPlay.call(this,type);
            };
            window.VideoDecoder=class extends VideoDecoder {
                constructor(init) {
                    super({...init,output:frame=>{
                        log.frames.push([frame.timestamp,frame.displayWidth,frame.displayHeight]);
                        init.output(frame);
                    }});
                }
            };
        },scenario);
    }
    let hevc;
    async function test(mode,choice,reverse=false,rate=0,legacy=false,metadata='',picture='') {
        await page.reload();
        await open(rate);
        assert(await engine.isVisible());
        assert.equal(await engine.inputValue(),'browser');
        const [,codec,container]=choice.split('-');
        const input=rate?audio.get(rate):reverse?b:a,output=picture?hevc:rate?input:container==='mov'?mov:a;
        job={metadata,id:randomUUID().toUpperCase(),mode,codec,container,input,output,rate,legacy,keepAudio:!reverse,ops:[],sent:0,read:0};
        if(reverse) {
            await q('encoder-from').selectOption('b');
            await q('encoder-to').selectOption('a');
        }
        assert(await q('out-fps').isVisible(),'Browser settings are available in the Apple player');
        await engine.selectOption(choice);
        if(reverse) await q('encoder-copy-audio').uncheck();
        await q('encoder-preflight[data-state=selected]').waitFor();
        assert.deepEqual(job.ops,[],'Opening the editor must not transfer media');
        if(picture) await checkHEVC(picture);
        const original=await names();
        assert.deepEqual(original,['a.mp4','b.mp4']);
        const box=q('encoder-metadata'), decline=q('encoder-metadata-cancel'), omit=q('encoder-metadata-omit');
        const replace=()=>q('a').setInputFiles({name:'a.mp4',mimeType:'video/mp4',buffer:b});
        await run.click();
        if(metadata==='late') {
            await assertSoon(()=>!!job.reply);
            await replace();
            job.reply();
        } else if(metadata && metadata!=='malformed') {
            await box.waitFor();
            assert.equal(await box.getAttribute('role'),'group');
            assert.equal(await box.getAttribute('aria-label'),'Timed metadata');
            const note=await q('encoder-metadata-note').textContent();
            assert(note.includes(metadata==='escape'?'1 timed metadata track.':'2 timed metadata tracks.'));
            assert(note.includes('original file stays unchanged'));
            for(const key of [decline,omit]){
                assert.equal(await key.getAttribute('aria-describedby'),'encoder-metadata-note');
                assert(await key.evaluate(el=>{
                    const r=el.getBoundingClientRect(),d=el.closest('dialog');
                    return r.left>=0 && r.right<=innerWidth && r.top>=0 && r.bottom<=innerHeight &&
                        d.scrollWidth<=d.clientWidth+1 && document.elementFromPoint(r.x+r.width/2,r.y+r.height/2)===el;
                }),'Decision must fit and be reachable inside ENC');
            }
            assert(await decline.evaluate(el=>el===document.activeElement));
            assert(!job.ops.includes('omitMetadata')&&!job.ops.includes('read'));
            if(metadata==='cancel'){
                await omit.evaluate(el=>{window.retiredConsent=el;});
                await page.keyboard.press('Enter');
                await q('encoder-stop').waitFor({state:'hidden'});
                assert.deepEqual(await names(),original);
                assert.equal(job.ops.filter(op=>op==='close').length,1);
                assert(!job.ops.includes('omitMetadata'));
                job={...job,id:randomUUID().toUpperCase(),ops:[],sent:0,read:0};
                await run.click();
                await box.waitFor();
                await page.evaluate(()=>window.retiredConsent.click());
                await page.waitForTimeout(500);
                assert(await box.isVisible());
                assert(!job.ops.includes('omitMetadata')&&!job.ops.includes('progress'));
                await decline.click();
            } else if(metadata==='accept'){
                // WebKit’s default key navigation skips buttons with plain Tab.
                await page.keyboard.press(process.env.VIDEOBENCH_WEBKIT==='1'?'Alt+Tab':'Tab');
                assert(await omit.evaluate(el=>el===document.activeElement));
                await page.keyboard.press('Space');
            } else if(metadata==='replace'){
                await omit.evaluate(el=>{window.retiredConsent=el;});
                await replace();
                await page.evaluate(()=>window.retiredConsent.click());
            } else if(metadata==='stop') await q('encoder-stop').click();
            else if(metadata==='escape') await page.keyboard.press('Escape');
        }
        if(mode==='cancel') {
            await assertSoon(()=>!!job.cancel);
            await q('encoder-stop').click();
        }
        await q('encoder-stop').waitFor({state:'hidden',timeout:20000});
        assert.deepEqual(issues,[]);
        assert.equal(job.ops[0],'start');
        assert(job.ops.includes('encode'));
        assert.equal(job.ops.at(-1),'close');
        if(metadata) {
            assert.equal(await box.count(),0);
            assert.equal(job.ops.filter(op=>op==='close').length,1);
            assert(await q('encoder-view').isVisible());
            assert.equal(job.ops.filter(op=>op==='omitMetadata').length,metadata==='accept'?1:0);
            if(metadata==='accept') assert.match(await q('encoder-view').textContent(),/2 omitted/);
        }
        const status=await q('encoder-status').textContent();
        if(picture) {
            const observed=await page.evaluate(()=>window.pictureCheck);
            assert.deepEqual(observed,picture==='direct'?
                {frames:[[0,640,360]],preloads:0,starts:0}:
                {frames:[],preloads:2,starts:0},JSON.stringify({observed,status}));
            assert.equal(await q('encoder-view').locator('video').count(),0);
        }
        if(mode==='success' || mode==='save-only') {
            assert.equal(job.read,output.length,status);
            if(rate) {
                const report=await q('encoder-view').textContent();
                assert(report.includes('Mono AAC · '+rate/1000+' kHz'));
                assert(report.includes(rate+' samples per channel · ends at 1.000000 s'));
            }
            const result=await names(),target=reverse?0:1;
            assert.equal(result[1-target],original[1-target]);
            if(mode==='save-only') {
                assert.deepEqual(result,original);
                assert.match(status,/B is unchanged.*Save the completed copy/);
            } else {
                assert.notEqual(result[target],original[target],status);
                assert(result[target].endsWith('.'+container));
            }
            const [download]=await Promise.all([page.waitForEvent('download'),
                q('encoder-view').getByRole('button',{name:'Save '+container.toUpperCase(),exact:true}).click()]);
            assert.deepEqual(readFileSync(await download.path()),output);
        } else {
            assert.deepEqual(await names(),original,status);
            assert.equal(job.ops.includes('read'),mode==='short');
            assert(await q('record-handoff').isHidden());
            if(mode==='cancel') {
                assert.match(status,/cancel/i);
                assert(job.closed);
                job.finish({});
                await page.waitForTimeout(50);
                assert.deepEqual(await names(),original);
            }
        }
        await q('encoder-close').click();
        await q('encoder-view').waitFor({state:'hidden'});
        if(mode==='success')await page.waitForTimeout(700); // Two-deck auto-preview waits 550 ms.
        for(const id of ['auto-preview','auto-audio','auto-vmaf'])assert(!await q(id).isChecked());
        assert(await q('stop').isHidden() && await q('results').isHidden());
        assert.deepEqual(issues,[]);
        console.log('PASS simulated Apple bridge',choice,reverse?'B → A':'A → B',mode,rate||'silent',metadata,legacy?'legacy':'');
    }
    async function assertSoon(predicate) {
        for(let i=0;i<100 && !predicate();i++)await new Promise(resolve=>setTimeout(resolve,40));
        assert(predicate(),JSON.stringify(issues));
    }
    const size=page.viewportSize();
    await page.setViewportSize({width:320,height:640});
    await test('metadata-cancel','apple-hevc-mov',false,0,false,'cancel');
    await test('success','apple-h264-mp4',false,48000,false,'accept');
    for(const decision of ['escape','stop','replace','late','malformed'])
        await test('metadata-cancel','apple-hevc-mov',false,0,false,decision);
    await page.setViewportSize(size);
    await test('reject','apple-hevc-mov');
    await test('cancel','apple-hevc-mp4');
    await test('short','apple-h264-mp4');
    await test('bad-rate','apple-h264-mp4',false,32000);
    await test('bad-count','apple-h264-mp4',false,48000);
    await test('success','apple-h264-mp4',false,44100);
    await test('success','apple-h264-mp4',false,48000);
    await test('success','apple-h264-mp4',false,48000,true);
    await test('success','apple-h264-mp4');
    await test('success','apple-h264-mov',true);
    if(process.env.VIDEOBENCH_APPLE_HEVC==='1') {
        const path=fixture('hevc.mp4');
        ff('-i',fixture('a.mp4'),'-an','-c:v','libx265','-pix_fmt','yuv420p','-preset','ultrafast',
            '-x265-params','pools=none:frame-threads=1:log-level=error:bframes=0:keyint=24',
            '-tag:v','hvc1','-movflags','+faststart',path);
        hevc=readFileSync(path);
        await test('success','apple-hevc-mp4',false,0,false,'','direct');
        await test('save-only','apple-hevc-mp4',false,0,false,'','unsupported');
    }
},'empty');
