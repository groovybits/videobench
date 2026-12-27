// SPDX-License-Identifier: LGPL-2.1-or-later
// A saved source keeps the multiplex, including the audio for the chosen service.
'use strict';
const assert=require('node:assert/strict');
const {execFileSync}=require('node:child_process');

require('./local-player.cjs')(async(page,fixture)=>{
    const q=id=>page.locator('#'+id);
    const title='Two local services';
    const row=q('local-tapes').locator('article').filter({hasText:title});
    // Program 1 has 48 pictures and AAC PID 258. Program 2 has 47 and AAC PID 514.
    execFileSync('ffmpeg',['-nostdin','-v','error','-n',
        '-i',fixture('sound-a.mp4'),'-i',fixture('sound-b.mp4'),
        '-map','0:v','-map','0:a','-map','1:v','-map','1:a','-c','copy',
        '-bsf:v','h264_metadata=colour_primaries=1:transfer_characteristics=1:matrix_coefficients=1:video_full_range_flag=0',
        '-streamid','0:257','-streamid','1:258','-streamid','2:513','-streamid','3:514',
        '-program','program_num=1:st=0:st=1','-program','program_num=2:st=2:st=3',
        fixture('both.ts')],{timeout:30000});

    async function manual(reopen=false) {
        await q('options-open').click();
        // Record an explicit opt-out before the TS defaults can switch on.
        await q('auto-vmaf').check();
        for (const id of ['auto-vmaf','auto-preview','auto-audio','auto-ai']) await q(id).uncheck();
        if (reopen) await q('auto-mux').uncheck();
        await q('options-close').click();
    }
    async function ready(side) {
        // The selector updates before the asynchronous program extraction finishes.
        await page.waitForFunction(s=>document.getElementById('ts-video-'+s).value==='2:513' &&
            document.getElementById('name-'+s).title==='Program 2 · Video PID 513',side,{timeout:15000});
        const values=await q('ts-video-'+side).evaluate(el=>Array.from(el.options,o=>o.value));
        assert(values.includes('1:257'),'Deck '+side+' must still offer the other service');
    }
    async function encode(from,to) {
        await q('encoder-open').click();
        await q('encoder-from').selectOption(from);
        await q('encoder-to').selectOption(to);
        await q('encoder-preflight[data-state=ready]').waitFor();
        await q('encoder-run').click();
        await q('encoder-stop').waitFor({state:'hidden',timeout:90000});
        const status=await q('encoder-status').innerText();
        assert(status.includes('Copy ready in '+to.toUpperCase()),status);
        assert(status.includes('Program 2 · AAC PID 514'),status);
        const [copy]=await Promise.all([page.waitForEvent('download'),
            q('encoder-view').getByRole('button',{name:'Save MP4',exact:true}).click()]);
        const {streams}=JSON.parse(execFileSync('ffprobe',['-v','error','-count_frames',
            '-show_entries','stream=codec_name,nb_read_frames','-of','json',await copy.path()],{timeout:30000}));
        assert.deepEqual(streams.map(s=>s.codec_name),['h264','aac']);
        assert.equal(streams[0].nb_read_frames,'47');
        assert(Number(streams[1].nb_read_frames)>0);
        await q('encoder-close').click();
        return copy.suggestedFilename();
    }

    await manual();
    await q('a').setInputFiles(fixture('both.ts'));
    await q('ts-video-a').selectOption('2:513');
    await ready('a');
    const output=await encode('a','b');
    await q('show-tapes').click();
    await q('tape-title').fill(title);
    await q('save-tape').click();
    await row.waitFor({timeout:15000});
    assert.match(await row.innerText(),/Program 2 · Video PID 513 · Original recording/);
    await page.reload();
    await manual(true);
    await q('show-tapes').click();
    await row.getByRole('button',{name:'Load',exact:true}).click();
    await q('tape-window').waitFor({state:'hidden'});
    await ready('a');
    assert.equal(await q('name-b').textContent(),output);

    const takes=page.locator('select#tape-take-b');
    await takes.waitFor();
    const source=takes.locator('option').filter({hasText:/Source.*\D2\D.*513\b/i});
    assert.equal(await source.count(),1,'B should offer the saved source with its program and PID');
    const id=await source.getAttribute('value');
    assert(id);
    assert.equal(await page.locator('select#tape-take-a').inputValue(),id);
    assert.notEqual(await takes.inputValue(),id);
    await takes.selectOption(id);
    await ready('b');
    await ready('a');
    // A video-only remux cannot supply the selected program's AAC on this second pass.
    await encode('b','a');
    console.log('PASS saved multiplex, original program restored on A and B, AAC retained in both directions');
});
