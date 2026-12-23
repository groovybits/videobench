// SPDX-License-Identifier: LGPL-2.1-or-later
// node tests/ui/multiformat.cjs · Playwright Chrome and FFmpeg with x264, x265, prores_ks and libvpx-vp9.
'use strict';
const assert = require('node:assert/strict');
const {execFileSync} = require('node:child_process');
const {createHash} = require('node:crypto');
const {readFileSync} = require('node:fs');
const run = require('./local-player.cjs');

const count = 12;
const digest = path => createHash('sha256').update(readFileSync(path)).digest('hex');
function make(path, encoder, codec, format, flags, transfer='bt709', from420=false) {
    const hlg=transfer==='arib-std-b67';
    const matrix=hlg?'bt2020nc':'bt709', primaries=hlg?'bt2020':'bt709';
    const tags='setparams=range=tv:colorspace='+matrix+':color_primaries='+primaries+':color_trc='+transfer;
    // testsrc2 renders different levels directly at 10 bits. Compare that case
    // separately from the same 8-bit picture converted to a 10-bit format.
    const source='testsrc2=s=320x180:r=24,'+(from420?'format=yuv420p,':'')+'format='+format;
    execFileSync('ffmpeg', ['-nostdin','-n','-v','error','-xerror','-filter_threads','1',
        '-f','lavfi','-i',source,'-vf',tags,
        '-frames:v',String(count),'-an','-c:v',encoder,'-threads:v','1','-pix_fmt','+',...flags,path],
        {timeout:20000});
    const info = JSON.parse(execFileSync('ffprobe', ['-v','error','-show_entries',
        'stream=codec_name,width,height,pix_fmt,color_range,color_space,color_transfer,color_primaries:frame=pts,interlaced_frame',
        '-of','json',path], {timeout:10000,encoding:'utf8'}));
    assert.equal(info.streams.length,1);
    const s=info.streams[0];
    assert.deepEqual([s.codec_name,s.width,s.height,s.pix_fmt,s.color_range,s.color_space,s.color_transfer,s.color_primaries],
        [codec,320,180,format,'tv',matrix,transfer,primaries]);
    assert.equal(info.frames.length,count);
    assert(info.frames.every((f,i)=>f.interlaced_frame===0 && (i ? f.pts>info.frames[i-1].pts : f.pts===0)));
    return path;
}

process.exitCode=1;
run(async (page,fixture)=>{
    const origin = new URL(page.url()).origin;
    const blocked = [];
    // The shared harness also checks page requests. Block other origins and
    // requests carrying media before they leave the local browser context.
    await page.context().route('**/*',route=>{
        const r=route.request(), u=new URL(r.url());
        if (u.protocol==='blob:' || (u.origin===origin && !r.postDataBuffer() &&
            (['GET','HEAD'].includes(r.method()) || (r.method()==='POST' && u.pathname.startsWith('/_queue/')))))
            return route.continue();
        blocked.push(r.method()+' '+u.origin);
        return route.abort();
    });
    const avc=(name,transfer)=>make(fixture(name),'libx264','h264','yuv420p',['-crf','12'],transfer);
    const mp4=avc('control.mp4'), mov=avc('avc.mov');
    const hevc=make(fixture('hevc.mov'),'libx265','hevc','yuv420p',['-crf','12','-tag:v','hvc1',
        '-x265-params','pools=none:frame-threads=1:log-level=error']);
    const prores=make(fixture('prores.mov'),'prores_ks','prores','yuv422p10le',['-profile:v','3']);
    const webm=make(fixture('vp9.webm'),'libvpx-vp9','vp9','yuv420p',['-b:v','0','-crf','12','-deadline','good']);
    const same=make(fixture('same.mov'),'prores_ks','prores','yuv422p10le',['-profile:v','3'],'bt709',true);
    const pq=avc('pq.mov','smpte2084');
    // Synthetic signal tags exercise the HLG diagnostic, not HDR viewing quality.
    const hlgMov=make(fixture('hlg.mov'),'libx265','hevc','yuv420p10le',['-crf','12','-tag:v','hvc1',
        '-x265-params','pools=none:frame-threads=1:log-level=error'],'arib-std-b67');
    const hlgMp4=make(fixture('hlg.mp4'),'libx264','h264','yuv420p10le',
        ['-profile:v','high10','-crf','12'],'arib-std-b67');
    const el=id=>page.locator('#vmaf-'+id);
    const failures=[];
    async function check(label,a,b,{reject,hlg=false}={}) {
        await page.locator('#a').setInputFiles(a);
        await page.locator('#b').setInputFiles(b);
        await el('open').click();
        try {
            assert(await el('readings').isHidden(),label+' reused a previous result');
            await el('run').click();
            await page.locator('#vmaf-feedback:is([data-state=success],[data-state=error])').waitFor({timeout:120000});
            const status=await el('state').innerText();
            if (reject) {
                assert.equal(await el('feedback').getAttribute('data-state'),'error',status);
                assert.match(status,reject);
                assert(await el('readings').isHidden() && await el('json').isHidden());
                console.log('PASS',label,status);
                return;
            }
            assert(await el('readings').isVisible(),status);
            assert.match(status,/Both file digests match/);
            const [download]=await Promise.all([page.waitForEvent('download'),el('json').click()]);
            const report=JSON.parse(readFileSync(await download.path(),'utf8'));
            assert.deepEqual(report.source_sha256,[digest(a),digest(b)]);
            assert.equal(report.working.diagnostic,hlg?'hlg-code-values':undefined);
            if(hlg) assert.match(await el('readings').innerText(),/HLG signal/i);
            assert.deepEqual(report.working.target,[320,180]);
            assert.deepEqual(report.working.sources,[[320,180],[320,180]]);
            assert.deepEqual(report.working.assumed709,[false,false]);
            const {pairs,reference_count,candidate_count}=report.alignment;
            assert.deepEqual([reference_count,candidate_count],[count,count]);
            assert(pairs.length>0 && pairs.every(([x,y],i)=>Number.isInteger(x) && x===y && x>=0 &&
                x<count && (!i || x>pairs[i-1][0])),'Expected an ordered subset of the identity map');
            assert.equal(report.frames.length,pairs.length);
            for (const [i,frame] of report.frames.entries()) {
                assert.equal(frame.frameNum,i);
                for (const key of ['neg','v1','legacy','psnr_y','float_ssim','cambi'])
                    assert(Number.isFinite(frame.metrics[key]),key+' missing at '+i);
            }
            console.log('PASS',label,pairs.length+'/'+count,'matched and scored');
        } catch (error) {
            failures.push(label+' · '+error.message);
        } finally {
            await el('close').click();
        }
    }
    await check('H.264 MP4 control',mp4,mp4);
    await check('H.264 MOV in B',mp4,mov);
    await check('HEVC MOV in B',mp4,hevc);
    await check('ProRes 422 HQ MOV in A, rendered at 10 bits',prores,mp4);
    await check('ProRes 422 HQ MOV in A, common source',same,mp4);
    await check('VP9 WebM in B',mp4,webm);
    await check('PQ MOV refused',mp4,pq,{reject:/Deck B.*(?:BT\.?709|HDR|PQ|SDR|transfer)/i});
    await check('HLG HEVC MOV vs high10 AVC MP4',hlgMov,hlgMp4,{hlg:true});
    await check('mixed HLG and SDR refused',hlgMov,mp4,{reject:/HLG.*SDR/i});
    assert.deepEqual(blocked,[]);
    assert.deepEqual(failures,[]);
    process.exitCode=0;
});
