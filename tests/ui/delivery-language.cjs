// SPDX-License-Identifier: LGPL-2.1-or-later
// Run the browser's actual delivery commands locally, never in a shell.
'use strict';
const {external}=require('./encoder-panels.cjs');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const {join}=require('node:path');
const {execFileSync}=require('node:child_process');
const ff=(...args)=>execFileSync('ffmpeg',['-nostdin','-v','error','-n',...args],{timeout:20000});
const digest=path=>require('node:crypto').createHash('sha256').update(fs.readFileSync(path)).digest('hex');
function tone(path) {
    const pcm=ff('-i',path,'-map','0:a:0','-ac','1','-ar','48000','-f','s16le','pipe:1');
    assert(pcm.length>=120002);
    let cycles=0;
    for(let i=12000;i<60000;i++) if(pcm.readInt16LE(i*2)<0 && pcm.readInt16LE(i*2+2)>=0) cycles++;
    return cycles;
}
function inspect(path,expected,frequency) {
    const info=JSON.parse(execFileSync('ffprobe',['-v','error','-show_streams','-show_format','-of','json',path]));
    assert(!JSON.stringify(info).includes('PrivateFixture'));
    const tracks=info.streams.filter(s=>s.codec_type==='audio');
    assert.equal(tracks.length,1);
    assert.equal(tracks[0].tags?.language,expected);
    const cycles=tone(path);
    assert(Math.abs(cycles-frequency)<=2,cycles+' Hz');
    console.log('PASS',path.split('/').at(-1),info.streams[0].codec_name,tracks[0].codec_name,expected,cycles+' Hz');
}
require('./local-player.cjs')(async(page,file)=>{
    console.log('Browser',page.context().browser().version());
    const q=id=>page.locator('#'+id);
    const label=q('delivery-use-language'), command=q('delivery-command'), review=q('delivery-ts-review');
    const input=file('two.mp4');
    ff('-f','lavfi','-i','testsrc2=s=320x180:r=30:d=2','-f','lavfi','-i','sine=f=440:r=48000:d=2',
        '-f','lavfi','-i','sine=f=880:r=48000:d=2','-map','0:v','-map','1:a','-map','2:a',
        '-metadata:s:a:0','language=eng','-metadata:s:a:1','language=spa','-metadata','title=PrivateFixture',
        '-metadata:s:a:1','handler_name=PrivateFixture','-c:a','aac',
        '-vf','setparams=range=tv:color_primaries=bt709:color_trc=bt709:colorspace=bt709',
        '-c:v','libx264','-threads','1','-g','30',input);
    const master=digest(input), reversed=file('reverse.mp4');
    ff('-i',input,'-map','0:v','-map','0:a:1','-map','0:a:0','-c','copy',reversed);
    await q('options-open').click();
    for(const id of ['auto-vmaf','auto-preview','auto-audio','auto-ai','auto-mux']) {
        await q(id).uncheck();
        await q(id).dispatchEvent('change');
    }
    await q('options-close').click();
    async function open(path) {
        await q('a').setInputFiles(path);
        await page.locator('#encoder-open:visible').first().click();
        await external(page,'sound');
    }
    async function setup(preset,index,tag) {
        await q('delivery-preset').selectOption(preset);
        await q('out-size').selectOption('640x360');
        await q('out-audioIndex').fill(String(index));
        if(preset==='15') await review.check();
        await label.waitFor();
        assert(!await label.isChecked());
        const omitted=tag==='eng'?'spa':'eng';
        assert.equal(await q('delivery-track-list').innerText(),
            'For A, this command keeps audio '+index+' · '+tag+'. Omits '+(1-index)+' · '+omitted+'.');
        assert(!(await command.inputValue()).includes('language='));
        assert((await label.evaluate(e=>e.parentElement.textContent)).includes(tag+' from A'));
        await label.check();
    }
    function deliver(name,path,text,tag,freq) {
        const cwd=file(name);
        fs.mkdirSync(cwd);
        fs.copyFileSync(path,join(cwd,'input.mov'));
        const parts=text.split(' && '), ts=text.includes('output.ts');
        assert.equal(parts.length,ts && !name.startsWith('broadcast-')?2:1);
        for (const step of parts) {
            const args=JSON.parse(execFileSync('python3',['-IB','-c',
                'import json,shlex,sys; print(json.dumps(shlex.split(sys.argv[1])))',step]));
            assert.equal(args.shift(),'ffmpeg');
            assert(args.includes('-n') && !args.includes('-y'));
            assert.equal(args[args.indexOf('-protocol_whitelist')+1],'file');
            assert.equal(args[args.indexOf('-metadata:s:a:0')+1],'language='+tag);
            assert(!args.includes('0:a:0?'));
            execFileSync('ffmpeg',['-nostdin','-v','error',...args],{cwd,timeout:30000,stdio:'pipe'});
        }
        if (ts) {
            inspect(join(cwd,'output.ts'),tag,freq);
            if (parts.length===2) inspect(join(cwd,'review.mp4'),tag,freq);
        } else inspect(join(cwd,'output.m3u8'),tag,freq);
    }
    await open(input);
    await setup('15',0,'eng');
    deliver('first',input,await command.inputValue(),'eng',440);
    await q('out-audioIndex').fill('1');
    assert(!await label.isChecked());
    assert(!(await command.inputValue()).includes('language='));
    const unlabelled=await command.inputValue();
    await q('delivery-external').locator(':scope > summary').click();
    await q('delivery-track-list').waitFor({state:'hidden'});
    const status=q('delivery-audio-status');
    await status.waitFor();
    assert.equal(await status.innerText(),'For A, this command keeps audio 1 · spa. Omits 0 · eng.');
    for (const id of ['delivery-copy-command','delivery-save-command']) {
        assert(await q(id).evaluate(el=>!!el.closest('#delivery-external:not([open])')));
        assert(await q(id).isEnabled());
        assert((await q(id).getAttribute('aria-describedby')).split(' ').includes('delivery-audio-status'));
    }
    assert.equal(await command.inputValue(),unlabelled);
    await external(page,'sound');
    assert(await status.isHidden());
    assert(await q('delivery-track-list').isVisible());
    for (const id of ['delivery-copy-command','delivery-save-command']) assert(await q(id).isVisible());
    await label.check();
    deliver('second',input,await command.inputValue(),'spa',880);
    await q('encoder-close').click();
    await open(reversed);
    assert(!await label.isChecked());
    assert(!(await command.inputValue()).includes('language='));
    for(const [preset,index,tag,freq] of [['15',0,'spa',880],['1',1,'eng',440],['2',0,'spa',880]]) {
        await setup(preset,index,tag);
        deliver('reversed-'+preset,reversed,await command.inputValue(),tag,freq);
    }
    for (const [preset,index,tag,freq] of [['11',0,'spa',880],['12',1,'eng',440]]) {
        await setup(preset,index,tag);
        assert(await review.isHidden());
        assert((await command.inputValue()).includes('mpeg2video'));
        deliver('broadcast-'+preset,reversed,await command.inputValue(),tag,freq);
    }
    await q('out-audio').selectOption('none');
    assert(await label.isHidden());
    assert(!(await command.inputValue()).includes('language='));
    await q('encoder-close').click();
    const unknown=file('unknown.mp4');
    ff('-i',input,'-map','0','-c','copy','-metadata:s:a:0','language=und',unknown);
    await open(unknown);
    await q('delivery-preset').selectOption('15');
    await q('delivery-track-list').waitFor();
    assert.match(await q('delivery-track-list').innerText(),/0 · unknown.*1 · spa/);
    assert(await label.isHidden());
    assert(!(await command.inputValue()).includes('language='));
    await q('out-audioIndex').fill('1');
    await label.check();
    assert((await command.inputValue()).includes('language=spa'));
    await q('out-audioIndex').fill('2');
    assert.match(await q('delivery-track-list').innerText(),/no audio track 2/);
    assert(await label.isHidden());
    assert(!(await command.inputValue()).includes('language='));
    await q('encoder-close').click();

    // Open a real H.264 TS segment from the HLS command above. This is
    // local Scan A and solo playback, not continuous playlist following.
    const segment=file('reversed-1/output-00000.ts');
    const programs=JSON.parse(execFileSync('ffprobe',['-v','error','-show_programs','-of','json',segment])).programs;
    assert.equal(programs.length,1);
    const program=programs[0], video=program.streams.find(s=>s.codec_type==='video');
    const sound=program.streams.find(s=>s.codec_type==='audio');
    assert.equal(sound.tags.language,'eng');
    const title='Program '+program.program_id+' · Video PID '+Number(video.id);
    await page.evaluate(()=>{
        const create=URL.createObjectURL;
        const tracks=new Map();
        URL.createObjectURL=blob=>{
            const url=create(blob);
            if(blob.type==='audio/mp4') tracks.set(url,blob);
            return url;
        };
        window.Audio=class extends Audio {
            play(){
                if (tracks.has(this.src)) window.audition={element:this,blob:tracks.get(this.src)};
                return super.play();
            }
        };
    });
    await q('ts-scan-a').setInputFiles(segment);
    await page.waitForFunction(title=>document.querySelector('#name-a').title===title &&
        !document.querySelector('#play-a').disabled,title);
    await q('speaker-level').evaluate(el=>{el.value='0';el.dispatchEvent(new Event('input'))});
    await q('play-a').click();
    await page.waitForFunction(()=>document.querySelector('#play-a').getAttribute('aria-pressed')==='true');
    assert.equal(await page.evaluate(()=>!!window.audition),false);
    await q('sound-a').click();
    await page.waitForFunction(()=>window.audition && !audition.element.paused && audition.element.currentTime>.1);
    const bytes=await page.evaluate(async()=>Array.from(new Uint8Array(await audition.blob.arrayBuffer())));
    await q('play-a').click();
    const speaker=file('monitor.m4a');
    fs.writeFileSync(speaker,Buffer.from(bytes));
    const cycles=tone(speaker);
    assert(Math.abs(cycles-440)<=2,cycles+' Hz');
    console.log('PASS Scan A',title,'AAC PID',Number(sound.id),'monitor',cycles+' Hz');
    assert.equal(digest(input),master);
    console.log('PASS language stays bound to the file and track. No automatic command tagging.');
},'empty');
