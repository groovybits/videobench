// SPDX-License-Identifier: LGPL-2.1-or-later
'use strict';

const assert = require('node:assert/strict');
const {execFileSync} = require('node:child_process');
const {mkdtempSync, readFileSync, rmSync, writeFileSync} = require('node:fs');
const {tmpdir} = require('node:os');
const {join} = require('node:path');

// Default: local desktop Chrome. VIDEOBENCH_WEBKIT=1 selects desktop WebKit.
// --decoder-only runs the fixture, scoring and AAC checks without a server.
const cases = [
    {name:'480i-bff', width:720, height:480, rate:60000/1001, inputRate:'60000/1001',
        order:'bff', aspect:'4:3', sar:'8:9', matrix:'smpte170m', frames:96, tone:440},
    {name:'576i-tff', width:720, height:576, rate:50, inputRate:'50',
        order:'tff', aspect:'16:9', sar:'64:45', matrix:'bt470bg', frames:80, tone:660},
    {name:'1080i50-tff', width:1920, height:1080, rate:50, inputRate:'50',
        order:'tff', aspect:'16:9', sar:'1:1', matrix:'bt709', frames:80, tone:880},
];
const ff = (...args) => execFileSync('ffmpeg',['-nostdin','-v','error',...args],{timeout:30000});

function makeFixture(path,c) {
    const fields = c.order==='tff' ? 'interleave_top' : 'interleave_bottom';
    // The marker alternates before interlacing. Each decoded field must recover
    // its own marker in time order, even when the two fields share a coded frame.
    const filters = [
        'drawbox=x=0:y=0:w=iw:h=ih/4:color=black:t=fill',
        "drawbox=x=0:y=0:w=iw:h=ih/4:color=white:t=fill:enable='mod(n,2)'",
        'tinterlace=mode='+fields, 'setfield='+c.order,
        'setsar='+c.sar.replace(':','/'),
        'setparams=range=tv:color_primaries='+c.matrix+
            ':color_trc='+(c.matrix==='bt470bg'?'5':c.matrix)+':colorspace='+c.matrix,
    ];
    ff('-f','lavfi','-i',`testsrc2=s=${c.width}x${c.height}:r=${c.inputRate}:d=3.3`,
        '-f','lavfi','-i',`sine=f=${c.tone}:r=48000:d=3.25`,
        '-vf',filters.join(','),'-c:v','mpeg2video','-flags','+ilme+ildct',
        '-bf','2','-g','12','-q:v','4','-threads:v','1','-frames:v',String(c.frames),
        '-c:a','aac','-mpegts_service_id','202',path);

    const {streams,frames} = JSON.parse(execFileSync('ffprobe',[
        '-v','error','-show_entries',
        'stream=codec_name,width,height,sample_aspect_ratio,display_aspect_ratio,sample_rate:frame=pict_type,interlaced_frame,top_field_first,best_effort_timestamp',
        '-show_streams','-show_frames','-of','json',path,
    ],{timeout:30000}));
    const [video,audio] = streams;
    assert.deepEqual([video.codec_name,video.width,video.height,video.sample_aspect_ratio,
        video.display_aspect_ratio,audio.codec_name,audio.sample_rate],
        ['mpeg2video',c.width,c.height,c.sar,c.aspect,'aac','48000']);
    const pictures = frames.filter(f=>f.pict_type);
    assert.equal(pictures.length,c.frames);
    assert(pictures.every(f=>f.interlaced_frame===1 && f.top_field_first===Number(c.order==='tff')));
    assert.match(pictures.map(f=>f.pict_type).join(''),/PBBP/);
    return pictures.map(f=>Number(f.best_effort_timestamp));
}

