// SPDX-License-Identifier: LGPL-2.1-or-later
'use strict';
// Generated tones only. Inspect the exact speaker input and the independent ENC download.
const assert=require('node:assert/strict');
const {quick}=require('./encoder-panels.cjs');
const {execFileSync}=require('node:child_process');
const {writeFileSync}=require('node:fs');
const ff=(...args)=>execFileSync('ffmpeg',['-nostdin','-v','error','-n',...args],{timeout:20000});
function measure(path,expected) {
    const pcm=ff('-i',path,'-map','0:a:0','-ar','48000','-ac','1','-f','s16le','pipe:1');
    assert(pcm.length>=120002);
    let hz=0;
    for(let i=12000;i<60000;i++)if(pcm.readInt16LE(i*2)<0 && pcm.readInt16LE(i*2+2)>=0)hz++;
    assert(Math.abs(hz-expected)<=1,'Expected '+expected+' Hz, measured '+hz);
    return hz;
}

require('./local-player.cjs')(async(page,file)=>{
    const q=id=>page.locator('#'+id);
    const listen=q('ts-listen-a'), keep=q('encoder-ts-audio');
    const master=file('tones.mp4');
    ff('-f','lavfi','-i','testsrc2=s=320x192:r=25:d=3',
        '-f','lavfi','-i','sine=f=440:r=48000:d=3','-f','lavfi','-i','sine=f=880:r=48000:d=3',
        '-map','0:v','-map','1:a','-map','2:a','-metadata:s:a:0','language=eng','-metadata:s:a:1','language=spa',
        '-vf','setparams=range=tv:color_primaries=bt709:color_trc=bt709:colorspace=bt709',
        '-c:v','libx264','-bf','0','-g','25','-threads','1','-c:a','aac',master);
    const normal=['-map','0:v','-map','0:a:0','-map','0:a:1'];
    const reversed=['-map','0:v','-map','0:a:1','-map','0:a:0'];
    for(const [name,maps] of [['normal.ts',normal],['reverse.ts',reversed]])
        ff('-i',master,...maps,'-c','copy','-mpegts_service_id','101',file(name));
    ff('-i',master,...normal,...reversed,'-c','copy','-program','program_num=101:st=0:st=1:st=2',
        '-program','program_num=202:st=3:st=4:st=5',file('services.ts'));

    async function setup() {
        await q('options-open').click();
        for(const id of ['auto-vmaf','auto-preview','auto-audio','auto-ai','auto-mux']) {
            await q(id).uncheck();
            await q(id).dispatchEvent('change');
        }
        await q('options-close').click();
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
                play(){monitor.played.push({element:this,url:this.src});return super.play()}
            };
        });
    }
    const count=()=>page.evaluate(()=>monitor.played.length);
    async function open(name,program=101,pid=256) {
        const before=await count();
        // Explicit Scan A still reads program tables with all automatic checks off.
        if(name)await q('ts-scan-a').setInputFiles(file(name));
        if(!name || name==='services.ts')await q('ts-video-a').selectOption(program+':'+pid);
        await page.waitForFunction(({name,program,pid})=>{
            const deck=document.querySelector('#name-a');
            return (!name || name==='services.ts' || deck.textContent.includes(name)) &&
                deck.title==='Program '+program+' · Video PID '+pid && !document.querySelector('#play-a').disabled &&
                document.querySelector('#ts-listen-a').options.length===3;
        },{name,program,pid});
        await listen.waitFor();
        assert.equal(await listen.inputValue(),'','Obsolete listening choice');
        assert.equal(await count(),before,'Source change started sound');
    }
    async function play(english) {
        const before=await count();
        assert.equal(await listen.locator('option[value="'+english+'"]').textContent(),'eng · AAC · PID '+english);
        await listen.selectOption(english);
        await q('play-a').click();
        await page.waitForFunction(()=>document.querySelector('#play-a').getAttribute('aria-pressed')==='true');
        assert.equal(await count(),before,'Selecting a PID or playing muted started sound');
        await q('speaker-level').evaluate(el=>{el.value='0';el.dispatchEvent(new Event('input'))});
    }
    async function hear(english) {
        const index=await count();
        await q('sound-a').click();
        await page.waitForFunction(i=>{
            const a=monitor.played[i]?.element;
            return a && !a.paused && !a.seeking && a.readyState>=2 && a.currentTime>.15;
        },index);
        const note=await q('speaker-note').textContent();
        assert(note.includes('eng') && note.includes('PID '+english),note);
        return index;
    }
    async function check(name,english,spanish) {
        await open(name);
        await play(english);
        const index=await hear(english);
        await q('play-a').click();
        await q('sound-a').click();
        const data=await page.evaluate(i=>new Promise((resolve,reject)=>{
            const reader=new FileReader();
            reader.onload=()=>resolve(reader.result.split(',')[1]);
            reader.onerror=reject;
            reader.readAsDataURL(monitor.tracks.get(monitor.played[i].url));
        }),index);
        const speaker=file(name+'.m4a');
        writeFileSync(speaker,Buffer.from(data,'base64'));
        const heard=measure(speaker,440);
        const audio=JSON.parse(execFileSync('ffprobe',['-v','error','-select_streams','a','-show_entries',
            'stream_tags=language','-of','json',speaker],{timeout:20000})).streams;
        assert.equal(audio.length,1);
        assert.equal(audio[0].tags?.language,'eng');
        await page.locator('#encoder-open:visible').first().click();
        await quick(page);
        await keep.waitFor();
        assert.equal(await keep.inputValue(),'','ENC inherited the speaker PID');
        assert(await q('encoder-run').isDisabled());
        await keep.selectOption(spanish);
        await page.locator('#encoder-run:enabled').waitFor();
        const msg=await q('encoder-ts-notice').innerText();
        assert(msg.includes('Keep spa · AAC · PID '+spanish) && msg.includes('Omit eng · AAC · PID '+english),msg);
        assert.equal(await listen.inputValue(),english,'ENC changed the listening PID');
        await q('encoder-run').click();
        await q('encoder-stop').waitFor({state:'hidden',timeout:30000});
        assert.match(await q('encoder-status').innerText(),/Copy ready in B/);
        const save=q('encoder-editor').getByRole('button',{name:'Save MP4',exact:true});
        await save.waitFor();
        const [download]=await Promise.all([page.waitForEvent('download',{timeout:15000}),save.click()]);
        const output=await download.path();
        const {streams}=JSON.parse(execFileSync('ffprobe',['-v','error','-show_entries',
            'stream=codec_name:stream_tags=language','-of','json',output],{timeout:20000}));
        assert.deepEqual(streams.map(s=>s.codec_name),['h264','aac']);
        assert.equal(streams[1].tags?.language,'spa');
        console.log(name,'speaker eng PID',english,heard,'Hz, saved spa PID',spanish,measure(output,880),'Hz');
    }
    async function cancel(program,pending) {
        await open(program?'services.ts':'normal.ts');
        await play('257');
        const initial=await page.evaluate(()=>monitor.tracks.size);
        let active;
        if(pending) {
            // Stall only this deck's AAC read. Leave the replacement and
            // picture decoder free to use their own slices.
            await page.evaluate(name=>{
                const slice=Blob.prototype.slice;
                Blob.prototype.slice=function(...args){
                    const part=slice.apply(this,args);
                    if(this.name===name && args[0]===0){
                        Blob.prototype.slice=slice;
                        part.arrayBuffer=async()=>{
                            const bytes=await Blob.prototype.arrayBuffer.call(part);
                            await new Promise(done=>{monitor.release=done});
                            return bytes;
                        };
                    }
                    return part;
                };
            },program?'services.ts':'normal.ts');
            await q('sound-a').click();
            await page.waitForFunction(()=>!!monitor.release);
        } else active=await hear('257');
        const before=await count();
        if(program)await open(null,202,259);
        else await open('reverse.ts');
        if(pending) {
            await page.evaluate(()=>{
                monitor.release();
                delete monitor.release;
                return new Promise(done=>requestAnimationFrame(()=>requestAnimationFrame(done)));
            });
            assert.equal(await page.evaluate(()=>monitor.tracks.size),initial,'Cancelled read created a speaker URL');
        } else {
            assert(await page.evaluate(i=>{
                const {element,url}=monitor.played[i];
                return element.paused && !element.hasAttribute('src') && monitor.revoked.includes(url);
            },active),'Old audio still attached');
        }
        assert.equal(await count(),before,'Old audio restarted');
        for(const deck of ['a','b'])assert.equal(await q('sound-'+deck).getAttribute('aria-pressed'),'false');
        await q('play-a').click();
        await page.waitForFunction(()=>document.querySelector('#play-a').getAttribute('aria-pressed')==='true');
        await q('sound-a').click();
        await q('speaker-note').filter({hasText:/Sound unavailable/}).waitFor({state:'attached'});
        assert.equal(await count(),before,'Ambiguous replacement played without an explicit choice');
        await q('sound-a').click();
        await q('play-a').click();
        console.log('PASS',program?'program switch':'source replacement',pending?'pending':'active','and unselected refusal');
    }
    async function unsupportedSound() {
        const data=file('unknown.bin');
        writeFileSync(data,Buffer.from('Private data'));
        for (const [codec,pid,expected] of [
            ['ac3',441,'AC-3 audio (PID 441) can’t play here.'],
            ['mp2',257,'MPEG-1 audio (PID 257) can’t play here.'],
            ['none',null,'No audio track is listed.'],
            ['data',451,'PID 451 is an unidentified stream. Audio type unknown.']
        ]) {
            const source=file(codec+'.ts');
            const stream=codec==='none' ? ['-map','0:v','-an'] :
                codec==='data' ? ['-f','data','-i',data,'-map','0:v','-map','1:0','-c:d','copy'] :
                ['-map','0:v','-map','0:a:0','-c:a',codec];
            // Keep AVC so this covers the picture-only path. The MPEG-2
            // monitor accepts compatible AC-3 and MP2 tracks.
            ff('-i',master,...stream,'-c:v','copy',
                ...(pid===null?[]:['-streamid','1:'+pid]),'-mpegts_service_id','101',source);
            await open('normal.ts');
            await play('257');
            const old=await hear('257');
            const before=await count();
            await q('ts-scan-a').setInputFiles(source);
            const warning='Picture only. '+expected;
            await q('ts-ready-a').filter({hasText:warning}).waitFor();
            assert(await listen.isHidden());
            assert(await page.evaluate(i=>{
                const {element,url}=monitor.played[i];
                return element.paused && !element.hasAttribute('src') && monitor.revoked.includes(url);
            },old));
            await q('play-a').click();
            await page.waitForFunction(()=>document.querySelector('#play-a').getAttribute('aria-pressed')==='true');
            await q('sound-a').click();
            await q('speaker-note').filter({hasText:warning}).waitFor();
            assert.equal(await count(),before);
            assert.doesNotMatch(await q('speaker-note').textContent(),/Listen|Layer|MP2/i);
            await q('sound-a').click();
            await q('play-a').click();
            console.log('PASS before and after speaker request',warning);
        }
        ff('-i',master,...reversed,'-c','copy','-c:a:0','ac3','-mpegts_service_id','101',file('mixed.ts'));
        await open('mixed.ts');
        assert(await listen.locator('option[value="257"]').isDisabled());
        assert(await listen.locator('option[value="258"]').isEnabled());
        assert(await listen.isVisible());
        for (const id of ['ts-ready-a','speaker-note']) assert.doesNotMatch(await q(id).textContent(),/AC-3|Picture only|unknown|MPEG-1 audio/i);
        // One playable track among several still needs an explicit choice.
        const before=await count();
        await q('play-a').click();
        await page.waitForFunction(()=>document.querySelector('#play-a').getAttribute('aria-pressed')==='true');
        await q('sound-a').click();
        await q('speaker-note').filter({hasText:'select an AAC track under Listen A'}).waitFor();
        assert(await listen.isVisible() && await listen.isEnabled());
        assert.equal(await count(),before,'Mixed program played before explicit selection');
        await q('sound-a').click();
        await q('play-a').click();
        await play('258');
        await hear('258');
        await q('sound-a').click();
        await q('play-a').click();
        console.log('PASS mixed AC-3 and AAC requires a visible Listen choice and plays the selected AAC PID');
    }
    async function switchTrackOnB() {
        await q('ts-scan-b').setInputFiles(file('normal.ts'));
        const box=q('ts-listen-b');
        await box.selectOption('257');
        await q('play-b').click();
        await q('speaker-level').evaluate(el=>{el.value='0';el.dispatchEvent(new Event('input'))});
        await q('sound-b').click();
        for(const [i,pid] of ['257','258'].entries()) {
            if (i) await box.selectOption(pid);
            await page.waitForFunction(i=>{
                const a=monitor.played[i]?.element;
                return a && !a.paused && !a.seeking && a.readyState>=2 && a.currentTime>.15;
            },i);
            const note=await q('speaker-note').textContent();
            assert(note.includes('PID '+pid) && note.includes(i?'spa':'eng'),note);
        }
        await box.selectOption('');
        await q('speaker-note').filter({hasText:/Sound unavailable/}).waitFor({state:'attached'});
        assert.equal(await count(),2);
        assert(await page.evaluate(()=>monitor.played.every(({element,url})=>
            element.paused && !element.hasAttribute('src') && monitor.revoked.includes(url))));
        console.log('PASS B changed PID during playback, revoked both URLs and stayed silent after deselection');
    }
    await setup();
    const viewport=page.viewportSize();
    await page.setViewportSize({width:320,height:800});
    await unsupportedSound();
    await page.setViewportSize(viewport);
    for(const program of [false,true])for(const pending of [true,false])await cancel(program,pending);
    await check('normal.ts','257','258');
    await page.reload();
    await setup();
    await check('reverse.ts','258','257');
    await page.reload();
    await setup();
    await switchTrackOnB();
},'empty');
