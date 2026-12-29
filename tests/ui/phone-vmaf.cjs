// SPDX-License-Identifier: LGPL-2.1-or-later
// Generated phone-like recordings only. No camera roll, uploads or devices.
'use strict';
const assert=require('node:assert/strict');
const {execFileSync}=require('node:child_process');
const {readFileSync}=require('node:fs');
const run=require('./local-player.cjs');
const ff=(...args)=>execFileSync('ffmpeg',['-nostdin','-v','error','-n','-filter_threads','1',...args],
    {timeout:90000});
process.exitCode=1;
run(async (page,fixture)=>{
    const el=name=>page.locator('#vmaf-'+name);
    await page.setViewportSize({width:390,height:844});
    const rotation=(path,angle,out)=>{
        ff('-display_rotation',String(angle),'-i',path,'-map','0:v:0','-c','copy',fixture(out));
        return fixture(out);
    };
    function movie(name,size,count,hlg=false) {
        const path=fixture(name);
        const color=hlg?'colorspace=bt2020nc:color_primaries=bt2020:color_trc=arib-std-b67':
            'colorspace=bt709:color_primaries=bt709:color_trc=bt709';
        ff('-f','lavfi','-i','testsrc2=s='+size+':r=24,format='+(hlg?'yuv420p10le':'yuv420p'),
           '-vf','setparams=range=tv:'+color,'-frames:v',String(count),'-threads','2',
           '-preset','ultrafast','-crf','14',...(hlg?['-c:v','libx265','-tag:v','hvc1',
             '-x265-params','pools=none:frame-threads=1:log-level=error']:['-c:v','libx264']),path);
        return path;
    }
    async function score(a,b,{target,rotations,count,hlg=false,reject}) {
        await page.locator('#a').setInputFiles(a);
        await page.locator('#b').setInputFiles(b);
        await el('open').click();
        await el('run').click();
        await page.locator('#vmaf-feedback:is([data-state=success],[data-state=error])').waitFor({timeout:230000});
        const status=await el('state').innerText();
        if(reject) {
            assert.match(status,reject);
            assert(await el('readings').isHidden());
            console.log('PASS expected refusal',status);
            await el('close').click();
            return;
        }
        assert.match(status,/Both file digests match/);
        const [file]=await Promise.all([page.waitForEvent('download'),el('json').click()]);
        const report=JSON.parse(readFileSync(await file.path(),'utf8'));
        const {working,alignment,frames}=report;
        assert.deepEqual(working.target,target);
        assert.deepEqual(working.rotation,rotations);
        assert.equal(working.diagnostic,hlg?'hlg-code-values':undefined);
        assert.equal(report.source_sha256[0]===report.source_sha256[1],a===b);
        assert.deepEqual([alignment.reference_count,alignment.candidate_count],[count,count]);
        assert.equal(frames.length,alignment.pairs.length);
        assert(frames.length>0 && alignment.pairs.every(([i,j])=>i===j));
        assert(frames.every(f=>Number.isFinite(f.metrics.neg) && f.metrics.float_ssim>.999));
        assert(await el('view').evaluate(node=>node.scrollWidth<=node.clientWidth+1),'VMAF modal overflows');
        console.log('PASS',rotations.join('/'),working.sources.map(s=>s.join('×')).join(' vs '),
          target.join('×'),frames.length+'/'+count,hlg?'HLG signal':'SDR',a===b?'same file':'distinct files');
        await el('close').click();
        return report;
    }
    await page.locator('#options-open').click();
    await page.locator('#auto-preview').uncheck();
    await page.locator('#options-close').click();
    const src=movie('wide.mov','640x360',12);
    const portrait=rotation(src,-90,'phone.mov');
    const same=await score(portrait,portrait,{count:12,target:[360,640],rotations:[90,90]});
    assert.equal(same.frames.length,12);
    assert.deepEqual(same.working.pad,[[0,0,0,0],[0,0,0,0]]);
    // Hard-rotate on a separate native decoder and losslessly encode its upright output.
    const upright=fixture('upright.mp4');
    ff('-i',portrait,'-an','-c:v','libx264','-threads','1','-crf','0',upright);
    await score(portrait,upright,{count:12,target:[360,640],rotations:[90,0]});
    await score(rotation(src,45,'tilted.mov'),src,{reject:/Deck A.*display transform/i});
    const hdr=rotation(movie('hdr.mov','3840x2160',8,true),-90,'portrait-hlg.mov');
    const large=await score(hdr,hdr,{count:8,target:[1080,1920],rotations:[90,90],hlg:true});
    assert.equal(large.working.fit_hd,true);
    assert.equal(large.frames.length,8);
    assert.deepEqual(large.working.decks.map(d=>d.box_reduction),[2,2]);
    // The phone workflow starts with the same MOV on both decks. Replace
    // B, then explicitly request the diagnostic on the finished AVC copy.
    const master=rotation(movie('short.mov','640x360',24,true),-90,'short-hlg.mov');
    await page.locator('#a').setInputFiles(master);
    await page.locator('#b').setInputFiles(master);
    await page.locator('#encoder-open').click();
    await require('./encoder-panels.cjs').quick(page);
    const replace=page.locator('#encoder-run');
    assert.match(await replace.innerText(),/Replace B/);
    await replace.click();
    await page.locator('#encoder-stop').waitFor({state:'hidden',timeout:90000});
    assert.match(await page.locator('#encoder-status').innerText(),/Copy ready in B.*360 × 640.*8-bit HLG/);
    await page.locator('#encoder-editor').getByText('Run VMAF',{exact:true}).click();
    await page.locator('#vmaf-feedback:is([data-state=success],[data-state=error])').waitFor({timeout:120000});
    assert.match(await el('state').innerText(),/Both file digests match/);
    const [download]=await Promise.all([page.waitForEvent('download'),el('json').click()]);
    const copy=JSON.parse(readFileSync(await download.path(),'utf8'));
    assert.notEqual(copy.source_sha256[0],copy.source_sha256[1]);
    assert.equal(copy.working.diagnostic,'hlg-code-values');
    assert.deepEqual(copy.working.decks.map(d=>d.depth),[10,8]);
    assert.deepEqual(copy.working.rotation,[90,0]);
    assert.equal(copy.frames.length,24);
    assert(copy.alignment.pairs.every(([a,b])=>a===b));
    console.log('PASS Replace B → Run VMAF, HLG signal only',copy.frames.length+'/24 matched pictures');
    await el('close').click();
    if(process.env.VIDEOBENCH_LONG_PHONE==='1') {
        const long=rotation(movie('long.mov','1920x1080',576),90,'portrait-long.mov');
        const reduced=await score(long,long,{count:576,target:[360,640],rotations:[270,270]});
        assert.equal(reduced.working.scaled_for_budget,true);
        assert.deepEqual(reduced.working.decks.map(d=>d.box_reduction),[3,3]);
    }
    process.exitCode=0;
});