async function checkDecoder(path,c,pts90k,wasm) {
    const input = readFileSync(path);
    const {exports:e} = await WebAssembly.instantiate(wasm,{env:{read_at(offset,dest,count) {
        if (offset<0 || count<=0 || offset+count>input.length) return -1;
        new Uint8Array(e.memory.buffer,dest,count).set(input.subarray(offset,offset+count));
        return count;
    }}});
    e._initialize();
    let score = e.video_open(input.length,1);
    if (score===0) score = e.video_next();
    e.video_close();
    // SD is rejected for non-square pixels. The square-pixel case reaches
    // the interlace guard in the strict scoring decoder.
    assert.equal(score,c.sar==='1:1'?-6:-14,c.name+' scoring decoder');

    assert.equal(e.video_open_ts_preview(input.length),0,c.name);
    const scale = c.height===1080 ? 6 : 2;
    assert.equal(e.video_output_scale(scale),0);
    const width = c.width/scale, height = c.height/scale;
    let origin;
    try {
        for (let i=0; i<2*c.frames; i++) {
            const pos = e.video_next();
            assert(pos>0,`${c.name} field ${i} returned ${pos}`);
            assert.equal(e.video_field_order(),c.order==='tff'?1:2);
            assert.deepEqual([e.video_dar_num(),e.video_dar_den()],
                c.sar==='1:1'?[0,0]:c.aspect.split(':').map(Number));
            origin ??= e.video_time_us();
            const time = (pts90k[i>>1]-pts90k[0])*100/9 + (i%2)*1e6/c.rate;
            assert(Math.abs(e.video_time_us()-origin-time)<=1,c.name+' field PTS '+i);
            const luma = new Uint8Array(e.memory.buffer,pos,width*height);
            const marker = luma[Math.floor(height/8)*width+Math.floor(width/2)];
            assert(i%2 ? marker>190 : marker<45,`${c.name} field ${i} marker ${marker}`);
        }
        assert.equal(e.video_next(),0,c.name+' preview drain');
    } finally { e.video_close(); }

    const {transportAudioPreview} = await import('../../lab/videobench/quick-encode.js');
    const source = new File([input],c.name+'.ts');
    const preview = await transportAudioPreview({file:source,program:202,pid:256},
        {originUs:origin,duration:2*c.frames/c.rate});
    assert.equal(preview.type,'audio/mp4');
    const audioPath = path+'.m4a';
    writeFileSync(audioPath,Buffer.from(await preview.arrayBuffer()));
    const pcm = ff('-i',audioPath,'-ac','1','-ar','48000','-f','s16le','pipe:1');
    assert(pcm.length>=96002);
    let crossings = 0;
    for (let i=48000; i<96000; i+=2) {
        if (pcm.readInt16LE(i)<0 && pcm.readInt16LE(i+2)>=0) crossings++;
    }
    assert(Math.abs(crossings-c.tone/2)<=1,c.name+' selected AAC tone');
}

