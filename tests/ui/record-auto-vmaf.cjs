// SPDX-License-Identifier: LGPL-2.1-or-later
// Exercise actual REC and automatic score scheduling with generated clips.
// Stub the preview and scorer in this tab. No measurements or timing sleeps.
const assert=require('node:assert/strict');
const {quick}=require('./encoder-panels.cjs');
const {readFileSync}=require('node:fs');
const {join}=require('node:path');
require('./local-player.cjs')(async(page,fixture)=>{
    const q=id=>page.locator('#'+id);
    const player=readFileSync(join(__dirname,'../../lab/videobench/bench.js'),'utf8');
    const start='let measured=null;';
    assert.equal(player.split(start).length,2);
    const script=(name,body)=>page.route(new URL(name,page.url()).href+'?*',
        route=>route.fulfill({contentType:'text/javascript',body}));
    // Keep the normal analysis setup and hand off directly to the extra passes.
    await script('bench.js',player.replace(start,`
        task=null;
        result={sequences:[[],[]],pairs:[]};
        sync();
        const finished=afterMeasurement(result,inspect);
        (window.runs??=[]).push(finished);
        return finished;
        ${start}`));
    await script('quick-score.js',`
        window.jobs=[];
        export async function scoreBrowser(pair,signal,progress) {
            const neg=81+jobs.length;
            progress('Scoring pair 1 of 1');
            await new Promise(finish=>jobs.push({pair,signal,finish}));
            const source_sha256=await Promise.all(pair.map(async file=>{
                const hash=await crypto.subtle.digest('SHA-256',await file.arrayBuffer());
                return Array.from(new Uint8Array(hash),v=>v.toString(16).padStart(2,'0')).join('');
            }));
            const metrics={neg,vmaf:neg,v1:80,legacy:83,cambi:1,cambi_source:.5,
                cambi_full_reference:.5,psnr_y:49,psnr_cb:48,psnr_cr:47,float_ssim:.97};
            return JSON.stringify({source_sha256,models:{neg:'vmaf_v0.6.1neg',v1:'vmaf_v1.0.16_3d0h',legacy:'vmaf_v0.6.1'},
                alignment:{reference_count:1,candidate_count:1,pairs:[[0,0,0]]},
                frames:[{frameNum:0,metrics}],vmaf_alias:'neg'});
        }`);
    await page.reload();
    await q('options-open').click();
    assert(!await q('auto-vmaf').isChecked());
    await q('auto-audio').uncheck();
    await q('options-close').click();
    await q('encoder-open').click();
    await q('a').setInputFiles(fixture('a.mp4'));
    async function record(source,profile,expected) {
        if (!await q('encoder-view').isVisible()) await q('encoder-open').click();
        await quick(page);
        await q('encoder-from').selectOption(source);
        await q('encoder-view').getByRole('button',{name:profile}).click();
        await q('encoder-preflight[data-state=ready]').waitFor();
        if (source==='b') page.once('dialog',d=>d.accept());
        await q('encoder-run').click();
        await q('record-return').waitFor({timeout:30000});
        assert.equal(await q('auto-vmaf').isChecked(),!!expected);
        if (expected) {
            await page.waitForFunction(n=>window.jobs?.length>=n,expected);
            assert.equal(await q('vmaf-strip').getAttribute('data-state'),'busy');
        }
        assert.equal(await q('report-quality').textContent(),'');
        await q('record-return').click();
    }
    const release=i=>page.evaluate(n=>{jobs[n].finish();return runs[n];},i);
    async function finish(i) {
        await release(i);
        await q('vmaf-strip[data-state=success]').waitFor();
        assert.equal(await q('vmaf-value').textContent(),(81+i).toFixed(2));
        assert.match(await q('report-quality').textContent(),/VMAF/);
    }
    await record('a',/Balanced/,1);
    await finish(0);
    await q('encoder-open').click();
    await quick(page);
    await q('encoder-from').selectOption('b');
    await q('encoder-preflight[data-state=ready]').waitFor();
    page.once('dialog',d=>d.dismiss());
    await q('encoder-run').click();
    assert.equal(await q('vmaf-value').textContent(),'81.00','Declining replacement keeps the score');
    assert.match(await q('report-quality').textContent(),/VMAF/);
    await q('encoder-close').click();
    await record('a',/Smaller file/,2);
    await finish(1);
    await record('b',/Balanced/,3);
    await record('b',/Smaller file/,4);
    assert(await page.evaluate(()=>jobs[2].signal.aborted));
    await finish(3);
    await release(2);
    assert.equal(await q('vmaf-value').textContent(),'84.00','Late results cannot replace the current score');
    await q('options-open').click();
    await q('auto-vmaf').uncheck();
    await q('options-close').click();
    await record('a',/Balanced/,0);
    await page.evaluate(()=>runs.at(-1));
    assert(await q('vmaf-strip').isHidden());
    assert.deepEqual(await page.evaluate(()=>[jobs.length,...[0,1].map(i=>new Set(jobs.map(j=>j.pair[i])).size)]),
        [4,1,4],'Each run needs the unchanged A and its own B');
    console.log('PASS REC A → B and B → B, fresh scores, late cancellation and opt-out');
},'video');
