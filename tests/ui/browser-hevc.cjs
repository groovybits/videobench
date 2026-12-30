// SPDX-License-Identifier: LGPL-2.1-or-later
// node tests/ui/browser-hevc.cjs [--av1 [--1080]]  (repeat with VIDEOBENCH_WEBKIT=1, optionally --desktop)
// Generated files and intercepted static player requests only. No local server.
'use strict';
const assert=require('node:assert/strict');
const {execFileSync}=require('node:child_process');
const {mkdtempSync,readFileSync,rmSync,copyFileSync,constants}=require('node:fs');
const {tmpdir}=require('node:os');
const {join,basename}=require('node:path');
const {chromium,webkit}=require('playwright');
const av1=process.argv.includes('--av1');
const codec=av1?'av1':'hevc', name=codec.toUpperCase(), choice=av1?'17':'16';
const mentions=av1?/AV1/i:/HEVC|H\.265/i;
const apple=process.env.VIDEOBENCH_WEBKIT==='1';
const ff=(...args)=>execFileSync('ffmpeg',['-nostdin','-v','error','-n','-xerror','-threads','2',...args],{timeout:30000});
const probe=(file,...args)=>JSON.parse(execFileSync('ffprobe',['-v','error','-of','json',...args,file],{timeout:30000}));
const packets=file=>probe(file,'-select_streams','a:0','-show_data_hash','sha256',
    '-show_entries','packet=pts_time,duration_time,size,data_hash:packet_side_data=skip_samples,discard_padding').packets;
const pcm=file=>ff('-i',file,'-map','0:a:0','-f','s16le','pipe:1');

// Set VIDEOBENCH_HEVC_HD=1 (or VIDEOBENCH_AV1_HD=1) for a second encode of a 44.1 kHz clip.
const broadcast=av1 && process.argv.includes('--1080');
const hd=broadcast || process.env['VIDEOBENCH_'+name+'_HD']==='1';
// VIDEOBENCH_HEVC_REORDER=1 or VIDEOBENCH_AV1_REORDER=1 exercises input offsets and an AVC export afterward.
const reordered=process.env['VIDEOBENCH_'+name+'_REORDER']==='1';
const {w,h,fps,seconds,hz}=broadcast ? {w:1920,h:1080,fps:30000/1001,seconds:4.004,hz:48000} :
    hd ? {w:1280,h:720,fps:30,seconds:4,hz:44100} :
    {w:320,h:192,fps:24,seconds:1,hz:48000};

function verify(source,copy,main=true) {
    const {streams,format}=probe(copy,'-show_streams','-show_format');
    assert.match(format.format_name,/\bmp4\b/);
    assert.deepEqual(streams.map(s=>s.codec_name),[main?codec:'h264','aac']);
    const [video,audio]=streams;
    assert.deepEqual([video.width,video.height,video.pix_fmt],[w,h,'yuv420p']);
    if (main) assert.equal(video.profile,'Main');
    assert.deepEqual([video.codec_tag_string,video.color_range,video.color_primaries,video.color_transfer,video.color_space],
        [main?(av1?'av01':'hvc1'):'avc1','tv','bt709','bt709','bt709']);
    assert.deepEqual([audio.sample_rate,audio.channels,audio.tags?.language],[String(hz),2,'spa']);
    ff('-i',copy,'-map','0:v:0','-map','0:a:0','-f','null','-');
    if (main && av1) {
        assert([0,1,4,5,8,9].includes(video.level));
        assert.match(format.tags.compatible_brands,/av01/);
        const elementary=copy+'.obu';
        ff('-i',copy,'-map','0:v:0','-c:v','copy','-f','obu',elementary);
        const [raw]=probe(elementary,'-show_entries','stream=color_range,color_transfer,color_primaries,color_space').streams;
        assert.deepEqual([raw.color_range,raw.color_transfer,raw.color_primaries,raw.color_space],
            ['tv','bt709','bt709','bt709']);
        console.log('AV1 sequence level index',video.level,'saved video b/s',video.bit_rate);
    } else if (main) {
        const elementary=copy+'.hevc';
        ff('-i',copy,'-map','0:v:0','-c:v','copy','-bsf:v','hevc_mp4toannexb','-f','hevc',elementary);
        const [raw]=probe(elementary,'-show_entries','stream=color_range,color_transfer,color_primaries,color_space').streams;
        console.log('HEVC elementary color declarations',raw);
        assert.equal(raw.color_range,'tv');
        for (const tag of ['color_transfer','color_primaries','color_space'])
            assert(!raw[tag] || raw[tag]==='bt709','Elementary '+tag+' contradicts BT.709');
    }
    const {frames}=probe(copy,'-select_streams','v:0','-show_entries','frame=pts_time,key_frame');
    assert.equal(frames.length,Math.round(fps*seconds));
    frames.forEach(({pts_time},i)=>assert(Math.abs(Number(pts_time)-i/fps)<1e-6,'Unexpected PTS at picture '+i));
    assert.equal(Number(video.duration),seconds);
    if (main && av1) {
        const keys=frames.flatMap((v,i)=>v.key_frame?[i]:[]);
        for (let i=0;i<frames.length;i+=60) assert(keys.includes(i),'Missing key at '+i);
        if (hd) {
            const one=['-an','-frames:v','1','-f','hash','-hash','sha256','-'];
            const secondKey=String(60/fps);
            const seek=ff('-ss',secondKey,'-i',copy,...one);
            assert.match(seek.toString(),/^SHA256=[a-f0-9]{64}/);
            assert(seek.equals(ff('-i',copy,'-ss',secondKey,...one)),'Random access differed from sequential decode');
        }
        console.log('AV1 key indices',keys);
    }
    const original=packets(source);
    assert(original.length>1 && original.every(p=>/^SHA256:[a-f0-9]{64}$/.test(p.data_hash)));
    assert.deepEqual(packets(copy),original,'AAC payloads, clock or trim changed');
    const sound=pcm(source);
    assert(sound.length>=Math.round(hz*seconds)*2*2 && sound.some(byte=>byte!==0));
    assert(pcm(copy).equals(sound),'Decoded stereo audio changed');
    if (process.env.EVID) {
        const destination=join(process.env.EVID,basename(copy));
        copyFileSync(copy,destination,constants.COPYFILE_EXCL);
        if (basename(copy)==='saved.mp4') copyFileSync(source,join(process.env.EVID,'master.mp4'),constants.COPYFILE_EXCL);
    }
    console.log('PASS saved B',video.codec_tag_string,video.profile,frames.length,'pictures,',w+'×'+h,'BT.709,',fps,'fps,',
        original.length,'original AAC packets, timestamps, trims, spa and stereo PCM');
}

