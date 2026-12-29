// Run with node tests/ui/record-pixel-shape.cjs on a WebCodecs build.
// WebCodecs can expose the stored 720×576 raster even when an AVC stream
// declares a 16:9 picture. A missing or conflicting pasp must not stretch it.
'use strict';
const assert=require('node:assert/strict');
const {quick}=require('./encoder-panels.cjs');
const {execFileSync}=require('node:child_process');
const {readFileSync,writeFileSync}=require('node:fs');

require('./local-player.cjs')(async(page,file)=>{
    const q=id=>page.locator('#'+id);
    await q('options-open').click();
    for(const id of ['auto-preview','auto-vmaf','auto-audio','auto-mux','auto-ai']){
        await q(id).uncheck();
        await q(id).dispatchEvent('change');
        assert(!await q(id).isChecked());
    }
    await q('options-close').click();
    const master=file('widescreen.mp4');
    // A stored 180×256 patch represents a square at a pixel aspect of 64:45.
    execFileSync('ffmpeg',['-nostdin','-loglevel','error','-n','-f','lavfi','-i',
        'color=0xd1d1d1:s=720x576:r=30,drawbox=x=270:y=160:w=180:h=256:color=0x111111:t=fill,setsar=64/45',
        '-frames:v','4','-color_range','tv','-colorspace','bt709','-color_trc','bt709',
        '-color_primaries','bt709','-c:v','libx264','-profile:v','main','-bf','0','-pix_fmt','yuv420p',
        '-threads','1','-movflags','+faststart',master],{timeout:15000});
    const original=readFileSync(master);
    const pasp=original.indexOf('pasp'),tkhd=original.indexOf('tkhd');
    assert(pasp>4 && original.readUInt32BE(pasp-4)===16);
    assert.deepEqual([original.readUInt32BE(pasp+4),original.readUInt32BE(pasp+8)],[64,45]);
    assert(tkhd>4 && original[tkhd+4]===0 && original.readUInt32BE(tkhd+80)===1024*65536);
    for (const mode of ['missing','square','track','stream','complete']) {
        const bytes=Buffer.from(original);
        if(mode==='missing') bytes.write('free',pasp);
        if(mode==='square' || mode==='stream'){
            bytes.writeUInt32BE(1,pasp+4);
            bytes.writeUInt32BE(1,pasp+8);
        }
        if(mode==='track' || mode==='stream') bytes.writeUInt32BE(720*65536,tkhd+80);
        const observed=await page.evaluate(async base64=>{
            const input=new File([Uint8Array.from(atob(base64),c=>c.charCodeAt(0))],
                'source.mp4',{type:'video/mp4'});
            const {inspectRecordingInput,encodeBrowser}=await import('./quick-encode.js');
            const signal=new AbortController().signal;
            const result={};
            try {result.pre=await inspectRecordingInput(input,{},signal);}
            catch(e){result.warning=e.message;}
            try {
                const output=await encodeBrowser(input,{width:640,height:360,kbps:1700,copyAudio:false},signal);
                result.bytes=Array.from(new Uint8Array(await output.arrayBuffer()));
            } catch(e){result.error=e.message;}
            return result;
        },bytes.toString('base64'));
        if(mode!=='complete'){
            assert.match(observed.warning,/picture shape/i);
            assert.equal(observed.error,observed.warning);
            assert(!observed.bytes);
            if(mode==='missing'){
                await q('a').setInputFiles({name:'ambiguous.mp4',mimeType:'video/mp4',buffer:bytes});
                await q('play-a:enabled').waitFor();
                await q('encoder-open').click();
                await quick(page);
                await q('encoder-preflight[data-state=blocked]').filter({hasText:/picture shape/i}).waitFor();
                assert(await q('encoder-run').isDisabled());
                await q('encoder-close').click();
            }
            continue;
        }
        assert.equal(observed.pre.width,1024);
        assert.equal(observed.pre.height,576);
        const saved=file('square-pixels.mp4');
        writeFileSync(saved,Buffer.from(observed.bytes),{flag:'wx'});
        const pixels=execFileSync('ffmpeg',['-nostdin','-loglevel','error','-protocol_whitelist','file',
            '-i',saved,'-fps_mode','passthrough','-pix_fmt','gray','-f','rawvideo','-'],{timeout:15000});
        assert.equal(pixels.length,4*640*360);
        for(let i=0;i<4;i++){
            const sample=(x,y)=>pixels[(i*360+y)*640+x];
            // A correct 16:9 conversion fills the frame with a 160×160 square.
            for(const x of [0,238,401,639])assert(sample(x,180)>160);
            for(const x of [241,398])assert(sample(x,180)<64);
            for(const y of [0,98,261,359])assert(sample(320,y)>160);
            for(const y of [101,258])assert(sample(320,y)<64);
        }
    }
    assert.deepEqual(readFileSync(master),original);
    console.log('PASS',page.context().browser().version(),'unsupported pixel shapes held, PAL square preserved');
},'empty');
