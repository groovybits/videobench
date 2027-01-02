// SPDX-License-Identifier: LGPL-2.1-or-later
'use strict';
const assert=require('node:assert/strict');
const {execFileSync}=require('node:child_process');
const {existsSync,mkdtempSync,readFileSync,rmSync,writeFileSync}=require('node:fs');
const {tmpdir}=require('node:os');
const {extname,join,resolve}=require('node:path');

const ff=(...args)=>execFileSync('ffmpeg',['-nostdin','-v','error',...args],{timeout:20000});
const site=resolve(__dirname,'../../lab/videobench');
const origin='http://127.0.0.1:8123';
const types={'.html':'text/html','.js':'text/javascript','.mjs':'text/javascript',
    '.css':'text/css','.wasm':'application/wasm'};

function splitFirstSequence(path,pid) {
    const source=readFileSync(path);
    let at=0;
    for(;at<source.length;at+=188) {
        if((source.readUInt16BE(at+1)&8191)===pid && (source[at+1]&64)) break;
    }
    const first=source.subarray(at,at+188), offset=5+first[4];
    assert(first[3]&32);
    const es=offset+9+first[offset+8];
    assert.equal(first.readUInt32BE(es),0x000001b3);
    const split=es+2, start=Buffer.alloc(188,255), rest=Buffer.from(first);
    first.copy(start,0,0,offset);
    start[3]=(start[3]&240)|((start[3]-1)&15);
    start[4]=183-(split-offset);
    start[5]&=~64; // No random-access flag. The sequence header signals entry.
    first.copy(start,188-(split-offset),offset,split);
    rest[1]&=~64;
    rest[4]=split-5;
    rest[5]=0;
    rest.fill(255,6,split);
    const interleaved=Buffer.alloc(188,255);
    interleaved.set([0x47,0x1f,0xff,0x10]);
    writeFileSync(path,Buffer.concat([source.subarray(0,at),start,interleaved,rest,source.subarray(at+188)]));
}

async function checkDecoder(file) {
    const {selectTransportVideo,readTransportAAC}=await import('../../lab/videobench/transport-picture.js');
    const {transportAudioPreview}=await import('../../lab/videobench/quick-encode.js');
    const wasm=await WebAssembly.compile(readFileSync(join(site,'engine/decoder.wasm')));
    for(const [name,videoPID,audioPID] of [['second.ts',256,257],['multiplex.ts',258,259]]) {
        const original=new File([readFileSync(file(name))],name);
        const selected=videoPID===256?original:await selectTransportVideo(original,202,videoPID);
        const data=new Uint8Array(await selected.arrayBuffer());
        const e=(await WebAssembly.instantiate(wasm,{env:{read_at(offset,dest,count){
            new Uint8Array(e.memory.buffer,dest,count).set(data.subarray(offset,offset+count));
            return count;
        }}})).exports;
        e._initialize();
        assert.equal(e.video_open_ts_preview(data.length),0,name);
        let decoded=0, firstTime;
        const hashes=new Set();
        for(let pos;(pos=e.video_next())!==0;) {
            assert(pos>0,name+' · WASM decoder error '+pos+' after '+decoded+' pictures');
            firstTime??=e.video_time_us();
            assert.equal(e.video_time_us()-firstTime,decoded++*40000,name);
            const {buffer}=e.memory;
            const pixels=new Uint8Array(buffer,pos,320*192*3/2);
            assert(pixels[320*192+8*160+80]>200,'Expected blue program');
            let hash=0;
            for(let i=320*48;i<320*192;i+=16)hash=(Math.imul(hash,31)+pixels[i])|0;
            hashes.add(hash);
        }
        assert.equal(decoded,75,name);
        assert(hashes.size>60,'Expected moving decoded pictures');
        e.video_close();
        const audio=await readTransportAAC(original,202,videoPID);
        assert.deepEqual([audio.pid,audio.language,audio.hz],[audioPID,'spa',48000]);
        const preview=await transportAudioPreview({file:original,program:202,pid:videoPID},
            {originUs:firstTime,duration:decoded/25});
        assert.equal(preview.type,'audio/mp4');
        const speaker=file(name+'.m4a');
        writeFileSync(speaker,Buffer.from(await preview.arrayBuffer()));
        const pcm=ff('-i',speaker,'-ar','48000','-ac','1','-f','s16le','pipe:1');
        assert(pcm.length>=96002);
        let crossings=0;
        for(let i=24000;i<96000;i+=2)if(pcm.readInt16LE(i)<0 && pcm.readInt16LE(i+2)>=0)crossings++;
        assert(Math.abs(crossings-660)<=1,'Expected the selected program’s 880 Hz tone');
        console.log(name,'·',decoded,'moving MPEG-2 pictures in PTS order · AAC PID',audioPID);
    }
}

