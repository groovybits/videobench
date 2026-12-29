// SPDX-License-Identifier: LGPL-2.1-or-later
// A final video-only PMT must not hide previously advertised audio from Encode.
'use strict';
const assert=require('node:assert/strict');
const {advanced,quick}=require('./encoder-panels.cjs');
const {execFileSync}=require('node:child_process');
const fs=require('node:fs');

function crc(bytes) {
    let n=-1;
    for(const byte of bytes) {
        n^=byte<<24;
        for(let bit=0;bit<8;bit++) n=(n<<1)^(n<0?0x04c11db7:0);
    }
    return n>>>0;
}
function dropLastAudio(bytes) {
    // This fixture uses one payload-only packet per PMT and no program descriptors.
    const packets=[];
    for(let i=0;i<bytes.length;i+=188) {
        assert.equal(bytes[i],0x47);
        if((bytes.readUInt16BE(i+1)&8191)===4096) packets.push(i);
    }
    assert(packets.length>=2);
    const index=packets.at(-1), packet=bytes.subarray(index,index+188);
    assert.equal(packet[1]&64,64);
    assert.equal(packet[3]>>4,1);
    assert.equal(packet[4],0);
    const p=packet.subarray(5);
    const length=3+(p.readUInt16BE(1)&4095);
    assert.equal(crc(p.subarray(0,length)),0);
    assert.equal(p[0],2);
    assert.equal(p.readUInt16BE(3),101);
    assert.equal(p[5],0xc1);
    assert.equal(p.readUInt16BE(8)&8191,256);
    assert.equal(p.readUInt16BE(10)&4095,0);
    assert.equal(p[12],27);
    assert.equal(p.readUInt16BE(13)&8191,256);
    const a=17+(p.readUInt16BE(15)&4095);
    assert.equal(p[a],15);
    assert.equal(p.readUInt16BE(a+1)&8191,257);
    assert.equal(a+5+(p.readUInt16BE(a+3)&4095)+4,length);
    p[5]=0xc3; // Version 1, current.
    p.writeUInt16BE(0xb000|(a+1),1);
    p.writeUInt32BE(crc(p.subarray(0,a)),a);
    p.fill(255,a+4);
    assert.equal(crc(p.subarray(0,a+4)),0);
    console.log('Program 101, video and PCR 256, removed AAC 257 only in PMT',packets.length,'packet',index/188);
}
const ff=(...args)=>execFileSync('ffmpeg',['-nostdin','-v','error','-n',...args],{timeout:20000,maxBuffer:1000000});
const probe=path=>JSON.parse(execFileSync('ffprobe',['-v','error','-count_frames','-show_entries',
    'stream=codec_name,id,nb_read_frames:stream_tags=language','-of','json',path],{timeout:20000})).streams;
