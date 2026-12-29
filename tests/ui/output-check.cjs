// SPDX-License-Identifier: LGPL-2.1-or-later
// Verify the actual bytes before a deck change, including an edit-list fault
// that preserves sample count, sample rate and media duration.
const assert=require('node:assert/strict');
const {execFileSync}=require('node:child_process');
const {writeFileSync}=require('node:fs');
require('./local-player.cjs')(async(page,fixture)=>{
    const q=id=>page.locator('#'+id), check=q('encoder-view').locator('.encoder-check');
    const encode=q('delivery-to-b'), result=q('delivery-feedback');
    const captioned=(name,start)=>{
        const srt=fixture(name+'.srt'), movie=fixture(name+'.mp4');
        writeFileSync(srt,'1\n00:00:00,'+start+' --> 00:00:01,500\nExample\n',{flag:'wx'});
        execFileSync('ffmpeg',['-nostdin','-v','error','-n','-i',fixture('sound-a.mp4'),'-i',srt,
            '-map','0:v','-map','0:a','-map','1:s','-c','copy','-c:s','mov_text',movie]);
        return movie;
    };
    const source=captioned('original','200'), delayed=captioned('delayed','400');
    await q('options-open').click();
    await q('auto-preview').uncheck();
    await q('options-close').click();
    await q('a').setInputFiles(source);
    await q('b').setInputFiles(fixture('b.mp4'));
    await q('encoder-open').click();
    await require('./encoder-panels.cjs').advanced(page);
    await q('out-size').selectOption('640x360');
    await q('out-bitrate').fill('1500');
    async function finish(expected) {
        await result.filter({hasText:expected}).waitFor({timeout:30000}).catch(async e=>{
            throw Error((await result.textContent())+' '+e.message);
        });
    }
    await page.evaluate(()=>{
        const File=window.File;
        window.File=new Proxy(File,{construct(target,args) {
            if (args[1].startsWith('VideoBench-')) {
                window.File=File;
                const movie=args[0].at(-1), view=new DataView(movie.buffer,movie.byteOffset,movie.byteLength);
                const pos=new TextDecoder('latin1').decode(movie).indexOf('elst');
                if (pos<0 || view.getUint32(pos+8)!==1) throw Error('Expected one AAC edit');
                view.setUint32(pos+16,view.getUint32(pos+16)+1);
            }
            return Reflect.construct(target,args);
        }});
    });
    await encode.click();
    await finish(/AAC timing differs.*Both decks are unchanged/);
    assert.equal(await q('name-b').textContent(),'b.mp4');
    assert(await check.isHidden());
    await encode.click();
    await finish(/Ready in B/);
    const rows=await check.innerText();
    assert.match(rows,/Check captions/);
    assert.match(rows,/No text track · Embedded timing unverified/);
    assert.match(rows,/24\.000 fps average/);
    assert.match(rows,/packet times and edits match · 0\.00–2000\.00 ms/);
    const [download]=await Promise.all([page.waitForEvent('download'),
        q('encoder-view').getByRole('button',{name:'Save MP4',exact:true}).click()]);
    const rate=Number(execFileSync('ffprobe',['-v','error','-select_streams','v:0',
        '-show_entries','stream=bit_rate','-of','csv=p=0',await download.path()]));
    assert(rows.includes((rate/1000).toFixed(1)+' kb/s video average'),rows);
    assert(rows.includes((100*(rate/1500000-1)).toFixed(1)+'% vs target'),rows);
    for (const file of [source,delayed]) {
        await q('delivery-output-file').setInputFiles(file);
        await finish(file===source?/Ready in B · original/:/Ready in B · delayed/);
        const text=await check.textContent();
        assert.match(text,file===source?/Times match A/:/Times differ from A/);
        assert.match(text,/Start 0\.00 ms, end 0\.00 ms vs A/);
        assert.equal(await check.locator('.check-warning').count(),file===source?0:1);
    }
    // A deliberate import can differ from the controls. Keep the measured
    // values visible and separate from unverified external settings.
    await q('out-size').selectOption('1280x720');
    await q('out-fps').selectOption('25');
    await q('delivery-output-file').setInputFiles(source);
    await finish(/Ready in B · original/);
    const mismatch=await check.innerText();
    assert.match(mismatch,/1280 × 720/);
    assert.match(mismatch,/640 × 360 · Differs/);
    assert.match(mismatch,/25\.000 fps/);
    assert.match(mismatch,/24\.000 fps average/);
    assert.match(mismatch,/External file · Unverified/);
    assert.equal(await check.locator('.check-warning').count(),2);
    console.log('PASS shifted AAC edit preserves B, video rate matches FFprobe, size, fps and text changes detected');
});
