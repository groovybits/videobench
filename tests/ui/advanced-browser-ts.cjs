// SPDX-License-Identifier: LGPL-2.1-or-later
// Modified 2026-12-28 for larger local transport exports and portrait playback.
// node tests/ui/advanced-browser-ts.cjs /path/to/transport.wasm
// Repeat with VIDEOBENCH_WEBKIT=1. The local player verifies the supplied module.
'use strict';
const assert=require('node:assert/strict');
const {advanced,quick,external}=require('./encoder-panels.cjs');
const {execFileSync}=require('node:child_process');
const {createHash}=require('node:crypto');
const {readFileSync,writeFileSync}=require('node:fs');
const {resolve,basename}=require('node:path');

assert(process.argv[2],'Supply the pinned transport.wasm for the browser test');
// AVC MOV exercises QuickTime's numeric English (zero). HEVC MOV
// exercises numeric Spanish (six) and an actual change of video codec.
const sourceKind=process.env.VIDEOBENCH_TS_INPUT || 'mp4';
// Use portrait-mov for upright pixels and rotated-mov for the same display
// encoded sideways with a QuickTime display matrix.
const rotated=sourceKind==='rotated-mov', portrait=rotated || sourceKind==='portrait-mov';
assert(portrait || ['mp4','avc-mov','hevc-mov'].includes(sourceKind));
const language=sourceKind==='hevc-mov'?'spa':'eng';
const rate=Number(process.env.VIDEOBENCH_TS_AUDIO_HZ || 48000);
assert([32000,44100,48000].includes(rate));
// Optionally verify the 24 → 25 fps conversion on the default MP4 with 48 kHz AAC.
const changeRate=process.env.VIDEOBENCH_TS_FPS==='25';
if (changeRate) assert(sourceKind==='mp4' && rate===48000);
const pictures=changeRate?50:48;
const gop=rate===32000?'16':'24';
const format=rate/1000+' kHz stereo';
const preset='MPEG-TS · H.264 · 1080p · AAC';
const hash=bytes=>createHash('sha256').update(bytes).digest('hex');
const ff=(...args)=>execFileSync('ffmpeg',['-nostdin','-v','error','-xerror','-n',...args],
    {timeout:30000,maxBuffer:4*1024*1024});

// Measure each channel separately in the middle second, away from AAC priming.
// Check both the wanted tone and rejection of the opposite channel.
function checkStereo(file) {
    const pcm=ff('-i',file,'-map','0:a:0','-f','s16le','pipe:1');
    assert(pcm.length>=4*rate*1.5,'Missing stereo audio');
    const amplitude=(channel,hz)=>{
        let a=0,b=0;
        for(let n=0;n<rate;n++) {
            const x=pcm.readInt16LE(4*(n+rate/2)+2*channel)/32768;
            const phase=2*Math.PI*n*hz/rate;
            a+=x*Math.sin(phase);
            b+=x*Math.cos(phase);
        }
        return 2*Math.hypot(a,b)/rate;
    };
    for(const [channel,tone,other] of [[0,440,880],[1,880,440]]) {
        const level=amplitude(channel,tone), leak=amplitude(channel,other);
        console.log(channel?'Right':'Left',tone,'Hz',level.toFixed(4),'opposite',leak.toFixed(4));
        assert(level>.05 && leak<level/10,'Absent, mixed or swapped stereo marker');
    }
}

// Measure against the first picture, preserving any audio lead. Subtracting
// each track's own start would hide a constant offset. These two-second
// fixtures have no reordered pictures and integer clocks below 1 MHz.
function audioTicks(file,count=48) {
    const {streams,packets}=JSON.parse(execFileSync('ffprobe',['-v','error','-show_entries',
        'stream=index,codec_type,time_base:packet=stream_index,pts','-of','json',file],{timeout:15000}));
    function times(type) {
        const stream=streams.find(s=>s.codec_type===type);
        const [n,d]=stream.time_base.split('/').map(Number);
        return packets.filter(p=>p.stream_index===stream.index).map(p=>{
            const scaled=p.pts*n*90000;
            assert(Number.isSafeInteger(scaled) && d>0);
            return scaled/d;
        });
    }
    const video=times('video');
    assert.equal(video.length,count);
    return times('audio').map(t=>t-video[0]);
}
function checkOffsets(reference,output) {
    assert.equal(output.length,reference.length);
    const max=Math.max(...reference.map((t,i)=>Math.abs(output[i]-t)));
    assert(max<=1,'AAC offset changed by '+max+' ticks relative to picture');
    console.log('AAC first PTS relative to picture',output[0],'ticks · peak delta',max);
}

