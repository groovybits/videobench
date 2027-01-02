// SPDX-License-Identifier: LGPL-2.1-or-later
// Encode the selected TS picture through the player and inspect the saved MP4.
'use strict';
const assert=require('node:assert/strict');
const {execFileSync}=require('node:child_process');
const {quick}=require('./encoder-panels.cjs');

require('./local-player.cjs')(async(page,fixture)=>{
    const q=id=>page.locator('#'+id);
    const ffmpeg=(...args)=>execFileSync('ffmpeg',['-nostdin','-v','error','-n',...args],{timeout:30000});
    // Both services contain AAC. Program 1 has 48 pictures, program 2 has 47.
    ffmpeg('-i',fixture('sound-a.mp4'),'-i',fixture('sound-b.mp4'),
        '-map','0:v','-map','0:a','-map','1:v','-map','1:a','-c','copy',
        '-bsf:v','h264_metadata=colour_primaries=1:transfer_characteristics=1:matrix_coefficients=1:video_full_range_flag=0',
        '-streamid','0:257','-streamid','1:258','-streamid','2:513','-streamid','3:514',
        '-program','program_num=1:st=0:st=1','-program','program_num=2:st=2:st=3',fixture('both.ts'));
    ffmpeg('-i',fixture('both.ts'),'-map','0:p:1','-c','copy','-mpegts_service_id','1',
        '-streamid','0:257','-streamid','1:258',fixture('single.ts'));
    await q('options-open').click();
    await q('auto-preview').check();
    await q('auto-ai').uncheck();
    await q('options-close').click();

    const encoder=q('encoder-view');
    const diagnostics=()=>encoder.evaluate(dialog=>['encoder-preflight','encoder-ts-notice','encoder-status','record-handoff']
        .map(id=>dialog.querySelector('#'+id)?.textContent.trim()).filter(Boolean).join(' | '));

    async function encode(name,program,pid,frames) {
        const video=q('ts-video-a'), choice=program+':'+pid;
        await q('a').setInputFiles(fixture(name));
        await video.waitFor();
        if (name==='both.ts') {
            assert.equal(await video.inputValue(),'');
            await video.selectOption(choice);
        }
        // A selection starts asynchronous extraction. Wait for the deck to own the video.
        const title='Program '+program+' · Video PID '+pid;
        await page.waitForFunction(expected=>document.getElementById('name-a').title===expected,title);
        assert.equal(await video.inputValue(),choice);
        await q('encoder-open').click();
        await quick(page);
        await encoder.getByRole('button',{name:/^Balanced/}).click();
        assert.equal(await q('encoder-from').inputValue(),'a');
        assert.equal(await q('encoder-to').inputValue(),'b');
        assert(await q('encoder-copy-audio').isChecked());
        await q('encoder-preflight:is([data-state=ready],[data-state=blocked],[data-state=unknown])')
            .waitFor({timeout:10000}).catch(async error=>{
                throw Error(title+' preflight did not settle: '+await diagnostics(),{cause:error});
            });
        const preflight=await q('encoder-preflight').getAttribute('data-state');
        assert.equal(preflight,'ready',title+' preflight: '+await diagnostics());
        const deliver=encoder.getByRole('button',{name:/^(Encode A → B|Replace B)$/});
        assert(await deliver.isVisible() && await deliver.isEnabled(),await diagnostics());
        assert.equal(await q('encoder-from').inputValue(),'a');
        await deliver.click();
        const save=encoder.getByRole('button',{name:'Save MP4',exact:true});
        await save.waitFor({timeout:90000}).catch(async error=>{
            throw Error(title+' copy was not offered: '+await diagnostics(),{cause:error});
        });
        assert.match(await q('encoder-status').innerText(),/Copy ready in B/);
        const [download]=await Promise.all([
            page.waitForEvent('download'),save.click()
        ]);
        const {streams}=JSON.parse(execFileSync('ffprobe',['-v','error','-count_frames','-show_entries',
            'stream=codec_type,codec_name,nb_read_frames','-of','json',await download.path()],{timeout:30000}));
        assert.deepEqual(streams.map(s=>s.codec_name),['h264','aac'],title);
        assert.equal(streams[0].nb_read_frames,String(frames));
        assert(Number(streams[1].nb_read_frames)>0);
        assert((await q('encoder-status').innerText()).includes('Program '+program+' · AAC PID '+(pid+1)));
        // The download may finish while automatic A/B analysis is still
        // decoding. The deck controls intentionally stay locked until then.
        await q('record-handoff').filter({hasText:/Comparison ready in Report/}).waitFor({timeout:30000}).catch(async error=>{
            throw Error(title+' comparison did not finish: '+await diagnostics(),{cause:error});
        });
        await encoder.getByRole('button',{name:'View report',exact:true}).click();
        assert.equal(await q('name-b').textContent(),download.suggestedFilename());
        assert.equal(await q('name-a').textContent(),'TS · '+name);
        assert.equal(await q('name-a').getAttribute('title'),title);
        assert.equal(await video.inputValue(),choice);
        await q('repeat-compare:enabled').waitFor();
        console.log('PASS',name,title,'→',frames,'H.264 frames in B with original AAC, A preserved.');
    }
    await encode('both.ts',2,513,47);
    await q('clear').click();
    await encode('single.ts',1,257,48);
});