require('./local-player.cjs')(async(page,file)=>{
    const q=id=>page.locator('#'+id), run=q('encoder-run'), keep=q('encoder-copy-audio');
    console.log('Browser',page.context().browser().version());
    const master=file('original.mp4'), clean=file('steady.ts'), changed=file('changed.ts');
    ff('-f','lavfi','-i','testsrc2=s=320x180:r=30:d=2','-f','lavfi','-i','sine=f=440:r=48000:d=2',
        '-metadata:s:a:0','language=eng','-c:a','aac',
        '-vf','setparams=range=tv:color_primaries=bt709:color_trc=bt709:colorspace=bt709',
        '-c:v','libx264','-g','30','-threads','1',master);
    ff('-i',master,'-map','0:v','-map','0:a','-c','copy','-mpegts_service_id','101',clean);
    const bytes=fs.readFileSync(clean);
    dropLastAudio(bytes);
    fs.writeFileSync(changed,bytes);
    const input=probe(changed);
    assert.deepEqual(input,probe(clean));
    assert.deepEqual(input.map(s=>s.codec_name),['h264','aac']);
    const pcm=path=>ff('-i',path,'-map','0:a:0','-ar','48000','-ac','1','-f','s16le','pipe:1');
    const audio=pcm(changed);
    assert(audio.length>180000 && audio.equals(pcm(clean)));
    console.log('Input',input,'unchanged decoded audio samples',audio.length/2);
    await q('options-open').click();
    for(const id of ['auto-vmaf','auto-preview','auto-audio','auto-ai']) {
        await q(id).uncheck();
        await q(id).dispatchEvent('change');
    }
    await q('options-close').click();
    await q('b').setInputFiles(master);
    await page.waitForFunction(()=>document.querySelector('#name-b').textContent.includes('original.mp4'));
    const before=await q('name-b').textContent();
    await q('a').setInputFiles(changed);
    await page.waitForFunction(()=>document.querySelector('#name-a').title==='Program 101 · Video PID 256');
    await page.locator('#encoder-open:visible').first().click();
    await quick(page);
    assert(await keep.isChecked());
    const notice=q('encoder-ts-notice');
    await notice.waitFor();
    assert.match(await notice.innerText(),/Program 101 .*Audio map changed or unavailable.*Keep original audio/);
    assert(await run.isDisabled());
    assert.equal(await q('name-b').textContent(),before);
    await advanced(page);
    await notice.filter({hasText:'Browser copy only'}).waitFor();
    assert.match(await notice.innerText(),/Audio map changed or unavailable.*No audio/);
    assert(await q('delivery-to-b').isDisabled());
    assert.equal(await q('name-b').textContent(),before);
    console.log('PASS advanced copy held B and required explicit No audio');
    await quick(page);
    if (!await q('encoder-help').evaluate(el=>el.open)) await q('encoder-help').locator('summary').click();
    await keep.uncheck();
    await page.locator('#encoder-run:enabled').waitFor();
    assert.match(await notice.innerText(),/Video only/);
    await keep.check();
    assert(await run.isDisabled());
    assert.equal(await q('name-b').textContent(),before);
    assert((await q('name-a').textContent()).includes('changed.ts'));
    assert(await q('ts-listen-a').isHidden());
    async function exportVideoOnly() {
        await page.locator('#encoder-run:enabled').waitFor();
        await run.click();
        await q('encoder-stop').waitFor({state:'hidden',timeout:30000});
        assert.match(await q('encoder-status').innerText(),/Copy ready in B/);
        const save=q('encoder-editor').getByRole('button',{name:'Save MP4',exact:true});
        await save.waitFor();
        const [download]=await Promise.all([page.waitForEvent('download',{timeout:15000}),save.click()]);
        const output=probe(await download.path());
        assert.deepEqual(output.map(s=>s.codec_name),['h264']);
        assert.equal(output[0].nb_read_frames,'60');
    }
    await keep.uncheck();
    await exportVideoOnly();
    assert(fs.readFileSync(changed).equals(bytes));
    console.log('PASS changed PMT blocked before encode and both decks retained. Video only requires explicit choice.');
    await q('encoder-close').click();

    const silent=file('silent.ts');
    ff('-i',master,'-map','0:v','-c','copy','-mpegts_service_id','101',silent);
    await q('a').setInputFiles(silent);
    await page.waitForFunction(()=>document.querySelector('#name-a').title==='Program 101 · Video PID 256' &&
        document.querySelector('#name-a').textContent.includes('silent.ts'));
    await page.locator('#encoder-open:visible').first().click();
    await quick(page);
    assert(await keep.isChecked());
    await notice.waitFor();
    assert.match(await notice.innerText(),/Program 101 .*No audio tracks listed.*video only/);
    assert(await q('encoder-ts-audio').isHidden());
    assert((await run.getAttribute('aria-describedby')).split(' ').includes('encoder-ts-notice'));
    const previous=await q('name-b').textContent();
    await advanced(page);
    await notice.filter({hasText:'Browser copy only'}).waitFor();
    assert.match(await notice.innerText(),/No audio tracks listed.*Choose No audio/);
    assert(await q('delivery-to-b').isDisabled());
    const controls=q('delivery-sound');
    if (!await controls.evaluate(e=>e.open)) await controls.locator('summary').click();
    await q('out-audio').selectOption('none');
    await page.locator('#delivery-to-b:enabled').waitFor();
    assert.match(await notice.innerText(),/No audio tracks listed.*video only/);
    assert.equal(await q('name-b').textContent(),previous);
    await quick(page);
    assert(await keep.isChecked());
    await exportVideoOnly();
    console.log('PASS video-only notice before both routes, explicit Advanced choice and all 60 pictures in Quick.');
},'empty');
