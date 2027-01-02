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
    let a=q('encoder-ts-audio'), notice=q('encoder-ts-notice');
    const run=q('encoder-run');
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
    async function openSource({name,path}) {
        await q('a').setInputFiles(path);
        await page.waitForFunction(name=>{
            const deck=document.querySelector('#name-a');
            return deck.title==='Program 101 · Video PID 256' && deck.textContent.includes(name);
        },name);
        await page.locator('#encoder-open:visible').first().click();
        await quick(page);
        await notice.waitFor();
    }
    async function load({name,path,languages}) {
        await openSource({name,path});
        await a.waitFor();
        await page.waitForFunction(()=>document.querySelector('#encoder-ts-audio')?.options.length===3);
        const options=await a.locator('option').evaluateAll(rows=>rows.map(o=>[o.value,o.textContent]));
        assert.deepEqual(options.map(([id])=>id).sort(),['','257','258']);
        for(const [i,language] of languages.entries()) {
            const id=String(257+i), label=options.find(o=>o[0]===id)[1];
            assert(label.includes(id) && label.toLowerCase().includes(language),label);
        }
        assert.equal(await a.inputValue(),'','A new source must not inherit a PID');
        assert(await run.isDisabled(),'Encode is available without a selection');
        console.log('Preflight',name,options,await q('encoder-preflight').textContent(),'disabled');
    }
    async function unsupported() {
        const name='ac3.ts', path=file(name);
        ff('-i',master,'-map','0:v','-map','0:a:0','-c:v','copy','-c:a','ac3','-mpegts_service_id','101',path);
        const original=hash(path);
        await q('a').setInputFiles(path);
        await page.waitForFunction(name=>document.querySelector('#name-a').textContent.includes(name) &&
            document.querySelector('#name-a').title==='Program 101 · Video PID 256',name);
        await page.locator('#encoder-open:visible').first().click();
        await quick(page);
        await notice.waitFor();
        assert.match(await notice.innerText(),/None of these tracks can be copied.*eng · AC-3 · PID 257/);
        assert(await a.isHidden());
        assert(await run.isDisabled());
        if (!await q('encoder-help').evaluate(el=>el.open)) await q('encoder-help').locator('summary').click();
        await q('encoder-copy-audio').uncheck();
        await page.locator('#encoder-run:enabled').waitFor();
        assert.match(await notice.innerText(),/Video only.*Omit eng · AC-3 · PID 257/);
        await q('encoder-copy-audio').check();
        assert(await run.isDisabled());
        assert.equal(hash(path),original);
        await q('encoder-close').click();
        console.log('PASS unsupported AC-3 warned, video only requires an explicit choice');
    }
    async function mixed() {
        const name='mixed.ts', path=file(name);
        ff('-i',master,'-map','0:v','-map','0:a','-c','copy','-c:a:1','libopus','-mpegts_service_id','101',path);
        assert.deepEqual(probe(path).map(s=>s.codec_name),['h264','aac','opus']);
        await openSource({name,path});
        assert(await run.isDisabled());
        // Check the option itself. The surrounding select remains enabled.
        const opus=await a.locator('option[value="258"]').evaluate(o=>[o.disabled,o.matches(':disabled'),o.textContent]);
        assert.deepEqual(opus,[true,true,'spa · Opus · PID 258']);
        await a.selectOption('257');
        await page.locator('#encoder-run:enabled').waitFor();
        assert.match(await notice.innerText(),/Keep eng · AAC · PID 257.*Omit spa · Opus · PID 258/);
        await q('encoder-close').click();
        console.log('PASS mixed AAC and Opus require an explicit omission');
    }
    async function single(surround,advanced=false) {
        const name=surround?'surround.ts':advanced?'advanced-mono.ts':'mono.ts', path=file(name);
        const settings=surround?['-c:a','aac','-ac','6']:['-c:a','copy'];
        ff('-i',master,'-map','0:v','-map','0:a:0','-c:v','copy',...settings,'-mpegts_service_id','101',path);
        assert.equal(probe(path)[1].channels,surround?6:1);
        const digest=hash(path), before=await q('name-b').textContent();
        await openSource({name,path});
        assert(await a.isHidden());
        assert.match(await notice.innerText(),/Keep eng · AAC · PID 257/);
        await page.locator('#encoder-run:enabled').waitFor();
        if (advanced) {
            await showAdvanced(page);
            assert.match(await notice.innerText(),/Browser copy only.*Keep eng · AAC · PID 257/);
        }
        if (!surround) return encode({name,path,digest,languages:['eng']},0,advanced);
        await page.evaluate(()=>{
            const encode=VideoEncoder.prototype.encode;
            globalThis.sentPictures=0;
            VideoEncoder.prototype.encode=function(...args) {
                ++globalThis.sentPictures;
                return encode.apply(this,args);
            };
        });
        await run.click();
        await q('encoder-stop').waitFor({state:'hidden',timeout:30000});
        assert.match(await q('encoder-status').innerText(),/Cannot copy AAC PID 257.*mono or stereo/);
        assert.equal(await page.evaluate(()=>globalThis.sentPictures),0);
        assert.equal(hash(path),digest);
        assert((await q('name-a').textContent()).includes(name));
        assert.equal(await q('name-b').textContent(),before);
        assert.equal(await q('encoder-editor').getByRole('button',{name:'Save MP4',exact:true}).count(),0);
        await q('encoder-close').click();
        console.log('PASS unsupported 5.1 AAC stops without a silent copy or deck change');
    }
    async function select({languages},index) {
        const chosen=String(257+index), omitted=String(258-index);
        await a.selectOption(chosen);
        assert.equal(await a.inputValue(),chosen);
        await notice.waitFor();
        await page.locator('#encoder-run:enabled').waitFor();
        const msg=await notice.innerText();
        console.log('Before encode',chosen,'expected omission',omitted,msg);
        assert(msg.includes('Program 101'),msg);
        assert(msg.includes('Keep '+languages[index]+' · AAC · PID '+chosen),msg);
        assert(msg.includes('Omit '+languages[1-index]+' · AAC · PID '+omitted),msg);
        assert(await notice.evaluate(el=>el.checkVisibility({opacityProperty:true,visibilityProperty:true})));
    }
    async function encode(input,index,advanced=false,format='MP4') {
        const {name,path,digest,languages}=input;
        if (advanced) await page.locator('#delivery-to-b:enabled').click();
        else await run.click();
        await q('encoder-stop').waitFor({state:'hidden',timeout:30000});
        const status=await q(advanced?'delivery-feedback':'encoder-status').innerText();
        assert.match(status,advanced?/Ready in B/:/Copy ready in B/,status);
        const [download]=await Promise.all([page.waitForEvent('download'),
            q('encoder-editor').getByRole('button',{name:'Save '+format,exact:true}).click()]);
        const output=await download.path(), streams=probe(output);
        assert.deepEqual(streams.map(s=>s.codec_name),index==null?['h264']:['h264','aac']);
        assert.equal(streams[0].nb_read_frames,'60');
        assert.equal(hash(path),digest);
        assert((await q('name-a').textContent()).includes(name));
        if (index==null) return console.log('PASS advanced video only');
        const decodedHz=hz(output,0);
        assert(Math.abs(decodedHz-tones[languages[index]])<=1,'Wrong output tone '+decodedHz);
        console.log('Output',name,languages[index],decodedHz,'Hz',JSON.stringify(streams),status);
        assert.equal(streams[1].channels,1);
        assert.equal(streams[1].nb_read_frames,'94');
        assert.equal(Number(streams[1].start_time),Number(streams[0].start_time));
        assert.equal(streams[1].tags?.language,format==='MP4'?languages[index]:undefined);
    }
    async function cancelAdvanced(input) {
        const previous=await q('name-b').textContent();
        assert.match(previous,/\.mp4$/);
        // Delay only the main-thread AAC read, leaving picture decoding alone.
        await page.evaluate(name=>{
            const slice=Blob.prototype.slice;
            Blob.prototype.slice=function(...args) {
                const part=slice.apply(this,args);
                if (this.name===name && args[0]===0) {
                    Blob.prototype.slice=slice;
                    part.arrayBuffer=async()=>{
                        const bytes=await Blob.prototype.arrayBuffer.call(part);
                        await new Promise(resolve=>{window.resumeAAC=resolve;});
                        return bytes;
                    };
                }
                return part;
            };
        },input.name);
        await page.locator('#delivery-to-b:enabled').click();
        await page.waitForFunction(()=>!!window.resumeAAC);
        assert(await a.isDisabled());
        await q('encoder-stop').click();
        await page.evaluate(()=>window.resumeAAC());
        await q('encoder-stop').waitFor({state:'hidden'});
        assert.match(await q('delivery-feedback').innerText(),/cancelled/);
        assert.equal(await q('name-b').textContent(),previous);
        assert.equal(hash(input.path),input.digest);
        assert.equal(await q('encoder-editor').getByRole('button',{name:'Save MP4',exact:true}).count(),0);
        console.log('PASS cancelled pending advanced audio read, retrying');
    }
    async function advancedCases() {
        await quiet();
        await single(false,true);
        for(const [input,index,format] of [[cases[0],1],[cases[1],0],[cases[1],1,'MOV'],[cases[0],null]]) {
            // Replacing the file in the same session must clear the old PID,
            // even when the next program reuses both PID numbers.
            await q('encoder-close').click();
            await load(input);
            await showAdvanced(page);
            if (format==='MOV') await q('delivery-preset').selectOption('13');
            assert(await q('delivery-to-b').isDisabled());
            assert.match(await notice.innerText(),/Browser copy only.*Choose one AAC.*No audio/);
            assert.equal(await a.inputValue(),'');
            if (index==null) {
                const controls=q('delivery-sound');
                if (!await controls.evaluate(e=>e.open)) await controls.locator('summary').click();
                await q('out-audio').selectOption('none');
                assert(await a.isDisabled());
                assert.match(await notice.innerText(),/Video only.*Omit eng · AAC · PID 257, spa · AAC · PID 258/);
            } else {
                const command=await q('delivery-command').inputValue();
                await a.selectOption(String(257+index));
                assert(await q('delivery-options').evaluate(e=>e.open));
                const msg=await notice.innerText();
                assert(msg.includes('Keep '+input.languages[index]+' · AAC · PID '+(257+index)),msg);
                assert(msg.includes('Omit '+input.languages[1-index]+' · AAC · PID '+(258-index)),msg);
                if (format==='MOV') assert.match(msg,/MOV copy omits the language tag/);
                assert.equal(await q('delivery-command').inputValue(),command,'Browser PID leaked into terminal recipe');
                if (input===cases[0]) await cancelAdvanced(input);
            }
            await encode(input,index,true,format);
        }
    }
    async function recipeRoundTrip() {
        await quiet();
        const input=cases[0];
        await load(input);
        await a.selectOption('258');
        await q('encoder-close').click();
        await q('ts-listen-a').selectOption('257');
        await q('start-a').fill('0.25');
        await q('start-a').blur();
        await q('show-tapes').click();
        await q('tape-title').fill('Generated TS audio choices');
        await q('save-tape').click();
        const saved=q('local-tapes').locator('article').filter({hasText:'Generated TS audio choices'});
        const [download]=await Promise.all([page.waitForEvent('download'),
            saved.getByRole('button',{name:'Save recipe',exact:true}).click()]);
        const recipe={name:'recipe.json',mimeType:'application/json',buffer:fs.readFileSync(await download.path())};
        const media={name:input.name,mimeType:'video/mp2t',buffer:fs.readFileSync(input.path)};
        // A separate browser profile has no saved tapes or storage from the first.
        const origin=page.url();
        const context=await page.context().browser().newContext({viewport:{width:1400,height:980},serviceWorkers:'block'});
        try {
            page=await context.newPage();
            page.setDefaultTimeout(6500);
            a=q('encoder-ts-audio');
            notice=q('encoder-ts-notice');
            await page.route('**/*',route=>{
                const url=new URL(route.request().url());
                return url.origin===new URL(origin).origin ? route.continue() : route.abort();
            });
            await page.goto(origin);
            await quiet();
            await q('show-tapes').click();
            await q('local-tapes').getByText('No tapes saved yet.').waitFor();
            await q('tape-relink').setInputFiles([media,recipe]);
            await q('tape-window').waitFor({state:'hidden'});
            assert.equal(await q('start-a').inputValue(),'0.25');
            assert.equal(await q('ts-video-a').inputValue(),'101:256');
            await q('ts-listen-a').waitFor();
            assert.equal(await q('ts-listen-a').inputValue(),'257');
            await page.locator('#encoder-open:visible').first().click();
            await quick(page);
            await a.waitFor();
            await notice.waitFor();
            assert.equal(await a.inputValue(),'258');
            assert.match(await notice.innerText(),/Keep spa · AAC · PID 258/);

            // Keep an open pair and independent choices while rejected recipes are checked.
            await q('encoder-close').click();
            await q('b').setInputFiles(master);
            await page.waitForFunction(()=>document.querySelector('#name-b').textContent.includes('two.mp4'));
            const deckState=()=>page.evaluate(()=>['name-a','name-b'].map(id=>{
                const el=document.getElementById(id);
                return [el.textContent,el.title];
            }));
            const before=await deckState();
            const manifest=JSON.parse(recipe.buffer.toString());
            for (const key of ['listenPid','encoderAudioPid','file']) {
                const bad=structuredClone(manifest);
                if (key!=='file') bad.transport.a[key]=300;
                const altered={...recipe,buffer:Buffer.from(JSON.stringify(bad))};
                const wrong=Buffer.from(media.buffer);
                wrong[Math.floor(wrong.length/2)]^=0xff;
                await q('show-tapes').click();
                await q('tape-relink').setInputFiles([key==='file'?{...media,buffer:wrong}:media,altered]);
                await q('tape-relink-status').filter({hasText:key==='file'?'Missing or mismatched selected file':'audio PID'})
                    .waitFor({timeout:15000});
                assert(await q('tape-window').isVisible());
                assert.deepEqual(await deckState(),before);
                assert.equal(await q('start-a').inputValue(),'0.25');
                assert.equal(await q('ts-video-a').inputValue(),'101:256');
                await q('close-tapes').click();
                assert.equal(await q('ts-listen-a').inputValue(),'257');
                await page.locator('#encoder-open:visible').first().click();
                await quick(page);
                assert.equal(await a.inputValue(),'258');
                assert.match(await notice.innerText(),/Keep spa · AAC · PID 258/);
                await q('encoder-close').click();
            }
            console.log('PASS rejected missing listening or encoder PID and mismatched file preserve the open pair and audio choices');
        } finally {
            await context.close();
        }
    }
    try {
        if (process.argv.includes('--recipe')) return await recipeRoundTrip();
        if (process.argv.includes('--advanced')) return await advancedCases();
        await quiet();
        await unsupported();
        await mixed();
        await load(cases[0]);
        await select(cases[0],1);
        await q('encoder-close').click();
        await load(cases[1]);
        console.log('PASS replacing deck A reset selection with unchanged program and PID numbers');
        await select(cases[1],1);
        await select(cases[1],0);
        if(process.argv.includes('--preflight')) return;
        await encode(cases[1],0);
        for(const [order,index] of [[0,1],[0,0],[1,1]]) {
            await page.reload();
            await quiet();
            await load(cases[order]);
            await select(cases[order],index);
            await encode(cases[order],index);
        }
        console.log('PASS both tones in both orders');
        await page.reload();
        await quiet();
        await single(true);
        await single(false);
        console.log('PASS automatic single English AAC with a verified language tag and tone');
        await page.reload();
        await advancedCases();
    } catch(error) {
        console.log('Failure state',await page.evaluate(()=>['name-a','encoder-preflight','encoder-ts-notice','encoder-status'].map(id=>[id,document.getElementById(id)?.textContent])));
        throw error;
    }
},'empty');