// A 320-pixel square centered on the portrait master should still be
// square. The bright upper-left patch also detects a wrong display turn.
function checkPortrait(file) {
    const frame=ff('-i',file,'-frames:v','1','-pix_fmt','yuv420p','-f','rawvideo','pipe:1');
    assert.equal(frame.length,1920*1080*3/2);
    const y=(x,row)=>frame[row*1920+x];
    const line=(x0,y0,dx,dy,n,threshold)=>{
        let count=0;
        for(let i=0;i<n;i++)count+=Number(y(x0+i*dx,y0+i*dy)>threshold);
        return count;
    };
    const content=line(0,540,1,0,1920,48);
    const w=line(0,540,1,0,1920,175), h=line(960,0,0,1,1080,175);
    assert(Math.abs(content-608)<=2 && Math.abs(w-180)<=2 && Math.abs(h-180)<=2,
        'Expected centered 608 × 1080 picture and a 180 × 180 square, got '+content+' columns, '+w+' × '+h);
    assert(y(746,90)>175 && y(1174,90)<160 && y(746,990)<160,'Incorrect portrait orientation');
    for(const x of [100,640,1280,1800]) {
        assert(Math.abs(y(x,540)-16)<=3,'Missing black pillar');
        for(const plane of [1920*1080,1920*1080*5/4])
            assert(Math.abs(frame[plane+270*960+x/2]-128)<=3,'Colored pillar');
    }
    console.log('Portrait on B · active width',content,'· square',w,h);
}

function checkDownload(file,reference) {
    const bytes=readFileSync(file);
    assert(bytes.length>0 && bytes.length%188===0,'Incomplete TS packets');
    for(let i=0;i<bytes.length;i+=188) assert.equal(bytes[i],0x47,'Lost TS sync at byte '+i);
    const {programs,streams}=JSON.parse(execFileSync('ffprobe',['-v','error','-count_frames',
        '-show_programs','-show_streams','-of','json',file],{timeout:30000}));
    assert.equal(programs.length,1);
    const [program]=programs;
    assert.equal(program.program_id,101);
    assert.equal(program.pcr_pid,256);
    const expected=[[256,'h264'],[257,'aac']];
    for(const tracks of [streams,program.streams])
        assert.deepEqual(tracks.map(s=>[Number(s.id),s.codec_name]),expected);
    const [video,audio]=streams;
    assert.deepEqual([video.width,video.height,Number(video.nb_read_frames)],[1920,1080,pictures]);
    if (changeRate) {
        assert.equal(video.avg_frame_rate,'25/1');
        assert(Math.abs(Number(video.duration)-2)<0.001,'Picture duration changed');
    }
    assert.equal(audio.sample_rate,String(rate));
    assert.equal(audio.channels,2);
    assert.equal(audio.tags?.language,language);
    const ticks=audioTicks(file,pictures);
    checkOffsets(reference,ticks);
    assert.equal(audio.time_base,'1/90000');
    assert.equal(ticks.length,1+Math.ceil(2*rate/1024));
    for (const [i,pts] of ticks.entries()) {
        // At 32 kHz the step is exactly 2880 ticks. At 44.1 kHz it varies by a tick.
        const error=(pts-ticks[0])*rate-i*1024*90000;
        assert(Math.abs(error)<=(rate===44100?rate:0),'Unexpected AAC clock at packet '+i);
    }
    console.log('Checked',ticks.length,'AAC packets at',rate,'Hz');
    console.log('Save TS',bytes.length/188,'packets · program',program.program_id,
        '· H.264 PID 256 ·',pictures,'pictures at 1920 × 1080 · AAC PID 257',audio.tags?.language || 'untagged');
    checkStereo(file);
    return hash(bytes);
}