async function run() {
    const dir=mkdtempSync(join(tmpdir(),'videobench-mpeg2-'));
    const file=name=>join(dir,name);
    let browser;
    try {
        const colors='setparams=range=tv:color_primaries=bt709:color_trc=bt709:colorspace=bt709';
        for(const [name,color,bframes,tone] of [['first','red',0,440],['second','blue',2,880]]) {
            ff('-f','lavfi','-i','testsrc2=s=320x192:r=25:d=3',
                '-f','lavfi','-i','sine=f='+tone+':r=48000:d=3',
                '-vf',colors+',drawbox=x=0:y=0:w=iw:h=48:color='+color+':t=fill',
                '-c:v','mpeg2video','-bf',String(bframes),'-g','12','-threads:v','1','-c:a','aac',
                '-metadata:s:a:0','language='+ (bframes?'spa':'eng'),
                '-mpegts_service_id',bframes?'202':'101',file(name+'.ts'));
        }
        ff('-i',file('first.ts'),'-i',file('second.ts'),'-map','0','-map','1','-c','copy',
            '-program','program_num=101:st=0:st=1','-program','program_num=202:st=2:st=3',file('multiplex.ts'));
        splitFirstSequence(file('multiplex.ts'),258);
        const {frames}=JSON.parse(execFileSync('ffprobe',['-v','error','-select_streams','v:1',
            '-show_entries','frame=pict_type,interlaced_frame','-of','json',file('multiplex.ts')]));
        assert.equal(frames.length,75);
        assert(frames.some(f=>f.pict_type==='B') && frames.every(f=>f.interlaced_frame===0));

        await checkDecoder(file);
        if(process.argv.includes('--decoder-only')) return;
        const {chromium}=require('playwright');
        browser=await chromium.launch({executablePath:process.env.CHROME_PATH,
            args:['--mute-audio','--disable-background-networking','--host-resolver-rules=MAP * ~NOTFOUND']});
        const page=await browser.newPage({viewport:{width:1400,height:980},serviceWorkers:'block'});
        page.setDefaultTimeout(10000);
        const errors=[];
        page.on('pageerror',e=>errors.push(e.message));
        // Fulfill the player and worker assets from the checkout without a server.
        await page.context().route('**/*',async route=>{
            const url=new URL(route.request().url());
            const path=resolve(site,'.'+(url.pathname==='/'?'/index.html':url.pathname));
            if(url.origin!==origin || !path.startsWith(site+'/') || !existsSync(path))
                return route.abort();
            const contentType=types[extname(path)];
            if(path===join(site,'index.html')) return route.fulfill({contentType,
                body:readFileSync(path,'utf8').replace("connect-src 'none'","connect-src 'self'")});
            return route.fulfill({path,...(contentType?{contentType}:{})});
        });
        await page.addInitScript(()=>{
            window.speakers=[];
            window.Audio=class extends Audio {
                play(){window.speakers.push(this);return super.play();}
            };
        });
        await page.goto(origin);
        const q=id=>page.locator('#'+id);
        await q('options-open').click();
        for(const id of ['auto-preview','auto-audio','auto-vmaf']) {
            await q(id).uncheck();
            await q(id).dispatchEvent('change');
        }
        await q('options-close').click();

        for (const side of ['a','b']) {
            for (const [name,videoPID,audioPID] of [['second.ts',256,257],['multiplex.ts',258,259]]) {
                await q('ts-scan-'+side).setInputFiles(file(name));
                const select=q('ts-video-'+side);
                if(videoPID!==256) await select.selectOption('202:'+videoPID);
                await page.waitForFunction(({side,videoPID})=>
                    document.querySelector('#name-'+side).title==='Program 202 · Video PID '+videoPID &&
                    !document.querySelector('#play-'+side).disabled,{side,videoPID});
                await q('format-'+side).click();
                assert.match(await q('stream-download-note').textContent(),/Full TS recording/);
                if(videoPID!==256) assert.match(await q('format-view').textContent(),/Playback copy\s*Selected MPEG-2 video only/);
                await q('format-close').click();
                try {
                    const speaker=await page.evaluate(()=>{
                        window.pictureHashes=new Set();
                        return window.speakers.length;
                    });
                    await q('play-'+side).click();
                    await page.waitForFunction(side=>{
                        if(document.querySelector('#play-'+side).getAttribute('aria-pressed')!=='true') return false;
                        const canvas=document.querySelector('#image');
                        if(canvas.getClientRects().length===0) return false;
                        const ctx=canvas.getContext('2d');
                        const {width:w,height:h}=canvas;
                        const [r,,b]=ctx.getImageData(Math.floor(w/2),Math.floor(h/8),1,1).data;
                        if(b<150 || b-r<100) return false;
                        const pixels=ctx.getImageData(0,Math.floor(h/3),w,Math.floor(h/2)).data;
                        let hash=0;
                        for(let i=0;i<pixels.length;i+=64)hash=(Math.imul(hash,31)+pixels[i])|0;
                        window.pictureHashes.add(hash);
                        return window.pictureHashes.size>=6;
                    },side,{timeout:12000});
                    await q('sound-'+side).click();
                    await page.waitForFunction(i=>{
                        const a=window.speakers[i];
                        return a && !a.paused && a.readyState>=2 && a.currentTime>.15;
                    },speaker);
                    assert.match(await q('speaker-note').textContent(),/Program 202 · AAC/);
                    await q('sound-'+side).click();
                    await q('play-'+side).click();
                    console.log(side.toUpperCase(),name,'· moving program 202 · AAC PID',audioPID);
                } catch (error) {
                    throw Error(side.toUpperCase()+' '+name+' · '+ await q('status').textContent()+
                        ' · '+await q('help').textContent(),{cause:error});
                }
            }
        }
        assert.deepEqual(errors,[]);
    } finally {
        await browser?.close();
        rmSync(dir,{recursive:true,force:true});
    }
}

run().catch(error=>{console.error(error);process.exitCode=1;});