async function exercise(page,folder) {
    const source=join(folder,'master.mp4'), old=join(folder,'previous.mp4');
    ff('-f','lavfi','-i','testsrc2=size='+w+'x'+h+':rate='+(broadcast?'30000/1001':fps)+':duration='+seconds+','+
        'setparams=range=limited:color_primaries=bt709:color_trc=bt709:colorspace=bt709',
        '-f','lavfi','-i','aevalsrc=0.1*sin(2*PI*440*t)|0.1*sin(2*PI*880*t):s='+hz+':d='+seconds,
        '-c:v','libx264','-threads:v','2','-bf',reordered?'3':'0','-pix_fmt','yuv420p','-color_range','tv',
        '-colorspace','bt709','-color_primaries','bt709','-color_trc','bt709',
        '-c:a','aac','-metadata:s:a:0','language=spa',source);
    ff('-i',source,'-an','-c:v','copy',old);
    const [input]=probe(source,'-select_streams','v:0','-show_streams').streams;
    assert.deepEqual([input.color_range,input.color_primaries,input.color_transfer,input.color_space],
        ['tv','bt709','bt709','bt709'],'Generated master is missing BT.709 tags');
    if (reordered) {
        const video=probe(source,'-select_streams','v:0','-show_entries','packet=pts,dts').packets;
        assert(video.some((p,i)=>i>0 && Number(p.pts)<Number(video[i-1].pts)),'Need non-monotonic input PTS in decode order');
        assert(video[0].dts<0 && video[0].pts===0);
        console.log('AVC input in decode order',video.slice(0,5));
    }
    const master=readFileSync(source);
    const q=id=>page.locator('#'+id), preset=q('delivery-preset'), run=q('delivery-to-b');
    const save=q('encoder-view').getByRole('button',{name:/^Save (?:(?:HEVC|AV1) )?MP4$/});
    const auto=['auto-preview','auto-audio','auto-vmaf','auto-mux','auto-ai'];
    async function manual() {
        for (const id of auto) assert(!await q(id).isChecked(),id+' must stay off');
    }
    await q('options-open').click();
    for (const id of auto) await q(id).uncheck();
    // A new B can turn the score default on. Record an explicit off choice even
    // when the initially empty player has already left this checkbox unchecked.
    await q('auto-vmaf').dispatchEvent('change');
    await q('options-close').click();
    await manual();
    await q('a').setInputFiles(source);
    await q('b').setInputFiles(old);
    await manual();
    await q('encoder-open').click();
    await q('delivery-mode').click();
    assert.equal(await q('out-codec').inputValue(),'h264',name+' must be opt-in');
    const label=await preset.locator('option[value="'+choice+'"]').allTextContents();
    for (const word of [mentions,/MP4/i,/8.bit/i]) assert.match(label.join(''),word,'Missing '+name+' preset '+choice);

    async function previous() {
        assert.equal(await q('name-a').textContent(),'master.mp4');
        assert.equal(await q('name-b').textContent(),'previous.mp4');
        assert(await save.isHidden());
        assert(readFileSync(source).equals(master));
        await manual();
    }
    async function preflight() {
        const state=q('encoder-preflight:is([data-state=ready],[data-state=blocked])');
        await state.waitFor({timeout:12000}).catch(async e=>{
            throw Error(await q('delivery-b-help').textContent()+' '+await q('encoder-preflight').textContent(),{cause:e});
        });
        const blocked=await state.getAttribute('data-state')==='blocked';
        assert.equal(await run.isDisabled(),blocked,await state.textContent());
        return blocked?await state.innerText():'';
    }
    await page.setViewportSize({width:320,height:760});
    async function narrow(...ids) {
        for (const id of ids) {
            const item=q(id);
            assert(await item.isVisible(),id+' hidden at 320px');
            const fits=await item.evaluate(el=>{
                const rect=el.getBoundingClientRect();
                return rect.left>=-1 && rect.right<=innerWidth+1 && el.scrollWidth<=el.clientWidth+1;
            });
            assert(fits,id+' overflows at 320px');
        }
    }
    // Start with one ordinary AVC MP4. Change only the source audio and
    // keep the same filename on later selections to catch stale preflight.
    if (process.argv.includes('--audio-check')) {
        const feedback=q('delivery-feedback'), sound=q('out-audio'), adjust=q('delivery-adjust');
        const fixtures=[
            ['AC-3',['-c:a','ac3'],/AC-3/],
            ['two tracks',['-map','0:v','-map','0:a','-map','0:a','-c:a','copy'],/multiple audio tracks/i],
            ['5.1 AAC',['-c:a','aac','-ac','6'],/mono or stereo AAC/i],
            ['mute',['-an'],/no audio track/i],
        ];
        for (const [label,args,expected] of fixtures) {
            const file=join(folder,label+'.mp4');
            ff('-i',source,'-c:v','copy',...args,file);
            const tracks=probe(file,'-select_streams','a','-show_streams').streams;
            assert.deepEqual(tracks.map(t=>[t.codec_name,t.channels]),({
                'AC-3':[['ac3',2]],'two tracks':[['aac',2],['aac',2]],'5.1 AAC':[['aac',6]],mute:[]
            })[label]);
            await q('encoder-close').click();
            const original=readFileSync(file);
            await q('a').setInputFiles({name:'master.mp4',mimeType:'video/mp4',buffer:original});
            await q('encoder-open').click();
            if (await preset.isHidden()) await q('delivery-mode').click();
            await preset.selectOption(choice);
            const blocked=await preflight();
            console.log(label,blocked || await q('delivery-b-help').innerText());
            await previous();
            assert.equal(await sound.inputValue(),'aac');
            if (!tracks.length) {
                assert.match(blocked || await q('delivery-b-help').innerText(),blocked?mentions:expected);
                if (await adjust.isVisible()) assert.doesNotMatch(await adjust.innerText(),/Switch to video only/);
                break;
            }
            assert.match(blocked,expected);
            assert.match(blocked,/No audio/);
            assert.equal(await adjust.innerText(),'Switch to video only');
            await narrow('encoder-preflight','delivery-b-help','delivery-to-b','delivery-adjust');
            await adjust.click();
            assert.equal(await q('out-codec').inputValue(),codec);
            assert.equal(await sound.inputValue(),'none');
            const decline=await preflight();
            if (decline) assert.match(decline,mentions);
            else assert.match(await q('delivery-b-help').innerText(),/video only/i);
            await sound.selectOption('aac');
            assert.match(await preflight(),expected);
            await previous();
            if (!decline && label==='AC-3') {
                await adjust.click();
                assert.equal(await preflight(),'');
                await run.click();
                await feedback.filter({hasText:/Ready in B/}).waitFor({timeout:30000});
                const [download]=await Promise.all([page.waitForEvent('download'),save.click()]);
                const copy=join(folder,'silent.mp4');
                await download.saveAs(copy);
                const saved=probe(copy,'-count_frames','-show_streams').streams;
                assert.equal(saved.length,1);
                assert.equal(saved[0].codec_name,codec);
                assert.equal(+saved[0].nb_read_frames,Math.round(fps*seconds));
                assert.equal(await q('name-b').textContent(),download.suggestedFilename());
                assert(readFileSync(file).equals(original));
                ff('-i',copy,'-map','0:v','-f','null','-');
                console.log('PASS explicit video-only file',codec,saved[0].nb_read_frames,'pictures, zero audio tracks');
                await q('encoder-close').click();
                await q('b').setInputFiles(old);
                await q('encoder-open').click();
                if (await preset.isHidden()) await q('delivery-mode').click();
            }
        }
        await q('encoder-close').click();
        // Keep the AAC sample description intact but remove an access unit's
        // terminal bits. The copy must stop before any source picture is encoded.
        const [packet]=probe(source,'-select_streams','a:0','-show_entries','packet=pos,size').packets;
        const bad=Buffer.from(master), end=Number(packet.pos)+Number(packet.size);
        assert(end>=2 && end<=bad.length);
        bad.fill(0,end-2,end);
        await q('a').setInputFiles({name:'master.mp4',mimeType:'video/mp4',buffer:bad});
        await q('encoder-open').click();
        if (await preset.isHidden()) await q('delivery-mode').click();
        await preset.selectOption(choice);
        const blocked=await preflight();
        if (!blocked) {
            await page.evaluate(()=>{
                window.submitted=0;
                const encode=VideoEncoder.prototype.encode;
                VideoEncoder.prototype.encode=function(...args) {
                    window.submitted++;
                    return encode.apply(this,args);
                };
            });
            await run.click();
            await feedback.filter({hasText:/keep the original AAC|Ready in B/}).waitFor();
            assert.match(await feedback.innerText(),/keep the original AAC/);
            assert.equal(await page.evaluate(()=>window.submitted),0);
            console.log('PASS failed AAC packet check before first picture submission');
        } else assert.match(blocked,mentions);
        await previous();
        await q('encoder-close').click();
        await q('a').setInputFiles(source);
        await q('encoder-open').click();
        if (await preset.isHidden()) await q('delivery-mode').click();
        await preset.selectOption(choice);
        const restored=await preflight();
        if (restored) assert.match(restored,mentions);
        else assert.match(await q('delivery-b-help').innerText(),/AAC/i);
        await previous();
        console.log('PASS explicit audio choice, AAC restore and same-name replacement');
        return;
    }
    // The original AV1 preset and an explicit HEVC rate use the same
    // timing in both panels. A device refusal must preserve the recipe.
    const {external}=require('./encoder-panels.cjs');
    await external(page);
    await preset.selectOption(av1?'4':choice);
    const rate='30000/1001', outputRate=q('out-fps'), command=q('delivery-command');
    if (!av1) await outputRate.selectOption(rate);
    const recipe=await command.inputValue();
    assert.match(recipe,/fps=30000\/1001/);
    assert.match(recipe,av1?/-c:v libsvtav1/:/-c:v libx265/);
    assert.match(recipe,/-pix_fmt yuv420p -b:v 4000k/);
    await q('delivery-external').locator(':scope > summary').click();
    await q('delivery-panel[data-local]').waitFor();
    const rateBlock=await preflight();
    assert.equal(await q('out-codec').inputValue(),codec);
    assert.equal(await q('out-size').inputValue(),av1?'1920x1080':'source');
    assert.equal(await outputRate.inputValue(),rate);
    assert.equal(await command.inputValue(),recipe);
    assert.match(await q('delivery-reopen').innerText(),new RegExp(name+' Main.*BT.709'));
    if (rateBlock) assert.match(rateBlock,new RegExp(name+'|WebCodecs','i'));
    else {
        assert(await outputRate.locator('option:checked').isEnabled());
        assert.match(await q('delivery-b-help').innerText(),/30000\/1001 fps/);
    }
    await previous();
    await external(page);
    assert.equal(await command.inputValue(),recipe);
    console.log(name,rate,'fps, unchanged FFmpeg command.',rateBlock || 'Ready for local recording.');
    if (av1) {
        await preset.selectOption(choice);
        await q('out-pixel').selectOption('yuv420p10le');
    } else await preset.selectOption('3');
    assert(await run.isDisabled());
    assert.match(await q('delivery-b-help').innerText(),/10-bit/);
    await previous();
    if (av1) {
        // Clear the previous probe key before simulating an unavailable encoder.
        await preset.selectOption('13');
        await preflight();
    }
    const available=await page.evaluate(av1=>{
        if (!window.VideoEncoder?.isConfigSupported) return false;
        const support=VideoEncoder.isConfigSupported.bind(VideoEncoder);
        window.mainProbe={deny:true,denied:0,real:0,accepted:0};
        VideoEncoder.isConfigSupported=async config=>{
            if (!(av1?/^av01\./i:/^(hvc1|hev1)\./i).test(config.codec)) return support(config);
            const probe=window.mainProbe;
            if (probe.deny) {probe.denied++;return {supported:false};}
            probe.real++;
            const answer=await support(config);
            if (answer.supported) probe.accepted++;
            return answer;
        };
        return true;
    },av1);
    await preset.selectOption(choice);
    const settings={codec,container:'mp4',pixel:'yuv420p',size:'source',fps:'source',audio:'aac'};
    for (const [key,value] of Object.entries(settings)) assert.equal(await q('out-'+key).inputValue(),value,key);
    const refusal=await preflight();
    await narrow('encoder-preflight','delivery-b-help','delivery-to-b');
    assert.match(refusal,available?mentions:/WebCodecs/i);
    await previous();
    if (!available) return console.log('UNAVAILABLE WebCodecs, previous B preserved.',refusal);
    assert(await page.evaluate(()=>window.mainProbe.denied>0),'No '+name+' capability check. '+refusal);
    console.log('PASS simulated '+name+' refusal, no fallback or change to either deck');

    async function switchToAVC() {
        await narrow('delivery-adjust');
        assert.equal(await q('delivery-adjust').innerText(),'Switch to H.264');
        await q('delivery-adjust').click();
        assert.equal(await q('out-codec').inputValue(),'h264');
        assert.equal(await q('out-size').inputValue(),'source');
        assert.equal(await q('out-audio').inputValue(),'aac');
        assert.equal(await q('out-bitrate').inputValue(),'4000');
        await previous();
    }
    // Change only the codec to prove an AVC preflight cannot authorize a different codec.
    await page.evaluate(()=>window.mainProbe.deny=false);
    await switchToAVC();
    assert.equal(await preflight(),'','H.264 control must remain available');
    await preset.selectOption(choice);
    const blocked=await preflight();
    const {real,accepted}=await page.evaluate(()=>window.mainProbe);
    assert(real>0,'Reused H.264 capability for '+name);
    const feedback=q('delivery-feedback');
    async function saveAVC(latest) {
        if (await q('delivery-adjust').isVisible()) await switchToAVC();
        else await q('out-codec').selectOption('h264');
        assert.equal(await preflight(),'','H.264 must remain available');
        await run.click();
        await feedback.filter({hasText:/Ready in B/}).waitFor({timeout:40000});
        const details=await q('encoder-view').locator('.encoder-check').textContent();
        assert.match(details,/H\.264 MP4/);
        assert.doesNotMatch(details,/HEVC|hvc1|AV1|av01/i);
        const [avc]=await Promise.all([page.waitForEvent('download'),save.click()]);
        const reverted=join(folder,'back-to-avc.mp4');
        await avc.saveAs(reverted);
        assert.notEqual(avc.suggestedFilename(),latest);
        latest=avc.suggestedFilename();
        assert.equal(await q('name-b').textContent(),latest);
        assert.equal(await q('name-a').textContent(),'master.mp4');
        assert(readFileSync(source).equals(master));
        verify(source,reverted,false);
        await manual();
        console.log('PASS H.264 export after '+name+' choice from reordered AVC');
        return latest;
    }
    if (blocked) {
        assert.match(blocked,mentions);
        if (accepted) assert.match(blocked,av1?/AV1 Main 8-bit BT\.709/:/limited-range BT\.709 color/);
        await previous();
        await narrow('encoder-preflight','delivery-b-help','delivery-to-b');
        console.log('UNAVAILABLE '+name+' on this engine, previous B preserved.',blocked);
        if (reordered) await saveAVC('previous.mp4');
        return;
    }
    assert(accepted>0);
    assert.match(await q('delivery-b-help').innerText(),mentions);
    await previous();
    assert.match(await q('delivery-reopen').innerText(),new RegExp(name+' Main.*BT.709'));
    await narrow('encoder-preflight','delivery-b-help','delivery-to-b');
    console.log('PASS 320px controls, 10-bit refusal, AVC preflight and '+name+' recheck');
    if (reordered && av1) {
        // A codec may supply temporal delimiters and no decoderConfig. Confirm
        // that an incompatible mid-encode sequence cannot replace the old B.
        await page.evaluate(()=>{
            window.av1Fault='level';
            window.VideoEncoder=new Proxy(VideoEncoder,{
                construct(Encoder,[init]) {
                    return new Encoder({...init,output(chunk,metadata) {
                        if (chunk.type==='key' && chunk.timestamp>0 && window.av1Fault==='level') {
                            const data=new Uint8Array(chunk.byteLength);
                            chunk.copyTo(data);
                            const sequence=data[0]===0x12 && data[1]===0?2:0;
                            if (data[sequence]===10 && data[sequence+1]<128) {
                                data[sequence+5]^=8; // change only the level index within a supported pair
                                chunk=new EncodedVideoChunk({type:'key',timestamp:chunk.timestamp,data});
                                window.av1Fault='';
                            }
                        } else if (chunk.type==='delta' && window.av1Fault==='incomplete') {
                            // Incomplete encoded picture. A good first key and valid
                            // sample tables cannot establish full-file decodability.
                            chunk=new EncodedVideoChunk({type:'delta',timestamp:chunk.timestamp,
                                data:Uint8Array.of(0x32,2,0x30,0)});
                            window.av1Fault='';
                        }
                        init.output(chunk,metadata);
                    }});
                }
            });
        });
        assert(await q('out-gop').isVisible());
        await q('out-gop').fill('12');
        await q('out-gop').press('Tab');
        assert.equal(await preflight(),'');
        await run.click();
        await feedback.filter({hasText:/AV1 sequence changed|Ready in B/}).waitFor({timeout:35000});
        assert.equal(await page.evaluate(()=>window.av1Fault),'');
        assert.match(await feedback.innerText(),/AV1 sequence changed/);
        await previous();
        await page.evaluate(()=>window.av1Fault='incomplete');
        await run.click();
        await feedback.filter({hasText:/decode all saved AV1|Ready in B/}).waitFor({timeout:35000});
        assert.equal(await page.evaluate(()=>window.av1Fault),'');
        assert.match(await feedback.innerText(),/decode all saved AV1/);
        await previous();
        await q('out-gop').fill('60');
        await q('out-gop').press('Tab');
        assert.equal(await preflight(),'');
        console.log('PASS changed AV1 sequence and incomplete delta rejected with previous B intact');
        if (hd && process.argv.includes('--cancel')) {
            // Delay exactly one native read during AV1 verification. Keep the real
            // encoder, decoder, media, application stop control and next job.
            await page.evaluate(()=>{
                const native=Blob.prototype.arrayBuffer, original=window.VideoDecoder;
                const state=window.cancelProbe={frames:0,waiting:false,done:false};
                window.VideoDecoder=new Proxy(VideoDecoder,{
                    construct(Decoder,[init]) {
                        let outputAV1=false;
                        const decoder=new Decoder({...init,output(frame) {
                            if(outputAV1) state.frames++;
                            init.output(frame);
                        }});
                        const configure=decoder.configure.bind(decoder);
                        decoder.configure=cfg=>{
                            outputAV1=cfg.codec.startsWith('av01.');
                            return configure(cfg);
                        };
                        return decoder;
                    }
                });
                Blob.prototype.arrayBuffer=async function(){
                    const bytes=await native.call(this);
                    if(state.frames>0 && !state.waiting){
                        state.waiting=true;
                        state.stalledAt=state.frames;
                        Blob.prototype.arrayBuffer=native;
                        window.VideoDecoder=original;
                        await new Promise(resolve=>window.releaseHeldRead=resolve);
                        state.done=true;
                    }
                    return bytes;
                };
            });
            let downloads=0;
            const record=()=>downloads++;
            page.on('download',record);
            await run.click();
            await page.waitForFunction(()=>window.cancelProbe.waiting,null,{timeout:16000});
            const stop=q('encoder-stop');
            assert(await stop.isVisible() && await stop.isEnabled());
            await stop.click({timeout:2500});
            await feedback.filter({hasText:/cancelled|Ready in B/i}).waitFor({timeout:3500});
            assert.match(await feedback.innerText(),/cancelled/i);
            await previous();
            const stopped=await page.evaluate(()=>({...window.cancelProbe}));
            assert(!stopped.done && stopped.stalledAt>0 && stopped.frames<Math.round(fps*seconds));
            await page.evaluate(()=>window.releaseHeldRead());
            await page.waitForFunction(()=>window.cancelProbe.done);
            await page.evaluate(()=>new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(()=>r()))));
            await previous();
            assert.equal(downloads,0);
            page.off('download',record);
            assert.equal(await preflight(),'');
            console.log('PASS Stop encoding while verifying AV1, no save or late replacement of B',stopped);
        }
    } else if (reordered) {
        // Keep both real codecs. Change only the encoder's returned metadata.
        await page.evaluate(()=>{
            window.outputTest={mode:'range',configs:0};
            window.VideoEncoder=new Proxy(VideoEncoder,{
                construct(Encoder,[init]) {
                    return new Encoder({...init,output(chunk,metadata) {
                        const cfg=metadata?.decoderConfig;
                        const t=window.outputTest;
                        if (cfg && t.mode) {
                            t.configs++;
                            if (t.mode==='range') cfg.colorSpace={primaries:'bt709',transfer:'bt709',matrix:'bt709',fullRange:true};
                            if (t.mode==='sps') {
                                // Append a second, four-byte SPS declaring Main but no dimensions or bit depths.
                                const old=new Uint8Array(cfg.description), changed=new Uint8Array(old.length+9);
                                changed.set(old);
                                changed[22]++;
                                changed.set([161,0,1,0,4,66,1,1,1],old.length);
                                cfg.description=changed.buffer;
                            }
                        }
                        init.output(chunk,metadata);
                    }});
                }
            });
        });
        await run.click();
        await feedback.filter({hasText:/\S/,hasNotText:/Preparing a browser copy/}).waitFor({timeout:35000});
        assert(await page.evaluate(()=>window.outputTest.configs>0));
        assert.match(await feedback.innerText(),/limited-range BT\.709 color/);
        await previous();
        console.log('PASS rejected contradictory HEVC output range before replacing either deck');
        await page.evaluate(()=>window.outputTest.mode='sps');
        await run.click();
        await feedback.filter({hasText:/HEVC Main headers|Ready in B/}).waitFor({timeout:35000});
        assert.match(await feedback.innerText(),/HEVC Main headers/);
        await previous();
        await page.evaluate(()=>window.outputTest.mode='');
        console.log('PASS rejected an incomplete second HEVC sequence header');
    }
    await run.click();
    await feedback.filter({hasText:/\S/,hasNotText:/Preparing a browser copy/}).waitFor({timeout:35000});
    assert.match(await feedback.innerText(),/Ready in B/);
    const receipt=await q('encoder-view').locator('.encoder-check').textContent();
    assert.match(receipt,mentions);
    if (av1) {
        assert.match(receipt,/Level [234]\.[01] · 8-bit 4:2:0 · Limited BT.709 · av01\.0\.\d\dM\.08/);
        assert(receipt.includes(Math.round(fps*seconds)+' decoded frames'));
    }
    assert.match(receipt,/AAC passthrough/i);
    const [download]=await Promise.all([page.waitForEvent('download'),save.click()]);
    const copy=join(folder,'saved.mp4');
    await download.saveAs(copy);
    assert.equal(await q('name-b').textContent(),download.suggestedFilename());
    assert.notEqual(download.suggestedFilename(),'previous.mp4');
    assert.equal(await q('name-a').textContent(),'master.mp4');
    assert(readFileSync(source).equals(master));
    await manual();
    verify(source,copy);
    const [saved]=probe(copy,'-select_streams','v:0','-show_streams').streams;
    if (av1) {
        assert(receipt.includes('Level '+(2+Math.floor(saved.level/4))+'.'+saved.level%4));
    } else {
        // The HEVC encoder may choose a level below the requested maximum.
        // Compare the operator's readback to the file, not the request.
        const level=Math.floor(saved.level/30)+'.'+(saved.level%30)/3;
        assert(receipt.includes('MP4 Level '+level+' · 8-bit 4:2:0 · Limited BT.709 · hvc1.'),receipt);
    }
    let latest=download.suggestedFilename();
    if (hd) {
        assert.equal(await q('out-bitrate').inputValue(),'4000');
        await q('out-bitrate').fill('1530');
        await q('out-bitrate').press('Tab');
        assert.equal(await preflight(),'');
        await run.click();
        await feedback.filter({hasText:/Ready in B/}).waitFor({timeout:40000});
        const [repeat]=await Promise.all([page.waitForEvent('download'),save.click()]);
        const copy2=join(folder,'second.mp4');
        await repeat.saveAs(copy2);
        assert.notEqual(repeat.suggestedFilename(),download.suggestedFilename());
        assert.equal(await q('name-b').textContent(),repeat.suggestedFilename());
        assert.equal(await q('name-a').textContent(),'master.mp4');
        assert(readFileSync(source).equals(master));
        assert(!readFileSync(copy).equals(readFileSync(copy2)));
        verify(source,copy2);
        await manual();
        latest=repeat.suggestedFilename();
        console.log('PASS second '+name+' encode with changed bitrate, saved audio and original preserved.');
    }

    if (reordered) latest=await saveAVC(latest);

    // A quarter-turn needs the local decoder, even with correct color tags.
    const rotated=join(folder,'rotate.mp4');
    ff('-display_rotation','90','-i',source,'-c','copy',rotated);
    await q('encoder-close').click();
    await q('a').setInputFiles(rotated);
    await q('encoder-open').click();
    if (await preset.isHidden()) await q('delivery-mode').click();
    await preset.selectOption(choice);
    assert.match(await preflight(),av1?/upright/:/display transform/);
    assert.equal(await q('name-b').textContent(),latest);
    assert(await save.isHidden());
    await manual();
    console.log('PASS rotation limitation shown before encoding');

    // A ready capability from the tagged master cannot authorize an untagged replacement.
    const untagged=join(folder,'untagged.mp4');
    ff('-f','lavfi','-i','testsrc2=size=320x192:rate=24:duration=1',
        '-c:v','libx264','-threads:v','2','-bf','0','-pix_fmt','yuv420p',untagged);
    assert(!readFileSync(untagged).includes(Buffer.from('colrnclx')),'Expected an untagged control');
    await q('encoder-close').click();
    await q('a').setInputFiles(untagged);
    await q('encoder-open').click();
    if (await preset.isHidden()) await q('delivery-mode').click();
    await preset.selectOption(choice);
    assert.match(await preflight(),/limited-range BT.709/);
    assert.equal(await q('name-a').textContent(),'untagged.mp4');
    assert.equal(await q('name-b').textContent(),latest);
    assert(await save.isHidden());
    await manual();
    console.log('PASS untagged source blocked after replacement, saved B preserved');
    if (av1) {
        const renamed=join(folder,'renamed.mp4');
        ff('-i',source,'-c','copy','-f','mov',renamed);
        assert.equal(readFileSync(renamed).toString('ascii',8,12),'qt  ');
        await q('encoder-close').click();
        await q('a').setInputFiles(renamed);
        await q('encoder-open').click();
        if (await preset.isHidden()) await q('delivery-mode').click();
        await preset.selectOption(choice);
        assert.match(await preflight(),/AV1.*MP4/);
        assert.equal(await q('name-b').textContent(),latest);
        await manual();
        console.log('PASS refused QuickTime renamed MP4');

        // Reopen the real download in a fresh player with empty A and
        // analysis off. A file is not playable until its picture advances.
        await page.reload();
        await q('options-open').click();
        for (const id of auto) await q(id).uncheck();
        await q('auto-vmaf').dispatchEvent('change');
        await q('options-close').click();
        await q('b').setInputFiles(copy);
        await manual();
        assert.equal(await q('name-b').textContent(),'saved.mp4');
        await q('format-b').filter({hasText:/AV1/}).waitFor({timeout:7000});
        assert(await q('originals').isHidden());
        await q('play-b').click();
        await page.waitForFunction(([w,h])=>{
            const video=document.querySelector('#originals video');
            return video?.currentTime>0 && video.videoWidth===w && video.videoHeight===h;
        },[w,h]);
        await manual();
        console.log('PASS reopened disk download in a fresh B deck, advanced on manual Play B');
    }
}

