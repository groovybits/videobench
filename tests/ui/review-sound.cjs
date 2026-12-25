// SPDX-License-Identifier: LGPL-2.1-or-later
// Identical pictures, distinct AAC tones. The monitor and saved tape settings
// must never authorize sound on a later export.
const assert=require('node:assert/strict');
const {execFileSync}=require('node:child_process');

const rate=48000, packet=1024;
const tones={a:523,b:997};
const ffmpeg=(...args)=>execFileSync('ffmpeg',['-nostdin','-v','error','-xerror','-n',...args]);
const probe=(file,...args)=>JSON.parse(execFileSync('ffprobe',['-v','error','-of','json',...args,file]));
const audioPackets=(file,...args)=>probe(file,...args,'-select_streams','a:0','-show_packets',
    '-show_data_hash','sha256','-show_entries','packet=pts,duration,data_hash').packets;

function checkAudio(file,source,hz,start) {
    // The source edit skips AAC priming. Keep only whole packets between
    // the visible cuts. Inspect the raw track too, since an edit list can
    // mask unwanted audio before or after the selected second.
    const expected=audioPackets(source).filter(p=>p.pts>=start && p.duration===packet && p.pts+packet<=start+rate);
    assert(expected.length>0 && expected.every(p=>p.data_hash));
    const raw=audioPackets(file,'-ignore_editlist','1');
    assert.deepEqual(raw.map(p=>p.data_hash),expected.map(p=>p.data_hash));
    assert(raw.every(p=>p.duration===packet));
    const shown=audioPackets(file);
    assert.deepEqual(shown.map(p=>p.pts),expected.map(p=>p.pts-start));
    const lead=shown[0].pts, tail=rate-shown.at(-1).pts-packet;
    assert(lead>=0 && lead<packet && tail>=0 && tail<packet);
    // FFmpeg can apply extra trailing discard_padding for a leading
    // empty edit. Check the full media and the actual playback bounds.
    const decode=(...args)=>ffmpeg(...args,'-i',file,'-map','0:a:0','-ac','1','-f','s16le','pipe:1');
    assert.equal(decode('-ignore_editlist','1').length,expected.length*packet*2);
    const pcm=decode();
    const endGap=rate-lead-pcm.length/2;
    assert(endGap>=tail && endGap<=packet,'Decoded tail gap '+endGap+' samples');
    // Count positive crossings well away from either cut.
    let rises=0;
    for(let i=rate/4;i<rate*3/4;i++)
        if(pcm.readInt16LE(2*i-2)<=0 && pcm.readInt16LE(2*i)>0) rises++;
    assert(Math.abs(2*rises-hz)<6,'Unexpected tone '+(2*rises)+' Hz');
    console.log('PASS',hz,'Hz,',expected.length,'unchanged packets, decoded edge gaps in samples',lead,endGap);
}

require('./local-player.cjs')(async(page,file)=>{
    const q=id=>page.locator('#'+id);
    const sound=q('copy-sound'), save=q('copy-save'), build=q('copy-build');
    const video=file('silent.mp4'), source=k=>file(k+'.mp4');
    ffmpeg('-f','lavfi','-i','testsrc2=size=256x144:rate=16:duration=2','-an','-c:v','libx264','-threads','1',video);
    for(const [k,hz] of Object.entries(tones))
        ffmpeg('-i',video,'-f','lavfi','-i','sine=frequency='+hz+':sample_rate=48000:duration=2',
            '-c:v','copy','-c:a','aac','-b:a','128k',source(k));
    await q('options-open').click();
    await q('auto-preview').uncheck();
    await q('auto-audio').uncheck();
    await q('options-close').click();
    await q('a').setInputFiles(source('a'));
    async function compare(b) {
        await q('b').setInputFiles(b);
        await q('compare').click();
        await page.waitForFunction(()=>!document.querySelector('#show-tapes').disabled &&
            Number(document.querySelector('#count').textContent)>0,null,{timeout:30000});
        await q('tab-report').click();
        await q('timeline').fill('9'); // 0.500 s, between AAC packet boundaries.
    }
    async function noFile() {
        assert(await save.isHidden());
        assert.equal(await save.getAttribute('href'),null);
    }
    async function open() {
        await q('copy-open').click();
        assert.equal(await sound.inputValue(),'');
        await noFile();
    }
    async function make() {
        assert(await build.isEnabled(),await q('copy-status').textContent());
        await build.click();
        await page.waitForFunction(()=>!document.querySelector('#copy-build').disabled,null,{timeout:40000});
    }
    async function exportCopy(side,start=0) {
        await noFile();
        await make();
        assert(await save.isVisible(),await q('copy-status').textContent());
        const [download]=await Promise.all([page.waitForEvent('download'),save.click()]);
        const path=await download.path();
        const {streams}=probe(path,'-show_streams');
        assert.deepEqual(streams.map(s=>s.codec_name),side?['h264','aac']:['h264']);
        assert.equal(+streams[0].start_time,0);
        assert.equal(+streams[0].duration,1);
        assert.equal(+streams[0].nb_frames,16);
        if(side) {
            assert.equal(streams[1].time_base,'1/'+rate);
            checkAudio(path,source(side),tones[side],start);
        }
    }
    await compare(source('b'));
    await q('sound-b').click();
    await open();
    assert(!await q('copy-cursor').isChecked());
    await q('copy-view').selectOption('wipe');
    await q('copy-length').selectOption('1');
    await q('copy-remember').check();
    await exportCopy('');
    await sound.selectOption('a');
    await exportCopy('a');
    await sound.selectOption('b');
    await exportCopy('b');
    await q('copy-cursor').check();
    assert.match(await q('copy-info').textContent(),/00:00\.500/);
    await exportCopy('b',rate/2);
    await q('copy-close').click();
    await open();
    assert(await q('copy-remember').isChecked());
    assert(await q('copy-cursor').isChecked());
    // Cancel in the same turn so even a fast encoder has a pending job.
    await sound.selectOption('a');
    const locked=await page.evaluate(()=>{
        document.querySelector('#copy-build').click();
        const disabled=document.querySelector('#copy-sound').disabled;
        document.querySelector('#copy-close').click();
        return disabled;
    });
    assert(locked);
    assert(await q('copy-review').isHidden());
    await open();
    await q('copy-close').click();

    const title='Review sound';
    await q('show-tapes').click();
    await q('tape-title').fill(title);
    await q('save-tape').click();
    await q('local-tapes').locator('article').filter({hasText:title}).waitFor();
    const controls=await page.evaluate(async title=>{
        const {tapeTransaction}=await import('./result-store.js');
        const cards=await tapeTransaction('readonly',store=>store.getAll());
        return cards.find(c=>c.title===title).reviewCopy;
    },title);
    assert.deepEqual(Object.keys(controls).sort(),['cursor','fit','length','scores','shape','split','view']);
    await q('close-tapes').click();
    await compare(video);
    await open();
    await q('copy-view').selectOption('wipe');
    await q('copy-length').selectOption('1');
    await sound.selectOption('b');
    await make();
    await noFile();
    assert.match(await q('copy-status').textContent(),/AAC|audio|sound/i);
    await sound.selectOption('');
    await exportCopy('');
    console.log('PASS silent default, source changes, saved controls, missing audio and silent retry');
},'empty');
