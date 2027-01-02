// SPDX-License-Identifier: LGPL-2.1-or-later
// node tests/ui/avc-bframe-duration.cjs (Playwright, Chrome and FFmpeg with libx264).
'use strict';
const assert=require('node:assert/strict');
const {execFileSync}=require('node:child_process');
const {readFileSync,writeFileSync}=require('node:fs');

require('./local-player.cjs')(async(page,fixture)=>{
    const source=fixture('source.mp4');
    execFileSync('ffmpeg',['-nostdin','-v','error','-n','-f','lavfi','-i',
        'testsrc2=size=320x180:rate=30:duration=2','-an','-c:v','libx264','-threads','1','-bf','2',
        '-pix_fmt','yuv420p','-color_range','tv','-colorspace','bt709','-color_primaries','bt709',
        '-color_trc','bt709','-video_track_timescale','15360',source]);
    const raw=readFileSync(source);
    const at=type=>{const i=raw.indexOf(type); assert(i>0,type); return i;};
    const mdhd=at('mdhd'),stts=at('stts'),stsz=at('stsz'),ctts=at('ctts'),elst=at('elst'),mvhd=at('mvhd');
    assert.equal(raw.readUInt32BE(mdhd+4),0);
    assert.equal(raw.readUInt32BE(mdhd+16),15360);
    assert.equal(raw.readUInt32BE(stsz+12),60);
    assert.deepEqual([raw.readUInt32BE(stts+8),raw.readUInt32BE(stts+12),raw.readUInt32BE(stts+16)],[1,60,512]);
    assert(raw.readUInt32BE(ctts+8)>1,'composition offsets must include B-frame reordering');
    assert.equal(raw.readUInt32BE(elst+4),0);
    assert.equal(raw.readUInt32BE(elst+8),1);
    const movieHz=raw.readUInt32BE(mvhd+16);
    assert.equal(raw.readUInt32BE(elst+12),2*movieHz);
    assert(raw.readInt32BE(elst+16)>0,'edit starts at the first presentation timestamp');
    const valid=Buffer.from(raw);
    valid.writeUInt32BE(61*512,mdhd+20);
    const wrongEdit=Buffer.from(valid),wrongExcess=Buffer.from(valid),zeroDuration=Buffer.from(valid);
    wrongEdit.writeUInt32BE(2*movieHz-100,elst+12);
    wrongExcess.writeUInt32BE(62*512,mdhd+20);
    zeroDuration.writeUInt32BE(0,mdhd+20);
    const fractionalFile=fixture('fractional.mp4');
    execFileSync('ffmpeg',['-nostdin','-v','error','-n','-f','lavfi','-i',
        'testsrc2=size=320x180:rate=30:duration=1','-frames:v','29','-an','-c:v','libx264',
        '-threads','1','-bf','2','-pix_fmt','yuv420p','-color_range','tv','-colorspace','bt709',
        '-color_primaries','bt709','-color_trc','bt709','-video_track_timescale','15360',fractionalFile]);
    const fractional=readFileSync(fractionalFile), fractionalMdhd=fractional.indexOf('mdhd'),
        fractionalEdit=fractional.indexOf('elst');
    assert(fractionalEdit>0 && fractionalMdhd>0);
    fractional.writeUInt32BE(966,fractionalEdit+12);
    fractional.writeUInt32BE(30*512,fractionalMdhd+20);
    const fractionalBad=Buffer.from(fractional);
    fractionalBad.writeUInt32BE(965,fractionalEdit+12);
    const cases=[['valid',valid,2],['fractional',fractional,29/30],
        ['fractional-wrong-edit',fractionalBad,0],['wrong-edit',wrongEdit,0],
        ['two-frame-excess',wrongExcess,0],['zero-duration',zeroDuration,0]];
    await page.evaluate(()=>{
        const input=document.createElement('input'); input.type='file'; input.id='duration-fixture';
        document.body.append(input);
    });
    for(const [name,buffer,seconds] of cases) {
        await page.locator('#duration-fixture').setInputFiles({name:name+'.mp4',mimeType:'video/mp4',buffer});
        const result=await page.evaluate(async()=>{
            const file=document.querySelector('#duration-fixture').files[0],signal=new AbortController().signal;
            const {trackBitrates}=await import('./console.js');
            const {inspectRecordingInput}=await import('./quick-encode.js?v=studio1815');
            const tracks=await trackBitrates(file,signal);
            try {const input=await inspectRecordingInput(file,{deviceTake:false,transport:false},signal);
                return {tracks,seconds:input.videoSeconds};}
            catch(e) {return {tracks,error:e.message};}
        });
        if(seconds) {
            assert(result.tracks.length>=1,name);
            assert.equal(result.tracks.find(t=>t.kind==='video').duration,seconds,name);
            assert.equal(result.seconds,seconds,name+' preflight');
        } else {
            assert.deepEqual(result.tracks,[],name+' rates');
            assert(result.error,name+' preflight must reject');
        }
    }
    const file=fixture('valid.mp4'); writeFileSync(file,valid);
    const q=id=>page.locator('#'+id);
    await q('options-open').click();
    for(const id of ['auto-preview','auto-vmaf','auto-audio','auto-mux','auto-ai']) {
        await q(id).uncheck(); await q(id).dispatchEvent('change');
    }
    await q('options-close').click();
    await q('a').setInputFiles(file);
    // A single deck exposes its rate on the stream card. The comparison
    // report stays hidden until two clips have been compared.
    await q('format-a').filter({hasText:'30 fps'}).waitFor();
    await q('encoder-open').click();
    await require('./encoder-panels.cjs').quick(page);
    await q('encoder-view').getByRole('button',{name:/Balanced/}).click();
    await page.locator('#encoder-preflight[data-state=ready]').waitFor({timeout:30000});
    console.log('PASS B-frame MP4 duration in rates and encoder preflight');
},'empty');