async function run() {
    const folder=mkdtempSync(join(tmpdir(),'browser-'+codec+'-'));
    let browser;
    try {
        browser=apple?await webkit.launch({executablePath:process.env.WEBKIT_PATH}):
            await chromium.launch({executablePath:process.env.CHROME_PATH,args:['--disable-background-networking',
                '--mute-audio','--disable-extensions','--host-resolver-rules=MAP * ~NOTFOUND']});
        console.log(browser.browserType().name(),browser.version());
        const mobile=apple && !process.argv.includes('--desktop');
        const page=await browser.newPage({viewport:mobile?{width:390,height:844}:{width:1360,height:960},
            isMobile:mobile,hasTouch:mobile,serviceWorkers:'block'});
        const issues=[];
        page.on('pageerror',e=>issues.push(e.message));
        page.setDefaultTimeout(10000);
        await page.addInitScript(()=>{
            const send=Worker.prototype.postMessage;
            window.decoderJobs={encode:0,next:0,denied:0};
            Worker.prototype.postMessage=function(data,...args){
                if (Object.keys(data).length!==1 || !(data.encode instanceof File || data.next===true)) {
                    window.decoderJobs.denied++;
                    throw Error('Only local picture decoding is allowed.');
                }
                window.decoderJobs[data.encode?'encode':'next']++;
                return send.call(this,data,...args);
            };
        });
        // Same isolated static player as record-playback.cjs. No analysis workers.
        await page.context().route('**/*',route=>{
            const url=new URL(route.request().url());
            if (url.protocol==='blob:') return route.continue();
            if (url.origin!=='https://fixture.invalid' || route.request().method()!=='GET' ||
                (url.pathname!=='/videobench/engine/decoder.wasm' &&
                 !/^\/videobench\/(?:engine\/)?[a-zA-Z0-9_-]+\.(?:html|css|js|webp)$/.test(url.pathname))) return route.abort();
            if (/\/engine\/worker\.js$/.test(url.pathname)) {
                issues.push('Unexpected worker '+url.pathname);
                return route.abort();
            }
            return route.fulfill({path:join(__dirname,'../../lab',url.pathname)});
        });
        await page.goto('https://fixture.invalid/videobench/index.html');
        await exercise(page,folder);
        const jobs=await page.evaluate(()=>window.decoderJobs);
        console.log('Local decoder messages',jobs);
        assert.equal(jobs.denied,0);
        assert.deepEqual(issues,[]);
    } finally {
        try {await browser?.close();}
        finally {rmSync(folder,{recursive:true,force:true});}
    }
}
run().catch(error=>{console.error(error);process.exitCode=1;});