async function checkDecks(page,dir) {
    const q = id => page.locator('#'+id);
    page.setDefaultTimeout(10000);
    const aac = await page.evaluate(()=>{
        // Observe the real detached speaker. Keep native loading and playback.
        window.fieldTestSpeakers = [];
        window.Audio = class extends Audio {
            play() {
                window.fieldTestSpeakers.push(this);
                return super.play();
            }
        };
        return !!new Audio().canPlayType('audio/mp4; codecs="mp4a.40.2"');
    });
    await q('options-open').click();
    for (const id of ['auto-preview','auto-audio']) await q(id).uncheck();
    await q('options-close').click();

    for (const c of cases) {
        const path = join(dir,c.name+'.ts');
        const [dw,dh] = c.aspect.split(':').map(Number);
        for (const side of ['a','b']) {
            const deck = side.toUpperCase();
            const play = q('play-'+side), timeline = q('timeline');
            const clock = async () => Number((await q('clock-'+side).textContent())
                .match(/([\d.]+)\s+s$/)?.[1]);
            const picture = () => q('image').evaluate(canvas=>{
                const {width,height} = canvas;
                const rect = canvas.getBoundingClientRect();
                const red = canvas.getContext('2d').getImageData(
                    Math.floor(width/2),Math.floor(height/8),1,1).data[0];
                return {ratio:rect.width/rect.height,red};
            });
            try {
                await q('ts-scan-'+side).setInputFiles(path);
                await page.waitForFunction(side=>
                    document.querySelector('#name-'+side).title==='Program 202 · Video PID 256' &&
                    !document.querySelector('#play-'+side).disabled,side);

                await q('format-'+side).click();
                assert.match(await q('stream-download-note').textContent(),/Full TS recording/);
                const [download] = await Promise.all([
                    page.waitForEvent('download'),q('stream-download').click(),
                ]);
                assert(readFileSync(await download.path()).equals(readFileSync(path)),
                    'Downloaded TS differs from the uploaded recording');
                await q('format-close').click();

                await play.click();
                await page.waitForFunction(side=>
                    document.querySelector('#play-'+side).getAttribute('aria-pressed')==='true' &&
                    document.querySelector('#timeline').valueAsNumber>=6,side);
                const playing = await q('image').evaluate((canvas,side)=>{
                    const {width,height} = canvas;
                    const ctx = canvas.getContext('2d');
                    const pixels = ctx.getImageData(0,Math.floor(height/3),width,1).data;
                    const text = document.querySelector('#clock-'+side).textContent;
                    const pts = Number(text.match(/([\d.]+)\s+s$/)?.[1]);
                    return {index:document.querySelector('#timeline').valueAsNumber,pixels:[...pixels],pts};
                },side);
                await page.waitForFunction(({side,index,pixels})=>{
                    if (document.querySelector('#play-'+side).getAttribute('aria-pressed')!=='true' ||
                        document.querySelector('#timeline').valueAsNumber<=index) return false;
                    const canvas = document.querySelector('#image');
                    return canvas.getContext('2d').getImageData(
                        0,Math.floor(canvas.height/3),canvas.width,1).data.some((v,i)=>v!==pixels[i]);
                },{side,...playing});
                assert(await clock()>playing.pts,'Deck PTS must advance during playback');
                await play.click();
                assert.equal(await play.getAttribute('aria-pressed'),'false');

                await q('tab-report').click();
                const note = q('sampling-note');
                assert(await note.isVisible(),'Preview field-order label must be visible');
                const label = await note.textContent();
                assert(label.includes('Deinterlaced preview · '+
                    (c.order==='tff'?'top':'bottom')+' field first.'));
                if (c.sar!=='1:1') assert(label.includes(c.aspect+' display.'));
                assert.equal(await timeline.getAttribute('max'),String(2*c.frames));
                assert.equal(await timeline.getAttribute('aria-label'),'Deck '+deck+' sample');
                await q('image').waitFor({state:'visible'});
                await q('rewind').click();
                const first = await picture();
                assert(Math.abs(first.ratio-dw/dh)<.02,'Displayed picture aspect ratio');
                assert.equal(await clock(),0);
                await q('next').click();
                assert.equal(await timeline.inputValue(),'2');
                assert(Math.abs(await clock()-1/c.rate)<=.0005,'Paused step must advance one field PTS');
                assert(first.red<45 && (await picture()).red>210,'Paused field step must change the marker');
                await q('prev').click();
                assert.equal(await clock(),0);
                assert.equal((await picture()).red,first.red);

                // Seek within the decoded preview using the operator's slider.
                const box = await timeline.boundingBox();
                assert(box,'Preview timeline must be visible');
                await timeline.click({position:{x:box.width/2,y:box.height/2}});
                const index = Number(await timeline.inputValue())-1;
                assert(index>c.frames/2 && index<1.5*c.frames,'Seek should reach the middle of the clip');
                assert(Math.abs(await clock()-index/c.rate)<=.00051,'Seek must show the selected field PTS');
                const {red} = await picture();
                assert(index%2 ? red>210 : red<45,'Seek must paint the selected field');

                if (aac) {
                    await q('rewind').click();
                    const previous = await page.evaluate(()=>window.fieldTestSpeakers.length);
                    await q('sound-'+side).click();
                    await play.click();
                    await page.waitForFunction(previous=>{
                        const audio = window.fieldTestSpeakers.at(-1);
                        return window.fieldTestSpeakers.length>previous && !audio.paused &&
                            audio.readyState>=2 && audio.currentTime>.15;
                    },previous);
                    const cue = await page.evaluate(()=>window.fieldTestSpeakers.at(-1).currentTime);
                    await page.waitForFunction(cue=>{
                        const audio = window.fieldTestSpeakers.at(-1);
                        return !audio.paused && audio.currentTime>cue+.1;
                    },cue);
                    assert.match(await q('speaker-note').textContent(),
                        new RegExp('Source '+deck+' · Program 202 · AAC'));
                    await q('sound-'+side).click();
                    await q('rewind').click();
                }
                await q('eject-'+side).click();
                console.log('PASS',deck,c.name,'· play, seek, step, original TS ·',aac?'AAC':'AAC unsupported');
            } catch (error) {
                throw Error(deck+' '+c.name+' · '+await q('status').textContent()+
                    ' · '+await q('help').textContent(),{cause:error});
            }
        }
    }
}

async function checkBrowser(page,dir) {
    if (process.env.VIDEOBENCH_WEBKIT!=='1') return checkDecks(page,dir);
    // local-player opens WebKit in mobile mode. Keep its real local server and
    // browser, and create a desktop context for these deck controls.
    const url = page.url(), origin = new URL(url).origin;
    const desktop = await page.context().browser().newPage({
        viewport:{width:1400,height:980},serviceWorkers:'block',
    });
    const issues = [];
    desktop.on('pageerror',error=>issues.push(error.message));
    desktop.on('request',request=>{
        const target=request.url();
        if (!target.startsWith('blob:') && new URL(target).origin!==origin) issues.push(target);
    });
    try {
        await desktop.goto(url);
        await checkDecks(desktop,dir);
        assert.deepEqual(issues,[]);
    } finally { await desktop.close(); }
}

async function main() {
    const dir = mkdtempSync(join(tmpdir(),'videobench-fields-'));
    try {
        const wasm = await WebAssembly.compile(readFileSync(
            join(__dirname,'../../lab/videobench/engine/decoder.wasm')));
        for (const c of cases) {
            const path = join(dir,c.name+'.ts');
            await checkDecoder(path,c,makeFixture(path,c),wasm);
            console.log(`PASS ${c.name} · ${2*c.frames} ordered fields, AAC, scoring refusal`);
        }
        if (!process.argv.includes('--decoder-only')) {
            await require('./local-player.cjs')(page=>checkBrowser(page,dir),'empty');
        }
    } finally { rmSync(dir,{recursive:true,force:true}); }
}

main().catch(error=>{console.error(error);process.exitCode=1;});
