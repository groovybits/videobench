// SPDX-License-Identifier: LGPL-2.1-or-later
// Generated QuickTime recordings. Header-only descriptions must never
// qualify a fragmented, incomplete or oversized index for measurements.
const assert=require('node:assert/strict');
const {execFileSync}=require('node:child_process');
const {readFileSync,writeFileSync}=require('node:fs');
require('./local-player.cjs')(async(page,fixture)=>{
    const ff=(...args)=>execFileSync('ffmpeg',['-nostdin','-v','error','-n',...args],{timeout:30000});
    const mov=fixture('tracks.mov'),frag=fixture('fragmented.mov'),hybrid=fixture('hybrid.mov');
    ff('-f','lavfi','-i','testsrc2=size=320x180:rate=25:duration=1',
        '-f','lavfi','-i','sine=sample_rate=48000:duration=1','-map','0:v','-map','1:a','-map','1:a',
        '-c:v','libx264','-threads','1','-g','10','-bf','0','-movflags','+write_colr','-vf','setparams=color_primaries=bt709:color_trc=bt709:colorspace=bt709','-color_primaries','bt709',
        '-color_trc','bt709','-colorspace','bt709','-c:a','aac','-ac:a:1','2','-timecode','00:00:01:00',mov);
    ff('-i',mov,'-map','0:v','-c','copy','-movflags','+frag_keyframe+empty_moov+default_base_moof',frag);
    ff('-i',mov,'-map','0:v','-map','0:a','-c','copy','-movflags','+frag_keyframe+hybrid_fragmented',hybrid);
    // Force the sparse reader to seek past real media and skip a huge nested box.
    const raw=readFileSync(mov),moov=raw.indexOf('moov')-4;
    assert(moov>raw.indexOf('mdat') && moov+raw.readUInt32BE(moov)===raw.length);
    const padding=Buffer.alloc(9*1024*1024);
    padding.writeUInt32BE(1);
    padding.write('free',4);
    padding.writeBigUInt64BE(BigInt(padding.length),8);
    const large=fixture('large.mov');
    raw.writeUInt32BE(raw.length-moov+padding.length,moov);
    writeFileSync(large,Buffer.concat([raw,padding]));
    const q=id=>page.locator('#'+id);
    await q('options-open').click();
    await q('auto-preview').uncheck();
    await q('options-close').click();
    await page.evaluate(()=>{
        const slice=File.prototype.slice;
        window.slices=[];
        File.prototype.slice=function(start,end,...rest) {
            if (this.name==='large.mov') window.slices.push([start,end]);
            return slice.call(this,start,end,...rest);
        };
        document.getElementById('a').addEventListener('change',e=>window.chosen=e.target.files[0],true);
    });
    async function inspect(file) {
        const {streams}=JSON.parse(execFileSync('ffprobe',['-v','error','-select_streams','v:0','-show_entries',
            'stream=avg_frame_rate','-of','json',file]));
        const [n,d]=streams[0].avg_frame_rate.split('/').map(Number);
        const fps=Number((n/d).toFixed(3))+' fps';
        await q('a').setInputFiles(file);
        await q('format-a').filter({hasText:/320×180.*fps.*H\.264/}).waitFor().catch(async error=>{
            throw Error(file+' '+await q('format-a').textContent(),{cause:error});
        });
        assert((await q('format-a').textContent()).includes(fps),file+' expected '+fps);
        await q('format-a').click();
        const info=await q('format-fields').innerText();
        assert.match(info,/QuickTime MOV/i);
        await q('format-close').click();
        await q('eject-a').click();
        return info;
    }
    const strict=()=>page.evaluate(async()=> (await import('./console.js')).trackBitrates(window.chosen));
    const details=await inspect(large);
    assert.match(details,/Audio #2.*48 kHz.*1 ch.*Audio #3.*48 kHz.*2 ch/is);
    assert.match(details,/Color tags\s*BT.709/i);
    assert.match(details,/Video samples\s*25/i);
    assert.deepEqual(await strict(),[]);
    const reads=await page.evaluate(()=>window.slices);
    const start=raw.indexOf('mdat')+4;
    assert(reads.length && reads.length<256);
    assert(reads.every(([a,b])=>b<=start || a>=moov));
    assert(reads.reduce((sum,[a,b])=>sum+b-a,0)<65536);
    assert.match(await inspect(frag),/first fragment average/i);
    assert.deepEqual(await strict(),[]);
    // Exercise the public lookup used by the encoder and rate report. The
    // display callback still runs, but unverified metadata must stay private.
    const visibleToEncoder=await page.evaluate(async()=>{
        const {mountTapeFormats}=await import('./console.js');
        return new Promise(resolve=>{
            const update=mountTapeFormats(null,side=>resolve(!!update.video(side)));
            update('b',window.chosen);
        });
    });
    assert.equal(visibleToEncoder,false);
    await inspect(hybrid);
    const avi=fixture('classic.avi');
    ff('-i',mov,'-map','0:v','-map','0:a:0','-c:v','mpeg4','-threads','1','-c:a','pcm_s16le',avi);
    await q('b').setInputFiles(avi);
    await q('format-b').filter({hasText:/320×180.*25 fps.*MPEG-4/}).waitFor();
    await q('format-b').click();
    assert.match(await q('format-fields').innerText(),/nominal.*PCM.*48 kHz/is);
    assert.equal(await q('format-file').textContent(),'classic.avi');
    await q('format-close').click();
    await q('b').setInputFiles({name:'incomplete.mov',mimeType:'',buffer:Buffer.from('short')});
    await q('format-b').filter({hasText:/MOV file.*5 bytes/}).waitFor();
    await q('format-b').click();
    assert.doesNotMatch(await q('format-fields').innerText(),/MPEG-4|320×180|H.264|BT.709/);
    console.log('PASS AVI, unreadable file fallback and replacement');
    console.log('PASS sparse MOV, AAC channel descriptions, additional timecode, fragmented and finalized hybrid MOV');
},'empty');