require('./local-player.cjs')(async(page,fixture)=>{
    console.log('Browser',page.context().browser().version(),page.viewportSize());
    const q=id=>page.locator('#'+id);
    const evidence=process.env.EVID && resolve(process.env.EVID,'advanced-ts-'+page.viewportSize().width);
    const name=sourceKind==='mp4'?'source.mp4':'source.mov';
    const source=fixture(name),destination=fixture('saved.ts');
    const codec=sourceKind==='hevc-mov'?
        ['-c:v','libx265','-profile:v','main','-tag:v','hvc1','-x265-params',
            'repeat-headers=0:colorprim=bt709:transfer=bt709:colormatrix=bt709:range=limited:log-level=error:pools=1:frame-threads=1']:
        ['-c:v','libx264','-x264-params','colorprim=bt709:transfer=bt709:colormatrix=bt709'];
    const picture=portrait?'color=c=gray:size=1080x1920:rate=24:duration=2,'+
        'drawbox=x=380:y=800:w=320:h=320:c=white:t=fill,drawbox=x=100:y=100:w=120:h=120:c=white:t=fill':
        'testsrc2=size=1920x1080:rate=24:duration=2';
    const raster=rotated?fixture('sideways.mov'):source;
    ff('-f','lavfi','-i',picture,
        '-f','lavfi','-i','aevalsrc=0.1*sin(2*PI*440*t)|0.1*sin(2*PI*880*t):s='+rate+':d=2:c=stereo',
        '-vf',(rotated?'transpose=clock,':'')+'scale=in_color_matrix=bt601:out_color_matrix=bt709:in_range=tv:out_range=tv',
        ...codec,'-threads:v','2','-preset','veryfast','-pix_fmt','yuv420p','-bf','0','-g','24',
        '-color_range','tv','-colorspace','bt709','-color_primaries','bt709','-color_trc','bt709',
        '-c:a','aac','-b:a','192k','-metadata:s:a:0','language='+language,'-movflags','+write_colr',raster);
    if (rotated) ff('-display_rotation','90','-i',raster,'-map','0','-c','copy','-movflags','+write_colr',source);
    const {streams}=JSON.parse(execFileSync('ffprobe',['-v','error','-show_streams','-of','json',source]));
    assert.equal(streams[0].codec_name,sourceKind==='hevc-mov'?'hevc':'h264');
    assert.equal(streams[1].tags.language,language);
    assert.equal(streams[1].sample_rate,String(rate));
    console.log('Source',sourceKind,language,format);
    const original=hash(readFileSync(source));
    console.log('Input',original);
    checkStereo(source);

    const controls=['auto-preview','auto-vmaf','auto-audio','auto-mux','auto-ai'];
    async function manual() {
        await q('options-open').click();
        for(const id of controls) {
            await q(id).uncheck();
            await q(id).dispatchEvent('change');
            assert(!await q(id).isChecked());
        }
        await q('options-close').click();
    }
    await manual();

    // The local decoder shares its worker with other jobs. Permit only the
    // single-file encoder, the TS writer and inspection of this TS program.
    const observe=fromTS=>page.evaluate(returning=>{
        const seen=window.tsCheck={rejected:[],writes:0,previews:0,starts:0,pulls:0,clocks:0,encodes:0};
        const create=URL.createObjectURL;
        window.mon={tracks:new Map(),starts:[]};
        URL.createObjectURL=blob=>{
            const key=create(blob);
            if(blob.type==='audio/mp4')mon.tracks.set(key,blob);
            return key;
        };
        window.Audio=class extends Audio {
            play(){mon.starts.push({element:this,url:this.src});return super.play()}
        };
        function stop(reason) {
            seen.rejected.push(reason);
            throw Error(reason);
        }
        window.Worker=class extends Worker {
            constructor(url,options) {
                const endpoint=new URL(url,location.href);
                const file=endpoint.pathname.split('/').pop();
                if(endpoint.origin!==location.origin ||
                    !['quality-worker.js','transport-output.js','text-worker.js'].includes(file))
                    stop('Unexpected worker '+file);
                super(url,options);
                this.endpoint=file;
            }
            postMessage(data,...args) {
                if(this.endpoint==='quality-worker.js') {
                    if (returning) {
                        if (Object.keys(data).length!==1) stop('Expected a single selected program');
                        if (data.transportClock instanceof File) seen.clocks++;
                        else if (data.encode instanceof File) seen.encodes++;
                        else if (data.next!==true) stop('Unexpected transport read');
                    } else if(data.tsPreview instanceof File && Object.keys(data).sort().join(',')==='av1Times,movie,tsMonitor,tsPreview' &&
                        data.av1Times===undefined && data.tsMonitor===!!seen.recording &&
                        data.movie===false && data.tsPreview.type==='video/mp2t') {
                        if (!seen.recording) {
                            seen.candidate=data.tsPreview;
                            seen.starts++;
                            this.checking=true;
                        } else if (data.tsPreview===seen.recording) seen.previews++;
                        else stop('Unexpected transport file');
                    } else if(data.next===true && this.checking && Object.keys(data).length===1) {
                        seen.pulls++;
                    } else if(Object.keys(data).length!==1 || !(data.encode instanceof File || data.next===true))
                        stop('Expected only a single-file encode or independent B transport preview '+Object.keys(data).join(','));
                } else if(this.endpoint==='transport-output.js') {
                    if(returning || !(data.file instanceof File && data.withSound===true && data.videoCodec==='H.264'))
                        stop('Expected an H.264 + AAC transport job');
                    seen.writes++;
                } else {
                    // The program reader gets the original recording from the
                    // deck's packet meter, independently of the Save TS action.
                    if(!(data.file instanceof File && data.track?.program===101 && data.track.pid===256))
                        stop('Unexpected program selection');
                    if(!returning && (data.file!==seen.candidate || seen.starts!==1 || seen.pulls!==2))
                        stop('Expected three startup pictures on the same TS before installing B');
                    seen.recording=data.file;
                }
                return super.postMessage(data,...args);
            }
        };
    },fromTS);
    const testStops=sourceKind==='mp4' && rate===48000 && !changeRate;
    await observe(false);
    await q('a').setInputFiles(source);
    assert.equal(await q('name-a').textContent(),name);
    assert(await q('play-b').isDisabled());
    if(testStops) {
        ff('-f','lavfi','-i','color=c=red:size=160x96:rate=24:duration=2','-c:v','libx264',fixture('prior.mp4'));
        await q('b').setInputFiles(fixture('prior.mp4'));
        await q('start-b').evaluate(el=>{el.value='0.375';});
    }
    await q('encoder-open').click();
    assert.equal(await q('encoder-from').inputValue(),'a');
    assert.equal(await q('encoder-to').inputValue(),'b');
    await advanced(page);
    await q('delivery-preset').selectOption({label:preset});
    assert.equal(await q('out-container').inputValue(),'ts');
    assert.equal(await q('out-size').inputValue(),'1920x1080');
    assert.equal(await q('out-audio').inputValue(),'aac');
    async function reveal(control) {
        const closed=await control.evaluate(el=>{
            const labels=[];
            for (let p=el.parentElement;p;p=p.parentElement)
                if (p.tagName==='DETAILS' && !p.open) labels.unshift(p.querySelector(':scope > summary').textContent);
            return labels;
        });
        for (const label of closed)
            await q('encoder-view').locator('summary:visible').filter({hasText:label}).first().click();
        assert(await control.isVisible() && await control.isEnabled());
    }
    assert.equal(await q('delivery-preset').inputValue(),'15');
    await reveal(q('out-codec'));
    assert(await q('out-codec').locator('option[value="hevc"]').evaluate(o=>o.disabled));
    await external(page);
    await q('out-codec').selectOption('hevc');
    assert.equal(await q('out-container').inputValue(),'ts');
    await q('delivery-b-help').filter({hasText:'For MPEG-TS on B, choose H.264'}).waitFor();
    assert(await q('delivery-to-b').isDisabled());
    assert.deepEqual(await page.evaluate(()=>[tsCheck.encodes,tsCheck.writes]),[0,0]);
    await q('delivery-preset').selectOption({label:preset});
    await q('delivery-external').locator(':scope > summary').click();
    assert.equal(await q('out-codec').inputValue(),'h264');
    if (rate!==48000) {
        // Exercise multiple keyframe starts without changing the default-rate case.
        await reveal(q('out-gop'));
        await q('out-gop').fill(gop);
        await q('out-gop').press('Tab');
        await reveal(q('out-audio'));
        assert.equal(await q('out-audioHz').inputValue(),'48000');
        await q('out-audio').selectOption('none');
        await q('delivery-b-help').filter({hasText:'Video only. Audio omitted.'}).waitFor();
        assert.doesNotMatch(await q('delivery-b-help').innerText(),/Keeps .*kHz|AAC language/);
        await q('out-audio').selectOption('aac');
        // A changed recipe must never be silently ignored by the local copy.
        await external(page,'sound');
        await q('out-audioHz').selectOption('96000');
        await q('delivery-b-help').filter({hasText:'Requires FFmpeg'}).waitFor();
        assert(await q('delivery-to-b').isDisabled());
        assert(!(await q('delivery-b-help').innerText()).includes(format));
        await q('out-audioHz').selectOption('48000');
        await q('delivery-external').locator(':scope > summary').click();
    }
    if (changeRate) await q('out-fps').selectOption('25');
    const encode=q('delivery-to-b');
    const save=q('encoder-view').getByRole('button',{name:'Save TS',exact:true});
    try {
        await page.locator('#delivery-to-b:enabled').waitFor({timeout:15000});
        const fitHint=q('delivery-reopen');
        if (portrait) {
            await fitHint.filter({hasText:'black bars on the sides'}).waitFor();
            assert((await encode.getAttribute('aria-describedby')).split(/\s+/).includes('delivery-reopen'));
        } else assert.doesNotMatch(await fitHint.innerText(),/black bars/);
        const help=await q('delivery-b-help').innerText();
        assert(help.includes('AAC language · '+language),help);
        assert(help.includes('Keeps '+format+' from A.'),help);
        console.log('Advanced',help);
        if(testStops) {
            // Report an oversized encoded chunk once, without allocating it.
            // The existing MP4 cap must stop the job before any TS worker.
            await page.evaluate(()=>{
                const NativeEncoder=VideoEncoder;
                window.VideoEncoder=class extends NativeEncoder {
                    constructor(init) {
                        super({...init,output(chunk,metadata) {
                            window.VideoEncoder=NativeEncoder;
                            init.output({timestamp:chunk.timestamp,type:chunk.type,byteLength:64*1048576+1},metadata);
                        }});
                    }
                };
            });
            await encode.click();
            await q('encoder-stop').waitFor({state:'hidden',timeout:60000});
            const sizeError=await q('encoder-status').innerText();
            assert.match(sizeError,/67,108,865 bytes.*MP4 limit is 64 MiB.*Both decks are unchanged.*Video kb\/s at [1-7]\d{3}/);
            assert.equal(await q('out-bitrate').inputValue(),'8000');
            assert.equal(await q('name-b').textContent(),'prior.mp4');
            assert.equal(await q('start-b').inputValue(),'0.375');
            assert.equal(await page.evaluate(()=>tsCheck.writes),0);
            assert(await encode.isEnabled() && !await save.isVisible());
            console.log('PASS early simulated overrun',sizeError);
            // Damage one completed writer reply, then let a second reply
            // arrive after Stop. The third attempt is the real saved copy.
            await page.evaluate(()=>{
                window.Worker=class extends Worker {
                    constructor(url,options) {
                        super(url,options);
                        if(this.endpoint!=='transport-output.js') return;
                        this.addEventListener('message',event=>{
                            const {bytes}=event.data;
                            if(!bytes || tsCheck.writes>2) return;
                            event.stopImmediatePropagation();
                            if(tsCheck.writes===1) this.onmessage({data:{bytes:bytes.slice(0,-1)}});
                            else tsCheck.late=()=>this.onmessage(event);
                        },{capture:true});
                    }
                };
            });
            for(const cancel of [false,true]) {
                await encode.click();
                if(cancel) {
                    await page.waitForFunction(()=>!!tsCheck.late,null,{timeout:60000});
                    await q('encoder-stop').click();
                    await page.evaluate(()=>{tsCheck.late();delete tsCheck.late;});
                }
                await q('encoder-stop').waitFor({state:'hidden',timeout:60000});
                const status=q('encoder-status');
                const text=await status.innerText();
                assert.match(text,cancel?/cancelled.*unchanged.*Retry/:/Encoding stopped.*incomplete.*B is unchanged.*retry/);
                assert.equal(await status.getAttribute('aria-live'),'polite');
                assert.match(await encode.getAttribute('aria-describedby'),/\bencoder-status\b/);
                assert(await status.evaluate(el=>{
                    const r=el.getBoundingClientRect();
                    return r.top>=0 && r.bottom<=innerHeight && el.closest('.record-dock') &&
                        document.elementFromPoint(r.x+r.width/2,r.y+r.height/2)===el;
                }));
                assert(await encode.isEnabled() && !await save.isVisible());
                assert.equal(await q('name-a').textContent(),name);
                assert.equal(await q('name-b').textContent(),'prior.mp4');
                assert.equal(await q('start-b').inputValue(),'0.375');
                assert.equal(await page.evaluate(()=>tsCheck.starts),0);
                assert.equal(await status.innerText(),text);
                console.log('PASS persistent transport status',text);
            }
        }
        await encode.click();
        await q('encoder-stop').waitFor({state:'hidden',timeout:60000});
        await save.waitFor({timeout:15000});
        const note=q('ts-audio-trims');
        assert(await note.isVisible());
        assert.equal(await save.getAttribute('aria-describedby'),'ts-audio-trims');
        assert.match(await note.innerText(),/extra audio at the start or end/);
        const receiptText=await q('encoder-view').innerText();
        assert(receiptText.includes('AAC PID 257 · '+language+' · '+format),receiptText);
        assert(!receiptText.includes('No verified language tag'));
        const [download]=await Promise.all([page.waitForEvent('download'),save.click()]);
        assert.match(download.suggestedFilename(),/\.ts$/i);
        await download.saveAs(destination);
        if(evidence) {
            await download.saveAs(evidence+'.ts');
            await q('encoder-view').screenshot({path:evidence+'-saved.png'});
        }
        const reference=audioTicks(source);
        assert(reference[0]<0,'Expected AAC preroll on the generated input');
        assert.throws(()=>checkOffsets(reference,reference.map(t=>t+90)),/AAC offset/);
        const saved=checkDownload(destination,reference);
        if (portrait) checkPortrait(destination);
        if (rate!==48000) {
            const zip=fixture('saved.zip');
            const [archive]=await Promise.all([page.waitForEvent('download'),q('ts-hls-zip').click()]);
            assert.match(archive.suggestedFilename(),/[.]zip$/i);
            await archive.saveAs(zip);
            execFileSync(process.execPath,[resolve(__dirname,'../transport/local-hls.mjs'),destination,String(rate),zip,gop],
                {timeout:15000,stdio:'inherit'});
        }
        const adts=f=>ff('-i',f,'-map','0:a:0','-c:a','copy','-f','adts','pipe:1');
        assert.equal(hash(adts(source)),hash(adts(destination)),'AAC changed in transport');
        await q('encoder-close').click();
        await page.waitForFunction(()=>document.querySelector('#name-b').title==='Program 101 · Video PID 256' &&
            !document.querySelector('#play-b').disabled,null,{timeout:15000});
        assert.equal(await q('ts-video-b').inputValue(),'101:256');
        assert.match(await q('name-b').textContent(),/^TS · .*\.ts$/i);
        const receipt=await page.evaluate(async()=>{
            const {recording,rejected,writes}=window.tsCheck;
            const bytes=recording && await crypto.subtle.digest('SHA-256',await recording.arrayBuffer());
            return {writes,rejected,hash:bytes && Array.from(new Uint8Array(bytes),v=>v.toString(16).padStart(2,'0')).join('')};
        });
        assert.deepEqual(receipt.rejected,[]);
        assert.equal(receipt.writes,testStops?3:1);
        assert.doesNotMatch(await encode.getAttribute('aria-describedby'),/\bencoder-status\b/);
        assert.equal(receipt.hash,saved,'B must inspect the exact downloaded transport stream');
        assert.equal(await q('name-a').textContent(),name);
        assert(await q('play-a').isEnabled());
        assert.equal(hash(readFileSync(source)),original);
        assert.equal(await q('play').getAttribute('aria-pressed'),'false');
        if(evidence)await page.screenshot({path:evidence+'-decks.png',fullPage:true});
        for(const id of controls) assert(!await q(id).isChecked(),id);
        console.log('PASS Advanced MPEG-TS · A preserved · B and Save TS SHA-256',saved);
        await q('speaker-level').evaluate(el=>{el.value='0';el.dispatchEvent(new Event('input'))});
        assert.equal(await page.evaluate(()=>mon.starts.length),0);
        await q('play-b').click();
        await page.waitForFunction(()=>document.querySelector('#play-b').getAttribute('aria-pressed')==='true',null,{timeout:13000});
        assert.equal(await page.evaluate(()=>mon.starts.length),0);
        await q('sound-b').click();
        await page.waitForFunction(()=>{
            const element=mon.starts[0]?.element;
            return element && !element.paused && !element.seeking && element.readyState>=2 && element.currentTime>.35;
        },null,{timeout:5500});
        const sample=await page.evaluate(()=>{
            const a=mon.starts[0].element, pos=document.querySelector('#counter-b').textContent;
            return {speaker:a.currentTime,picture:Number(pos.split(':')[1]),starts:mon.starts.length,
                previews:tsCheck.previews,rejected:tsCheck.rejected,tracks:mon.tracks.size};
        });
        console.log('Monitor',JSON.stringify(sample));
        await q('play-b').click();
        assert.equal(sample.starts,1);
        assert.equal(sample.previews,1);
        assert.deepEqual(sample.rejected,[]);
        assert(Math.abs(sample.picture-sample.speaker)<.15);
        assert(await page.evaluate(()=>mon.starts[0].element.paused&&!mon.starts[0].element.hasAttribute('src')));
        const raw=await page.evaluate(()=>new Promise((resolve,reject)=>{
            const rd=new FileReader();
            rd.onload=()=>resolve(rd.result.split(',')[1]);rd.onerror=reject;
            rd.readAsDataURL(mon.tracks.get(mon.starts[0].url));
        }));
        const audio=evidence?evidence+'-monitor.m4a':fixture('monitor.m4a');
        writeFileSync(audio,Buffer.from(raw,'base64'));
        checkStereo(audio);
        assert.equal(hash(readFileSync(source)),original);
        console.log('PASS manual Play B, B speaker clock and independent stereo input, paused and detached');

        if (rate===32000) {
            // Start over with the downloaded file as the only source.
            // The return creates a new H.264 movie. It must keep the AAC.
            await page.reload();
            await manual();
            await observe(true);
            assert(await q('play-b').isDisabled());
            async function encodeProgram(path) {
                await q('tab-ts').click();
                const [chooser]=await Promise.all([page.waitForEvent('filechooser'),q('ts-pick-a').click()]);
                await chooser.setFiles(path);
                await page.waitForFunction(name=>{
                    const a=document.querySelector('#name-a');
                    return a.title==='Program 101 · Video PID 256' && a.textContent.includes(name);
                },basename(path));
                await q('encoder-open').click();
                await quick(page);
                await q('encoder-ts-notice').filter({hasText:'Keep '+language+' · AAC · PID 257'}).waitFor();
                await page.locator('#encoder-run:enabled').click();
                await q('encoder-stop').waitFor({state:'hidden',timeout:60000});
            }
            await encodeProgram(destination);
            assert.match(await q('encoder-status').innerText(),/Copy ready in B/);
            const [movie]=await Promise.all([page.waitForEvent('download'),
                q('encoder-editor').getByRole('button',{name:'Save MP4',exact:true}).click()]);
            const file=fixture('return.mp4');
            await movie.saveAs(file);
            const {streams}=JSON.parse(execFileSync('ffprobe',['-v','error','-count_frames','-show_streams',
                '-of','json',file],{timeout:15000}));
            const [picture,track]=streams;
            assert.deepEqual(streams.map(s=>s.codec_name),['h264','aac']);
            assert.equal(Number(picture.nb_read_frames),48);
            assert.equal(track.sample_rate,String(rate));
            assert.equal(track.channels,2);
            assert.equal(track.tags?.language,language);
            assert.equal(Number(track.start_time),Number(picture.start_time));
            checkOffsets(reference,audioTicks(file));
            assert.equal(hash(adts(file)),hash(adts(source)));
            checkStereo(file);
            assert.equal(hash(readFileSync(destination)),saved);
            assert.equal(hash(readFileSync(source)),original);
            const work=await page.evaluate(()=>[tsCheck.clocks,tsCheck.encodes,tsCheck.writes,tsCheck.rejected,mon.starts.length]);
            assert.deepEqual(work,[1,1,0,[],0]);
            console.log('PASS reopened TS to H.264 MP4 · AAC unchanged ·',rate,'Hz ·',language);

            // Damage only the declared rate in access unit 33. The writer
            // starts one length-delimited PES for each AAC access unit.
            const bytes=readFileSync(destination);
            const {packets}=JSON.parse(execFileSync('ffprobe',['-v','error','-select_streams','a:0',
                '-show_entries','packet=pos','-of','json',destination],{timeout:15000}));
            const i=Number(packets[32].pos);
            assert.equal(i%188,0);
            assert.equal(bytes.readUInt16BE(i+1)&0x5fff,0x4000|257);
            const pes=i+4+((bytes[i+3]&32)?1+bytes[i+4]:0);
            assert.equal(bytes.readUInt32BE(pes),0x1c0);
            const header=pes+9+bytes[pes+8];
            assert.equal(bytes.readUInt16BE(header),0xfff1);
            assert.equal((bytes[header+2]>>2)&15,5);
            bytes[header+2]^=4;
            const bad=fixture('changed.ts');
            writeFileSync(bad,bytes,{flag:'wx'});
            await q('encoder-close').click();
            const before=await q('name-b').textContent();
            assert(await q('play-b').isEnabled());
            let downloads=0;
            page.on('download',()=>downloads++);
            await encodeProgram(bad);
            assert.match(await q('encoder-status').innerText(),/Cannot copy AAC PID 257.*Both decks are unchanged/);
            assert.equal(await q('name-b').textContent(),before);
            assert.equal(await q('encoder-editor').getByRole('button',{name:'Save MP4',exact:true}).count(),0);
            assert.equal(hash(readFileSync(destination)),saved);
            assert.equal(downloads,0);
            assert.deepEqual(await page.evaluate(()=>[tsCheck.rejected,mon.starts.length]),[[],0]);
            // Observe the actual movie read during preflight after choosing
            // B as the next input. Never substitute another File or slice.
            await page.evaluate(()=>{
                const previous=Object.getOwnPropertyDescriptor(File.prototype,'slice'), read=File.prototype.slice;
                File.prototype.slice=function(...args) {
                    if (/\.mp4$/i.test(this.name)) {
                        if (previous) Object.defineProperty(File.prototype,'slice',previous);
                        else delete File.prototype.slice;
                        tsCheck.retained=this;
                    }
                    return read.apply(this,args);
                };
            });
            await q('encoder-from').selectOption('b');
            await page.waitForFunction(()=>tsCheck.retained instanceof File);
            const retained=await page.evaluate(async()=>{
                const bytes=await crypto.subtle.digest('SHA-256',await tsCheck.retained.arrayBuffer());
                return Array.from(new Uint8Array(bytes),v=>v.toString(16).padStart(2,'0')).join('');
            });
            assert.equal(retained,hash(readFileSync(file)));
            console.log('PASS midstream sample-rate change refused · B retained',retained);
        }

    } catch(error) {
        for(const id of ['encoder-preflight','delivery-b-help','delivery-feedback','encoder-status','ts-ready-b','status'])
            console.error(id,await q(id).textContent({timeout:1000}).catch(()=>''));
        console.error('Worker refusals',await page.evaluate(()=>window.tsCheck.rejected));
        throw error;
    }
},'empty',null,resolve(process.argv[2]));
