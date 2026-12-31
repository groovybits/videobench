// node tests/ui/managed-file.cjs /path/to/pump.wasm [--from-b] [--refuse | --hls]
// Requires Chrome with WebCodecs and local file storage. Only generated media.
'use strict';
const assert=require('node:assert/strict');
const {execFileSync}=require('node:child_process');
const {readFileSync,writeFileSync}=require('node:fs');
const {resolve}=require('node:path');
const writer=process.argv[2];
assert(writer,'Supply the verified full-file writer module');
const ff=(...args)=>execFileSync('ffmpeg',['-v','error','-xerror','-nostdin','-n',...args],
    {timeout:30000,maxBuffer:4*1024*1024});
const adts=f=>ff('-i',f,'-map','0:a:0','-c','copy','-f','adts','pipe:1');
const slices=f=>ff('-i',f,'-map','0:v:0','-c','copy',
    '-bsf:v','h264_mp4toannexb,filter_units=pass_types=1-5','-f','h264','pipe:1');

require('./local-player.cjs')(async(page,fixture)=>{
    const refusal=process.argv.includes('--refuse');
    if(refusal){
        // A test-only receiver in this local page. No edits to the actual writer,
        // full-file packet inspector, transport bytes or file download.
        const receiver=new URL('transport.js',page.url());
        await page.route(url=>url.origin===receiver.origin && url.pathname===receiver.pathname,async route=>{
            const response=await route.fetch(), source=await response.text();
            const marker='async function prepareDelivery(side,file,withSound,signal) {';
            assert(source.includes(marker));
            await route.fulfill({response,body:source.replace(marker,marker+`
                if(window.refuseB)throw new DOMException('Test receiver refusal','NotSupportedError');`)});
        });
        await page.reload();
        await page.evaluate(()=>window.refuseB=true);
    }
    const el=id=>page.locator('#'+id);
    const movie=fixture('upright.mov'),other=fixture('other.mp4');
    ff('-f','lavfi','-i','color=c=gray:s=1080x1920:r=30:d=4,drawbox=x=380:y=800:w=320:h=320:c=white:t=fill,drawbox=x=100:y=100:w=120:h=120:c=white:t=fill',
        '-f','lavfi','-i','aevalsrc=0.1*sin(2*PI*440*t)|0.1*sin(2*PI*880*t):s=48000:d=4:c=stereo',
        '-vf','scale=in_color_matrix=bt601:out_color_matrix=bt709:in_range=tv:out_range=tv',
        '-c:v','libx264','-x264-params','colorprim=bt709:transfer=bt709:colormatrix=bt709','-threads:v','2','-preset','veryfast','-g','30','-bf','0','-pix_fmt','yuv420p',
        '-color_range','tv','-colorspace','bt709','-color_primaries','bt709','-color_trc','bt709',
        '-c:a','aac','-b:a','192k','-metadata:s:a:0','language=eng','-movflags','+faststart+write_colr',movie);
    ff('-f','lavfi','-i','color=c=red:s=640x360:r=25:d=1','-c:v','libx264','-threads:v','2',other);
    const original=readFileSync(movie),started=[];
    page.on('download',d=>started.push(d.suggestedFilename()));
    await el('options-open').click();
    for(const id of ['auto-preview','auto-vmaf','auto-audio','auto-mux','auto-ai']){
        await el(id).uncheck();
        assert(!await el(id).isChecked());
    }
    await el('options-close').click();
    const same=process.argv.includes('--from-b');
    const oldB=same?movie:other, oldBName=same?'upright.mov':'other.mp4';
    const oldId=same?1:2, firstId=oldId+1, secondId=firstId+1;
    const firstLabel='Encode '+firstId+' ← 1', secondLabel='Encode '+secondId+' ← 1';
    console.log('Route',same?'B to B':'A to B');
    await el('a').setInputFiles(same?other:movie);
    await el('b').setInputFiles(oldB);
    await el('start-a').fill('0.625');
    await el('start-a').press('Tab');
    const stages=()=>page.evaluate(async()=>{
        const list=[];
        for await(const [name,entry] of (await navigator.storage.getDirectory()).entries()){
            if(!name.startsWith('studio-stage-'))continue;
            const file=await entry.getFile();
            list.push([name,file.size,new Uint8Array(await file.slice(-188).arrayBuffer())[0]]);
        }
        return list.sort();
    });
    const enter=async()=>{
        await el(same?'encoder-open-b':'encoder-open').click();
        if(same) await el('encoder-from').selectOption('b');
        assert.equal(await el('encoder-from').inputValue(),same?'b':'a');
        assert.equal(await el('encoder-to').inputValue(),'b');
        await el('file-ts-open').click();
        await state('review');
        assert(await el('file-ts-load-b').isVisible());
        assert(!await el('file-ts-load-b').isChecked());
        assert.match(await el('file-ts-scope').textContent(),/Neither deck changes/);
    };
    const state=async wanted=>{
        await page.waitForFunction(want=>[want,'idle','error'].includes(document.getElementById('file-ts-panel')?.dataset.phase),
            wanted,{timeout:40000});
        assert.equal(await el('file-ts-panel').getAttribute('data-phase'),wanted,await el('file-ts-status').textContent());
    };
    const start=async accept=>{
        await el('file-ts-load-b').check();
        assert.match(await el('file-ts-scope').textContent(),/Select the verified TS on B/);
        page.once('dialog',d=>accept && d.message().includes('Keep the previous B')?d.accept():d.dismiss());
        await el('file-ts-confirm').click();
    };
    const selected=async name=>{
        await page.waitForFunction(text=>document.getElementById('tape-take-b').selectedOptions[0]?.text.includes(text),name);
        assert.equal(await el('name-a').textContent(),same?'other.mp4':'upright.mov');
        assert.equal(await el('start-a').inputValue(),'0.625');
        assert.deepEqual(readFileSync(movie),original);
    };
    // Observe the actual File presented to the receiver without keeping an
    // OPFS reference or creating a download. This is a tiny synthetic case.
    await page.evaluate(()=>{
        const slice=File.prototype.slice;
        File.prototype.slice=function(...args){
            if(/^VideoBench-[AB]-1080p[.]ts$/.test(this.name) && args[0]===0)window.received=this;
            return slice.apply(this,args);
        };
    });
    const readReceiver=async()=>Buffer.from(await page.evaluate(async()=>
        Array.from(new Uint8Array(await window.received.arrayBuffer()))));
    await enter();
    await start(false);
    await state('review');
    assert.equal(await el('name-b').textContent(),oldBName);
    assert.deepEqual(await stages(),[]);
    if(refusal){
        // A damaged stage must still fail before the receiver gets a chance.
        await page.evaluate(()=>{
            const original=File.prototype.slice;
            File.prototype.slice=function(...args){
                const part=original.apply(this,args);
                if(this.name.startsWith('studio-stage-') && args[0]===0){
                    File.prototype.slice=original;
                    return new Blob([new Uint8Array(188),part.slice(188)]);
                }
                return part;
            };
        });
        await start(true);
        await state('idle');
        assert.match(await el('file-ts-status').textContent(),/TS packet 1 .*sync/);
        assert(await el('file-ts-save').isHidden());
        assert.deepEqual(await stages(),[]);
        await el('file-ts-retry').click();
        await state('review');
        console.log('PASS damaged stage refused before receiver, no export or retained version');
    }
    // Hold the first post-write File read. Simulate interruption while
    // verification is pending, including a new File from the same path.
    for(const interrupt of ['stop','replace']){
        await page.evaluate(()=>{
            const original=File.prototype.slice;
            File.prototype.slice=function(...args){
                const part=original.apply(this,args);
                if(this.name.startsWith('studio-stage-') && args[0]===0){
                    File.prototype.slice=original;
                    const read=part.arrayBuffer.bind(part);
                    part.arrayBuffer=async()=>{
                        const bytes=await read();
                        await new Promise(resolve=>window.finishRead=resolve);
                        return bytes;
                    };
                }
                return part;
            };
        });
        await start(true);
        await page.waitForFunction(()=>!!window.finishRead,undefined,{timeout:45000});
        if(interrupt==='stop'){
            await el('file-ts-stop').click();
            await state('idle');
        }else{
            await el('b').setInputFiles(oldB);
            await el('file-ts-panel').waitFor({state:'detached'});
        }
        await page.evaluate(()=>{window.finishRead();delete window.finishRead;});
        await page.waitForFunction(async()=>{
            for await(const name of (await navigator.storage.getDirectory()).keys())
                if(name.startsWith('studio-stage-'))return false;
            return true;
        });
        assert.equal(await el('name-b').textContent(),oldBName);
        assert.equal(await el('tape-take-b').locator('option').filter({hasText:'Encode '}).count(),0);
        if(await el('encoder-close').isVisible())await el('encoder-close').click();
        console.log('PASS delayed read',interrupt,'no version, no abandoned file');
        await enter();
    }
    await start(true);
    await state('ready');
    if(refusal){
        assert.match(await el('file-ts-status').textContent(),/cannot open the TS on B.*B is unchanged.*Save TS/);
        assert.equal(await el('name-b').textContent(),oldBName);
        assert.equal(await el('tape-take-b').locator('option').filter({hasText:'Encode '}).count(),0);
        assert.deepEqual(started,[]);
        const [download]=await Promise.all([page.waitForEvent('download'),el('file-ts-save').click()]);
        const path=fixture('refused.ts');
        await download.saveAs(path);
        assert(adts(movie).equals(adts(path)));
        assert(!slices(movie).equals(slices(path)));
        assert.equal(started.length,1);
        const [chooser]=await Promise.all([page.waitForEvent('filechooser'),el('file-ts-compare').click()]);
        await chooser.setFiles(path);
        await el('file-ts-status').filter({hasText:'All bytes are identical'}).waitFor();
        assert.equal(await el('name-b').textContent(),oldBName);
        page.once('dialog',d=>d.accept());
        await el('encoder-close').click();
        await page.waitForFunction(async()=>{
            for await(const key of (await navigator.storage.getDirectory()).keys())
                if(key.startsWith('studio-stage-'))return false;
            return true;
        });
        console.log('PASS receiver refusal left B intact. One explicit Save TS, verified bytes and cleanup');
        return;
    }
    assert.deepEqual(await stages(),[]);
    const retained=fixture('retained.ts');
    const raw=await readReceiver();
    assert.deepEqual(started,[]);
    if(process.argv.includes('--hls')){
        const zip=fixture('retained.zip');
        const [download]=await Promise.all([page.waitForEvent('download'),el('file-ts-hls').click()]);
        await download.saveAs(zip);
        await state('ready');
        assert.equal(started.length,1);
        writeFileSync(retained,raw,{flag:'wx'});
        execFileSync('python3',['-IB','-c',[
            'from pathlib import Path',
            'from sys import argv',
            'from zipfile import ZipFile',
            'with ZipFile(argv[1]) as z:',
            '    lines = z.read("index.m3u8").decode().splitlines()',
            '    parts = [s for s in lines if s and not s.startswith("#")]',
            '    assert lines[-1] == "#EXT-X-ENDLIST" and len(parts) == 2',
            '    assert b"".join(z.read(s) for s in parts) == Path(argv[2]).read_bytes()'
        ].join('\n'),zip,retained]);
        page.once('dialog',d=>d.accept());
        await el('encoder-close').click();
        await selected(firstLabel);
        await page.waitForFunction(async()=>{
            for await(const key of (await navigator.storage.getDirectory()).keys())
                if(key.startsWith('studio-'))return false;
            return true;
        });
        assert(raw.equals(await readReceiver()));
        console.log('PASS two HLS segments identical to retained TS and all temporary output released');
        return;
    }
    await el('encoder-close').click();
    await selected(firstLabel);
    assert.deepEqual(await stages(),[]);
    assert(raw.equals(await readReceiver()));
    writeFileSync(retained,raw,{flag:'wx'});
    assert(!slices(movie).equals(slices(retained)));
    assert(adts(movie).equals(adts(retained)));
    const info=JSON.parse(execFileSync('ffprobe',['-v','error','-count_frames','-show_programs','-of','json',retained]));
    const [program]=info.programs;
    assert.equal(program.program_id,101);
    assert.deepEqual(program.streams.map(s=>[s.id,s.codec_name]),[['0x100','h264'],['0x101','aac']]);
    assert.equal(program.streams[0].nb_read_frames,'120');
    console.log('PASS first TS held after close',raw.length,'bytes, 120 H.264 pictures, unchanged AAC');
    if(same){
        // The completed TS is reviewable. Full file accepts MP4/MOV only.
        await el('encoder-open-b').click();
        await el('encoder-from').selectOption('b');
        assert(await el('file-ts-open').isHidden());
        await el('encoder-close').click();
        await el('tape-take-b').selectOption(String(oldId));
        await selected(oldBName);
        console.log('PASS full file hidden on TS input, original MOV recalled on B');
    }
    await enter();
    await start(false);
    await state('review');
    await selected(same?oldBName:firstLabel);
    assert.deepEqual(await stages(),[]);
    console.log('PASS rejected replacement preserves B and the earlier version');
    await el('file-ts-gop').selectOption('1');
    await state('review');
    assert(!await el('file-ts-load-b').isChecked());
    assert.equal(await el('file-ts-gop').inputValue(),'1');
    await start(true);
    await state('ready');
    await el('encoder-close').click();
    await selected(secondLabel);
    assert.deepEqual(await stages(),[]);
    const second=fixture('second.ts');
    const secondBytes=await readReceiver();
    writeFileSync(second,secondBytes,{flag:'wx'});
    assert(!secondBytes.equals(raw));
    assert(adts(movie).equals(adts(second)));
    const keyPictures=file=>JSON.parse(execFileSync('ffprobe',['-v','error','-select_streams','v:0','-show_frames',
        '-show_entries','frame=key_frame','-of','json',file])).frames.flatMap((f,i)=>f.key_frame?[i]:[]);
    assert.deepEqual(keyPictures(retained),[0,60]);
    assert.deepEqual(keyPictures(second),[0,30,60,90]);
    console.log('PASS second TS',secondBytes.length,'bytes, unchanged AAC, keyframes [0,60] vs [0,30,60,90]');
    await el('tape-take-b').selectOption(String(oldId));
    await selected(oldBName);
    await el('tape-take-b').selectOption(String(firstId));
    await selected(firstLabel);
    assert.equal(await el('ts-video-b').inputValue(),'101:256');
    assert.deepEqual(await stages(),[]);
    assert(raw.equals(await readReceiver()));
    assert.deepEqual(started,[]);
    await el('show-tapes').click();
    const title='Two managed transport versions';
    const saved=el('local-tapes').locator('article').filter({hasText:title});
    await el('tape-title').fill(title);
    await el('save-tape').click();
    await saved.waitFor({timeout:15000});
    await el('tape-members').locator('li').filter({hasText:secondLabel}).getByRole('button',{name:'Remove'}).click();
    await el('close-tapes').click();
    assert.deepEqual(await stages(),[]);
    assert.equal(await el('tape-take-b').locator('option').filter({hasText:secondLabel}).count(),0);
    await selected(firstLabel);
    console.log('PASS removing the later same-name version kept only the earlier file');
    // A real navigation used to leave an abandoned TS stage.
    await page.reload();
    assert.deepEqual(await stages(),[]);
    await el('options-open').click();
    for(const id of ['auto-preview','auto-vmaf','auto-audio','auto-mux','auto-ai'])await el(id).uncheck();
    await el('options-close').click();
    console.log('PASS two variations, old B recall, program 101, zero downloads, no stage after reload');
    await el('show-tapes').click();
    page.once('dialog',d=>{console.log('Restore confirmation',d.message());return d.dismiss();});
    await saved.getByRole('button',{name:'Load',exact:true}).click();
    try{await el('tape-window').waitFor({state:'hidden',timeout:5000});}
    catch(error){console.error('Restore:',await el('tape-message').textContent());throw error;}
    await selected(firstLabel);
    await el('tape-take-b').selectOption(String(secondId));
    await selected(secondLabel);
    assert.equal(await el('ts-video-b').inputValue(),'101:256');
    assert.deepEqual(await stages(),[]);
    assert.deepEqual(started,[]);
    console.log('PASS saved tape reopened both versions after removing all original stages');
},'empty',null,null,resolve(writer));
