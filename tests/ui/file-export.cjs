// node tests/ui/file-export.cjs /path/to/pump.wasm
// Requires Chrome with WebCodecs and local file storage. Only generated media.
'use strict';
const assert=require('node:assert/strict');
const {execFileSync}=require('node:child_process');
const {readFileSync}=require('node:fs');
const {resolve}=require('node:path');
const writer=process.argv[2];
assert(writer,'Supply the verified full-file writer module');
const ff=(...args)=>execFileSync('ffmpeg',['-v','error','-xerror','-nostdin','-n',...args],
    {timeout:30000,maxBuffer:4*1024*1024});
const adts=f=>ff('-i',f,'-map','0:a:0','-c','copy','-f','adts','pipe:1');
const slices=f=>ff('-i',f,'-map','0:v:0','-c','copy',
    '-bsf:v','h264_mp4toannexb,filter_units=pass_types=1-5','-f','h264','pipe:1');

require('./local-player.cjs')(async(page,fixture)=>{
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
    await el('a').setInputFiles(other);
    await el('b').setInputFiles(movie);
    await el('start-a').fill('0.625');
    await el('start-a').press('Tab');
    const intact=async()=>{
        assert.equal(await el('name-a').textContent(),'other.mp4');
        assert.equal(await el('name-b').textContent(),'upright.mov');
        assert.equal(await el('start-a').inputValue(),'0.625');
        assert.deepEqual(readFileSync(movie),original);
    };
    const enter=async key=>{
        await el(key).click();
        if(key==='encoder-open-b') await el('encoder-from').selectOption('b');
        await el('file-ts-open').click();
    };
    const state=async wanted=>{
        await page.waitForFunction(want=>[want,'idle','error'].includes(document.getElementById('file-ts-panel')?.dataset.phase),
            wanted,{timeout:60000});
        assert.equal(await el('file-ts-panel').getAttribute('data-phase'),wanted,await el('file-ts-status').textContent());
    };
    await enter('encoder-open');
    await state('idle');
    assert.match(await el('file-ts-status').textContent(),/1920 × 1080/);
    assert(!await el('file-ts-confirm').isVisible());
    await el('file-ts-back').click();
    await el('encoder-close').click();
    await intact();
    await enter('encoder-open-b');
    await state('review');
    assert.match(await el('file-ts-name').textContent(),/^B · upright\.mov/);
    assert.match(await el('file-ts-notice').textContent(),/captions/);
    assert.match(await el('file-ts-notice').textContent(),/trims/);
    await el('file-ts-confirm').click();
    await state('ready');
    assert.deepEqual(started,[]);
    await intact();
    const save=async(id,out)=>{
        const [download]=await Promise.all([page.waitForEvent('download',{timeout:30000}),el(id).click()]);
        await download.saveAs(out);
        await state('ready');
    };
    const file=fixture('export.ts'),zip=fixture('export.zip');
    await save('file-ts-save',file);
    const [input]=await Promise.all([page.waitForEvent('filechooser'),el('file-ts-compare').click()]);
    await input.setFiles(file);
    await el('file-ts-status').filter({hasText:'All bytes are identical'}).waitFor();
    await save('file-ts-hls',zip);
    assert.equal(started.length,2);
    assert(!slices(movie).equals(slices(file)));
    assert(adts(movie).equals(adts(file)));
    const raw=ff('-i',file,'-frames:v','1','-pix_fmt','yuv420p','-f','rawvideo','pipe:1');
    assert.equal(raw.length,1920*1080*3/2);
    const y=(x,r)=>raw[r*1920+x];
    assert(y(100,540)<20 && y(1800,540)<20 && y(746,90)>175 && y(1174,90)<160);
    const span=(n,p)=>Array.from({length:n},(_,i)=>p(i)).filter(v=>v>175).length;
    assert(Math.abs(span(1920,x=>y(x,540))-180)<=2 && Math.abs(span(1080,r=>y(960,r))-180)<=2);
    execFileSync('python3',['-IB','-c',[
        'from pathlib import Path',
        'from sys import argv',
        'from zipfile import ZipFile',
        'with ZipFile(argv[1]) as z:',
        '    lines = z.read("index.m3u8").decode().splitlines()',
        '    parts = [s for s in lines if s and not s.startswith("#")]',
        '    assert lines[-1] == "#EXT-X-ENDLIST" and len(parts) == 2',
        '    assert z.namelist() == ["index.m3u8", *parts]',
        '    assert b"".join(z.read(s) for s in parts) == Path(argv[2]).read_bytes()'
    ].join('\n'),zip,file]);
    page.once('dialog',d=>d.type()==='confirm'&&d.message().includes('Discard it now')?d.accept():d.dismiss());
    await el('file-ts-back').click();
    await page.waitForSelector('#file-ts-panel',{state:'detached'});
    await page.waitForFunction(async()=>{
        for await(const key of (await navigator.storage.getDirectory()).keys())
            if(key.startsWith('studio-'))return false;
        return true;
    });
    await intact();
    console.log('PASS size refusal, ENC B, portrait framing, AAC, TS readback, two HLS parts, decks and cleanup');
},'empty',null,null,resolve(writer));
