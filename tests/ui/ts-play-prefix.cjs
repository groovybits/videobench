// Strict Inspect must still fail on a broken stream. Only single-deck Play
// may retain the pictures that the same unmodified decoder already returned.
const assert=require('node:assert/strict');
const fs=require('node:fs');
const {execFileSync}=require('node:child_process');
require('./local-player.cjs')(async(page,file)=>{
    page.setDefaultTimeout(20000);
    const q=id=>page.locator('#'+id);
    const clean=file('clean.ts'),loss=file('video-loss.ts');
    execFileSync('ffmpeg',['-nostdin','-loglevel','error','-n','-f','lavfi','-i','testsrc2=size=320x180:rate=25:duration=4',
        '-c:v','libx264','-threads','1','-pix_fmt','yuv420p','-bf','0','-g','25','-color_range','tv',
        '-colorspace','bt709','-color_primaries','bt709','-color_trc','bt709','-streamid','0:256',clean]);
    // Replace one middle packet with a complete null packet. Keep every
    // other byte, including the following video continuity counter.
    const bytes=fs.readFileSync(clean),packets=[];
    for(let i=0;i<bytes.length;i+=188)if((bytes.readUInt16BE(i+1)&8191)===256)packets.push(i);
    assert(packets.length>100);
    const pos=packets[Math.floor(packets.length/2)];
    bytes.fill(255,pos,pos+188);bytes.set([0x47,0x1f,0xff,0x10],pos);
    fs.writeFileSync(loss,bytes,{flag:'wx'});
    for(const id of ['auto-preview','auto-vmaf','auto-ai','auto-audio'])
        await q(id).evaluate(el=>{if(el.checked)el.click()});
    async function load(source,count){
        await q('a').setInputFiles(source);
        await page.waitForFunction(n=>document.getElementById('report-mux-a').textContent.includes(' · '+n+' CC · ') &&
            document.getElementById('ts-ready-a').textContent.includes('PID 256')&&!document.getElementById('play-a').disabled,count);
        return q('report-mux-a').textContent();
    }
    async function play(){
        await q('play-a').click();
        await page.waitForFunction(()=>document.getElementById('play-a').getAttribute('aria-pressed')==='true');
        await q('play-a').click();
    }
    const meter=await load(loss,1);
    await q('inspect-a').click();
    await q('status').filter({hasText:'could not read a complete video sequence'}).waitFor();
    await play();
    const note=await q('sampling-note').textContent();
    assert.match(note,/Partial TS preview .*?stopped after [0-9]+ pictures/);
    assert.equal(await q('report-mux-a').textContent(),meter);
    assert.equal(await q('quality').textContent(),'—');
    assert.deepEqual(fs.readFileSync(loss),bytes);
    await load(clean,0);
    await play();
    assert.doesNotMatch(await q('sampling-note').textContent(),/Partial TS preview/);
    console.log('PASS strict Inspect, damaged Play, unchanged original packet count and file, clean replacement');
},'empty');
