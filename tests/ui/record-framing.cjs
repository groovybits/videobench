// Run with node tests/ui/record-framing.cjs on a WebCodecs build.
// Delay one real plane copy so that Stop and retry straddle its completion.
'use strict';
const assert=require('node:assert/strict');
const {quick}=require('./encoder-panels.cjs');
const {execFileSync}=require('node:child_process');

const frames=30;
const ffmpeg=(...args)=>execFileSync('ffmpeg',['-nostdin','-loglevel','error','-n',...args],
    {timeout:15000,maxBuffer:8*1024*1024});
function inspect(file) {
    const {streams,frames:pictures}=JSON.parse(execFileSync('ffprobe',['-v','error',
        '-protocol_whitelist','file','-show_entries',
        'stream=codec_name,width,height,sample_aspect_ratio,time_base:frame=pts','-of','json',file],
        {timeout:15000}));
    assert.equal(streams.length,1);
    const [s]=streams;
    assert.deepEqual([s.codec_name,s.width,s.height],['h264',640,360]);
    assert([undefined,'1:1','N/A'].includes(s.sample_aspect_ratio));
    assert.equal(pictures.length,frames);
    const [n,d]=s.time_base.split('/').map(Number);
    pictures.forEach(({pts},i)=>assert.equal(pts*n*30,i*d));
    // Decode the saved bytes independently. Full-height 4:3 requires 80
    // pixels of black per side and the original 160 px square becomes 120.
    const data=ffmpeg('-protocol_whitelist','file','-i',file,'-fps_mode','passthrough',
        '-pix_fmt','gray','-f','rawvideo','-');
    assert.equal(data.length,frames*640*360);
    for(let i=0;i<frames;i++){
        const pixel=(x,y)=>data[(i*360+y)*640+x];
        for(const y of [0,179,359])for(const x of [0,79,560,639])assert(pixel(x,y)<24);
        for(const y of [0,359])for(const x of [80,559])assert(pixel(x,y)>160);
        for(const x of [80,258,381,559])assert(pixel(x,180)>160);
        for(const x of [261,378])assert(pixel(x,180)<64);
        for(const y of [118,241])assert(pixel(320,y)>160);
        for(const y of [121,238])assert(pixel(320,y)<64);
    }
}

require('./local-player.cjs')(async(page,file)=>{
    const q=id=>page.locator('#'+id);
    const downloads=[];
    page.on('download',d=>downloads.push(d.suggestedFilename()));
    await q('options-open').click();
    for(const id of ['auto-preview','auto-vmaf','auto-audio','auto-mux','auto-ai']){
        await q(id).uncheck();
        await q(id).dispatchEvent('change');
        assert(!await q(id).isChecked());
    }
    await q('options-close').click();
    const input=file('card.mp4');
    ffmpeg('-f','lavfi','-i','color=0xd1d1d1:s=640x480:r=30,drawbox=x=240:y=160:w=160:h=160:color=0x111111:t=fill',
        '-frames:v',String(frames),'-color_range','tv','-colorspace','bt709','-color_trc','bt709',
        '-color_primaries','bt709','-pix_fmt','yuv420p','-c:v','libx264','-profile:v','main','-bf','0',
        '-threads','1','-movflags','+faststart',input);
    await q('a').setInputFiles(input);
    await q('play-a:enabled').waitFor();
    const decks=async()=>Promise.all(['name-a','name-b'].map(id=>q(id).textContent()));
    const original=await decks();
    await q('encoder-open').click();
    await quick(page);
    const help=q('encoder-help');
    if(!await help.evaluate(panel=>panel.open))await help.locator('summary').click();
    const width=help.getByLabel('Width (px)'),height=help.getByLabel('Height (px)');
    await width.fill('640');
    await height.fill('360');
    await height.press('Tab');
    await q('encoder-copy-audio').uncheck();
    const ready=q('encoder-preflight[data-state=ready]').filter({hasText:/black bars on the sides/i});
    await ready.waitFor();
    const run=q('encoder-run');
    assert((await run.getAttribute('aria-describedby')).split(/\s+/).includes('encoder-preflight'));
    await page.evaluate(()=>{
        const proto=VideoFrame.prototype,copy=proto.copyTo,close=proto.close;
        const probe=window.copyGate={closed:false};
        proto.copyTo=async function(...args){
            proto.copyTo=copy;
            const first=this;
            const layout=await copy.apply(first,args);
            proto.close=function(){
                if(this===first){
                    probe.closed=true;
                    proto.close=close;
                }
                return close.call(this);
            };
            await new Promise(resolve=>{probe.release=resolve;});
            return layout;
        };
    });
    await run.click();
    await page.waitForFunction(()=>!!window.copyGate.release);
    await q('encoder-stop').click();
    await q('encoder-status').filter({hasText:/cancelled/i}).waitFor();
    assert.deepEqual(await decks(),original);
    assert.deepEqual(downloads,[]);
    assert.equal(await width.inputValue(),'640');
    assert.equal(await height.inputValue(),'360');
    await ready.waitFor();
    await run.click();
    const done=q('encoder-status').filter({hasText:/Copy ready in B/});
    await done.waitFor({timeout:20000});
    const current=await decks();
    assert.equal(current[0],original[0]);
    assert.notEqual(current[1],original[1]);
    assert.equal(await page.evaluate(()=>window.copyGate.closed),false);
    await page.evaluate(()=>window.copyGate.release());
    await page.waitForFunction(()=>window.copyGate.closed);
    assert.deepEqual(await decks(),current);
    assert(await done.isVisible());
    const [download]=await Promise.all([page.waitForEvent('download'),
        q('encoder-editor').getByRole('button',{name:'Save MP4',exact:true}).click()]);
    const output=file('result.mp4');
    await download.saveAs(output);
    assert.deepEqual(downloads,[current[1]]);
    inspect(output);
    console.log('PASS',page.context().browser().version(),'Stop during fit, late close, one retry, 30 proportional saved frames');
},'empty');
