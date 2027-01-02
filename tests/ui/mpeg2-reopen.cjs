// SPDX-License-Identifier: LGPL-2.1-or-later
'use strict';

const assert = require('node:assert/strict');
const {execFileSync} = require('node:child_process');
const {createHash} = require('node:crypto');
const {readFileSync}=require('node:fs');
const sha256 = path => createHash('sha256').update(readFileSync(path)).digest('hex');
const ff = (args, input) => execFileSync('ffmpeg', ['-nostdin','-v','error',...args],
    {input, timeout:20000});

function makeFixture(path) {
    for (const [color, tone, bframes] of [['red',440,0], ['blue',880,2]]) {
        ff(['-f','lavfi','-i','testsrc2=s=320x192:r=25:d=3',
            '-f','lavfi','-i',`sine=f=${tone}:r=48000:d=3`,
            '-vf',`drawbox=x=0:y=0:w=iw:h=48:color=${color}:t=fill`,
            '-c:v','mpeg2video','-bf',String(bframes),'-g','12','-threads:v','1',
            '-c:a','mp2','-b:a','128k',path(color+'.ts')]);
    }
    ff(['-i',path('red.ts'),'-i',path('blue.ts'),'-map','0','-map','1','-c','copy',
        '-streamid','0:256','-streamid','1:257','-streamid','2:258','-streamid','3:259',
        '-program','program_num=101:st=0:st=1','-program','program_num=202:st=2:st=3',path('original.ts')]);
    const probe = args => JSON.parse(execFileSync('ffprobe', ['-v','error',...args,'-of','json',
        path('original.ts')], {timeout:10000}));
    const {programs} = probe(['-show_programs','-show_entries','program=program_id:stream=id,codec_name']);
    assert.deepEqual(programs.map(p=>[p.program_id,p.streams.map(s=>[Number(s.id),s.codec_name])]),
        [[101,[[256,'mpeg2video'],[257,'mp2']]],[202,[[258,'mpeg2video'],[259,'mp2']]]]);
    const {packets} = probe(['-select_streams','v:1','-show_packets','-show_entries','packet=pts']);
    assert.equal(packets.length,75);
    assert(packets.some((p,i)=>i>0 && p.pts<packets[i-1].pts), 'Expected reordered video PTS');
}

