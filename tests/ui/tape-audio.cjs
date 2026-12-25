// SPDX-License-Identifier: LGPL-2.1-or-later
// No gestures after selecting the files until automatic audio either succeeds
// or asks for activation. Verify the actual charts survive a new page.
const assert=require('node:assert/strict');
const fs=require('node:fs');
require('./local-player.cjs')(async(page,file)=>{
    const q=id=>page.locator('#'+id);
    const report=q('report-sound');
    const choose=async()=>{
        for(const side of ['a','b']) await q(side).setInputFiles(file('sound-'+side+'.mp4'));
    };
    const finish=async afterTap=>{
        try {
            await report.filter({hasText:/Tap to measure audio|Audio measured · A \+ B/}).waitFor({state:'attached',timeout:20000});
        } catch (e) {
            console.error(await report.textContent(),await q('audio-panel').textContent());
            throw e;
        }
        if ((await report.textContent()).startsWith('Tap')) {
            await report.getByRole('button').click();
            await afterTap?.();
            await report.filter({hasText:'Audio measured · A + B'}).waitFor({state:'attached',timeout:12000});
            return 'tap';
        }
        return 'automatic';
    };
    await choose();
    console.log('PASS Analyze on load, audio via '+await finish());
    assert(Number(await q('count').textContent())>0);
    await q('show-tapes').click();
    await q('tape-title').fill('Paired sound');
    await q('save-tape').click();
    const row=q('local-tapes').locator('article').filter({hasText:'Paired sound'});
    const [job]=await Promise.all([page.waitForEvent('download'),row.getByRole('button',{name:/Tape.json/}).click()]);
    await job.saveAs(file('Tape.json'));
    const {settings}=JSON.parse(fs.readFileSync(file('Tape.json')));
    assert.equal(settings.audio.decks.length,2);
    for(const d of settings.audio.decks) {
        assert.deepEqual(Object.keys(d).sort(),['binFrames','channels','frames','sampleRate']);
        assert(d.frames>0 && d.channels[0].length<=160 && d.channels[0].some(b=>b[2]>0));
    }
    await page.reload();
    await q('show-tapes').click();
    await row.getByRole('button',{name:'Load',exact:true}).click();
    const saved=q('tape-review').locator('.saved-audio');
    await saved.waitFor();
    assert.equal(await saved.locator('canvas.saved-wave').count(),2);
    assert.equal(await saved.locator('canvas.saved-drift').count(),Number(settings.audio.driftUs.length>0));
    assert(await q('tape-review').evaluate(el=>el.scrollWidth<=el.clientWidth+1));
    assert.equal(await report.textContent(),'','Saved graphs must not claim a new scan');
    console.log('PASS A + B charts and portable audio after reload');
    await page.reload();
    // Set TAPEDECK to exercise the same measurement through the Rust
    // library and load an explicit revision, independently of browser storage.
    if (process.env.TAPEDECK) {
        const {execFileSync}=require('node:child_process');
        const cli=(cmd,...args)=>JSON.parse(execFileSync(process.env.TAPEDECK,[cmd,file('library'),...args]));
        const tape=cli('add','Audio test',file('sound-a.mp4'),file('sound-b.mp4'));
        cli('open',tape.id,'VB01',file('pair'));
        fs.copyFileSync(file('Tape.json'),file('pair/Tape.json'));
        const savedTape=cli('record',tape.id,'VB01',file('pair'));
        const [review]=cli('reviews',savedTape.id,'VB01');
        cli('open',savedTape.id,'VB01',file('recorded'),'--review',review.review_id);
        const opened=JSON.parse(fs.readFileSync(file('recorded/Tape.json')));
        assert.deepEqual(opened.settings.audio,settings.audio);
        await q('show-tapes').click();
        await q('library-files').setInputFiles(['A.mp4','B.mp4','Tape.json','Review.json'].map(n=>file('recorded/'+n)));
        await saved.waitFor();
        assert.equal(await saved.locator('canvas.saved-wave').count(),2);
        console.log('PASS browser → TapeDeck CLI → selected review → both saved audio charts');
        await page.reload();
    }
    // Exercise an indefinitely suspended context even if local autoplay
    // policy would allow it. Every subsequent context measures real media.
    await page.evaluate(()=>{
        window.AudioContext=new Proxy(window.AudioContext,{
            construct(Target,args) {
                window.AudioContext=Target;
                const ctx=new Target(...args);
                Object.defineProperty(ctx,'state',{value:'suspended'});
                ctx.resume=()=>new Promise(()=>{});
                return ctx;
            }
        });
    });
    let scores=0;
    page.on('worker',worker=>{if (worker.url().includes('quality-worker.js')) scores++;});
    await choose();
    // These fixtures lack color tags. Explicitly allow the SDR assumption.
    await q('vmaf-assume').evaluate(el=>el.click());
    assert.equal(await finish(async()=>{
        await report.filter({hasText:'Measuring audio · A'}).waitFor();
        await q('options-open').click();
        const automatic=q('auto-vmaf');
        assert(!await automatic.isChecked());
        assert.equal(scores,0);
        const started=page.waitForEvent('worker',w=>w.url().includes('quality-worker.js'));
        await Promise.all([started,automatic.check()]);
        await q('options-close').click();
        assert.match(await report.textContent(),/Measuring audio · [AB]/);
        assert.equal(await q('vmaf-strip').getAttribute('data-state'),'busy');
        // Cancelling the score must survive another opt-in on this same
        // comparison, including the end of the resumed audio pass.
        await q('vmaf-cancel').click();
        await q('options-open').click();
        await automatic.uncheck();
        await automatic.check();
        await q('options-close').click();
        assert.match(await report.textContent(),/Measuring audio · [AB]/);
    }),'tap');
    assert.equal(scores,1);
    assert.equal(await q('vmaf-phase').textContent(),'Cancelled');
    assert.equal(await q('report-quality').textContent(),'');
    console.log('PASS tap resumes both audio scans, late VMAF opt-in starts once and cancellation sticks.');
});
