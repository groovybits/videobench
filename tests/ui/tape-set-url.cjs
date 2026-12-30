// SPDX-License-Identifier: LGPL-2.1-or-later
// The browser harness intercepts every request. Generate only the two
// inputs needed here, with no example analysis on startup.
'use strict';
const assert=require('node:assert/strict');
const {execFileSync}=require('node:child_process');
const {createHash}=require('node:crypto');
const {readFileSync}=require('node:fs');
const {dirname}=require('node:path');

require('./browser.cjs')(async({p,click,text,done,fixture,media,requests})=>{
    const clip='sound-a.mp4', playlist='sample.m3u8', title='Kept download';
    const ffmpeg=(...args)=>execFileSync('ffmpeg',['-nostdin','-v','error','-n',...args],
        {cwd:dirname(fixture(clip)),timeout:30000});
    ffmpeg('-f','lavfi','-i','testsrc2=size=320x192:rate=24:duration=2',
        '-an','-c:v','libx264','-threads','2','-pix_fmt','yuv420p',clip);
    ffmpeg('-i',clip,'-c','copy','-f','hls','-hls_segment_type','fmp4',
        '-hls_time','2','-hls_list_size','0',playlist);
    const q=id=>p.locator('#'+id);
    const keep=q('keep-take-a'), a=q('tape-take-a'), b=q('tape-take-b');
    const saved=q('local-tapes').locator('article').filter({hasText:title});
    async function manual() {
        await click('options-open');
        for (const id of ['auto-preview','auto-vmaf','auto-audio','auto-mux','auto-ai']) {
            await q(id).uncheck();
            // Persist the opt-out even for a default-off checkbox.
            await q(id).dispatchEvent('change');
        }
        await click('options-close');
        for (const id of ['external-images','tape-notes']) {
            await q(id).evaluate(box=>{box.checked=false;});
            assert(!await q(id).isChecked());
        }
    }
    async function load(name) {
        await q('feed-a').locator('summary').click();
        await q('url-a').fill(media+name);
        await click('load-a');
        await done();
        assert.equal(await q('url-a').inputValue(),'');
    }
    async function confirmRecording(accept) {
        const [dialog]=await Promise.all([p.waitForEvent('dialog').then(async d=>{
            if (accept) await d.accept();
            else await d.dismiss();
            return d;
        }),keep.click()]);
        assert.equal(dialog.type(),'confirm');
        assert.match(dialog.message(),/permission|record/i);
        assert.deepEqual(requests,[clip]);
    }
    let writes=0;
    p.on('download',()=>writes++);
    const inspect=async(side,allowed,reason)=>{
        await q('format-'+side).filter({hasText:'H.264'}).click();
        const download=q('stream-download');
        await q('format-view[open]').waitFor();
        const note=await q('stream-download-note').innerText();
        console.log('URL',side,await download.isEnabled(),note);
        assert.equal(await download.isEnabled(),allowed);
        if(reason)assert.match(note,reason);
        if(allowed){
            const [saved]=await Promise.all([p.waitForEvent('download'),download.click()]);
            assert.equal(saved.suggestedFilename(),'HTTPS-clip.mp4');
            assert(readFileSync(await saved.path()).equals(readFileSync(fixture(clip))));
        }
        await click('format-close');
    };
    await manual();
    await load(clip);
    assert.deepEqual(requests,[clip]);
    assert.equal(await q('name-a').textContent(),'HTTPS-clip.mp4');
    assert.equal(await keep.textContent(),'Record clip');
    assert(await a.isHidden() && await b.isHidden());
    await inspect('a',false,/Record clip/);
    await confirmRecording(false);
    await inspect('a',false,/Record clip/);
    assert.equal(writes,0);
    assert(await keep.isVisible() && await a.isHidden() && await b.isHidden());
    await click('show-tapes');
    assert(await q('save-tape').isDisabled(),'A cancelled preview cannot be archived');
    await click('close-tapes');
    await confirmRecording(true);
    await inspect('a',true);
    assert(await keep.isHidden());
    const id=await a.inputValue();
    assert.match(id,/^[1-9]\d*$/);
    assert.equal(await b.inputValue(),'');
    assert.equal(await b.locator('option').filter({hasText:/Source.*HTTPS-clip\.mp4/}).count(),1);
    await b.selectOption(id);
    assert.equal(await q('name-b').textContent(),'HTTPS-clip.mp4');
    await click('show-tapes');
    assert.equal(await q('tape-members').locator('li').count(),1);
    assert(!await q('tape-notes').isChecked());
    await q('tape-title').fill(title);
    await click('save-tape');
    await saved.waitFor({timeout:15000});
    assert.deepEqual(requests,[clip]);

    await saved.locator('canvas').scrollIntoViewIfNeeded();
    await saved.locator('canvas[data-ready="true"]').waitFor();
    await p.reload();
    await done();
    await manual();
    await click('show-tapes');
    await saved.locator('canvas').scrollIntoViewIfNeeded();
    await saved.locator('canvas[data-ready="true"]').waitFor();
    await saved.getByRole('button',{name:'Load',exact:true}).click();
    await q('tape-window').waitFor({state:'hidden'});
    assert.equal(await a.inputValue(),id);
    assert.equal(await b.inputValue(),id);
    const recording=await p.evaluate(async()=>{
        const {tapeTransaction,loadTapeMedia}=await import('./result-store.js');
        const cards=await tapeTransaction('readonly',store=>store.getAll());
        const {a,b}=await loadTapeMedia(cards[0].id);
        const files=await Promise.all([a,b].map(async file=>{
            const hash=await crypto.subtle.digest('SHA-256',await file.arrayBuffer());
            return [file.name,Array.from(new Uint8Array(hash))];
        }));
        return {metadata:JSON.stringify(cards),files};
    });
    assert.doesNotMatch(recording.metadata,/clips\.example\.org|sound-a\.mp4/i);
    const expected=['HTTPS-clip.mp4',Array.from(createHash('sha256').update(readFileSync(fixture(clip))).digest())];
    assert.deepEqual(recording.files,[expected,expected]);
    assert.deepEqual(requests,[clip],'Reopening should use only the local copy');

    // Loading a single HLS fragment on A must leave the working tape alone.
    await load(playlist);
    assert.equal(await q('name-a').textContent(),'HLS-segment.mp4');
    assert(await keep.isHidden());
    await inspect('a',false,/playlist preview/i);
    await inspect('b',true);
    assert.equal(writes,2);
    assert.equal(await a.inputValue(),'');
    assert.equal(await b.inputValue(),id);
    await click('show-tapes');
    assert.equal(await q('tape-members').locator('li').count(),1);
    assert(await q('save-tape').isDisabled());
    assert.deepEqual(requests,[clip,playlist,'init.mp4','sample0.m4s']);
    assert.equal(await text('count'),'');
    console.log('PASS consent, one direct download, shared offline source, URL-free archive and preview-only HLS');
},{reels:true});