async function checkDeck(page, side, input, saved) {
    const q = id => page.locator('#'+id);
    const play = q('play-'+side), sound = q('sound-'+side), timeline = q('timeline');
    await q('ts-scan-'+side).setInputFiles(input);
    const programs = q('ts-video-'+side);
    await programs.locator('option[value="202:258"]').waitFor({state:'attached'});
    assert.deepEqual(await programs.locator('option').evaluateAll(options=>options.map(o=>o.value)),
        ['', '101:256', '202:258']);
    await programs.selectOption('202:258');
    await page.waitForFunction(side=>document.querySelector('#name-'+side).title===
        'Program 202 · Video PID 258' && !document.querySelector('#play-'+side).disabled, side);

    const previous = await page.evaluate(()=>window.reopenSpeakers.length);
    await play.click();
    await page.waitForFunction(side=>document.getElementById('play-'+side).getAttribute('aria-pressed')==='true' &&
        !document.getElementById('sound-'+side).disabled,side,{timeout:20000}).catch(async error=>{
        console.error(await page.evaluate(side=>['play-'+side,'sound-'+side,'ts-ready-'+side,'status','help','sampling-note','speaker-note','timeline'].map(id=>{
            const e=document.getElementById(id);
            return [id,e?.getAttribute('aria-pressed'),e?.disabled,e?.title,e?.textContent.slice(0,225),e?.value];
        }),side));
        throw error;
    });
    await sound.click();
    await page.waitForFunction(({side,previous})=>{
        const speaker = window.reopenSpeakers.at(-1);
        return document.querySelector('#play-'+side).getAttribute('aria-pressed')==='true' &&
            document.querySelector('#timeline').valueAsNumber>=6 &&
            window.reopenSpeakers.length>previous && !speaker.paused &&
            speaker.readyState>=2 && speaker.currentTime>.15;
    }, {side,previous});
    const note = await q('speaker-note').textContent();
    assert.match(note, new RegExp(`Source ${side.toUpperCase()} · Program 202 · MPEG-1 audio ·.*\\bPID 259\\b`));
    const wav = await page.evaluate(async ()=>{
        const speaker = window.reopenSpeakers.at(-1);
        const blob = window.reopenWavs.get(speaker.currentSrc);
        return Array.from(new Uint8Array(await blob.arrayBuffer()));
    });
    await sound.click();
    await play.click();
    assert.equal(await play.getAttribute('aria-pressed'), 'false');
    const samples = ff(['-i','pipe:0','-ss','0.25','-t','0.5','-ac','1','-ar','48000','-f','s16le','pipe:1'],
        Buffer.from(wav));
    assert.equal(samples.length,48000);
    let crossings = 0;
    for (let i=2; i<samples.length; i+=2) {
        if (samples.readInt16LE(i-2)<0 && samples.readInt16LE(i)>=0) crossings++;
    }
    assert(Math.abs(crossings-440)<=1, `Expected the 880 Hz tone from PID 259, got ${crossings*2} Hz`);

    const snapshot = () => q('image').evaluate((canvas,side)=>{
        const {width,height} = canvas;
        const ctx = canvas.getContext('2d');
        const [red,,blue] = ctx.getImageData(width>>1,height>>3,1,1).data;
        const pixels = ctx.getImageData(0,0,width,height).data;
        let picture = 2166136261;
        for (const byte of pixels) picture = Math.imul(picture^byte,16777619);
        const timeline = document.querySelector('#timeline');
        const clock = document.querySelector('#clock-'+side).textContent;
        return {index:timeline.valueAsNumber, count:Number(timeline.max),
            seconds:Number(clock.match(/([\d.]+)\s+s$/)?.[1]), picture, red, blue};
    }, side);
    await q('image').waitFor({state:'visible'});
    await q('rewind').click();
    const first = await snapshot();
    await q('next').click();
    const next = await snapshot();
    for (const [frame,index,seconds] of [[first,1,0],[next,2,.04]]) {
        assert.deepEqual([frame.index,frame.count,frame.seconds],[index,75,seconds]);
        assert(frame.blue>150 && frame.blue-frame.red>100, 'Expected the blue program picture');
    }
    assert.notEqual(next.picture, first.picture, 'Stepping must paint a different picture');
    await q('prev').click();
    assert.deepEqual(await snapshot(),first);

    await q('format-'+side).click();
    assert.match(await q('stream-download-note').textContent(), /Full TS recording/);
    const [download] = await Promise.all([page.waitForEvent('download'),q('stream-download').click()]);
    await download.saveAs(saved);
    await q('format-close').click();
    await q('eject-'+side).click();
    await play.waitFor({state:'attached'});
    assert(await play.isDisabled(), 'Eject must clear deck '+side.toUpperCase());
    return {first,next,originalHash:sha256(saved)};
}

require('./local-player.cjs')(async (page,path)=>{
    const useWebKit=process.env.VIDEOBENCH_WEBKIT==='1';
    page.setDefaultTimeout(13000);
    makeFixture(path);
    await page.evaluate(()=>{
        window.reopenWavs = new Map();
        const create = URL.createObjectURL.bind(URL);
        URL.createObjectURL = blob=>{
            const url = create(blob);
            if (blob.type==='audio/wav') window.reopenWavs.set(url,blob);
            return url;
        };
        window.reopenSpeakers = [];
        window.Audio = class extends Audio {
            play() {
                window.reopenSpeakers.push(this);
                return super.play();
            }
        };
    });
    await page.locator('#options-open').click();
    for (const id of ['auto-preview','auto-audio','auto-vmaf','mix-speakers']) {
        await page.locator('#'+id).uncheck();
    }
    await page.locator('#options-close').click();

    const original = path('original.ts'), reopened = path('reopened.ts');
    const a = await checkDeck(page,'a',original,reopened);
    assert.equal(a.originalHash,sha256(original),'Deck A must download the original TS');
    const b = await checkDeck(page,'b',reopened,path('deck-b.ts'));
    assert.deepEqual(b,a,'Deck B must reproduce deck A’s stepped pictures, clock, count and original hash');

    console.log(`PASS ${useWebKit?'desktop WebKit':'Chrome'} · A → B reopen · MP2 PID 259 · SHA-256 ${a.originalHash}`);
});
