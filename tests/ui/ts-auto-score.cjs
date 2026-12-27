// SPDX-License-Identifier: LGPL-2.1-or-later
// Exercise actual deck selection, worker dispatch and cancellation. No scoring.
const assert=require('node:assert/strict');
const {execFileSync}=require('node:child_process');
require('./local-player.cjs')(async(page,fixture)=>{
    const q=id=>page.locator('#'+id), mux=fixture('local.ts');
    execFileSync('ffmpeg',['-nostdin','-v','error','-n','-f','lavfi','-i','testsrc2=size=320x180:rate=24:duration=1',
        '-map','0:v','-map','0:v','-c:v','libx264','-threads','1','-pix_fmt','yuv420p',
        '-colorspace','bt709','-color_primaries','bt709','-color_trc','bt709',
        '-streamid','0:256','-streamid','1:512','-program','program_num=101:st=0','-program','program_num=202:st=1',mux]);
    await page.addInitScript(()=>{
        const WorkerImpl=window.Worker;
        window.jobs=[];
        window.Worker=class {
            constructor(url,options) {
                if (!String(url).includes('/quality-worker.js')) return new WorkerImpl(url,options);
            }
            postMessage({files,tsPreview}) {
                this.job={files:files?.map(f=>f.name),preview:tsPreview?.name,stopped:false};
                window.jobs.push(this.job);
                if (files) this.onmessage({data:{status:'Test file worker active'}});
            }
            terminate() { if (this.job) this.job.stopped=true; }
        };
        window.hideBench=()=>{
            Object.defineProperty(document,'hidden',{configurable:true,value:true});
            document.dispatchEvent(new Event('visibilitychange'));
        };
    });
    const setup=async preview=>{
        await page.reload();
        await q('options-open').click();
        if (!preview) await q('auto-preview').uncheck();
        await q('auto-audio').uncheck();
        assert.equal(await q('auto-vmaf').isChecked(),false);
        await q('options-close').click();
    };
    const select=async(side,pid)=>{
        await q('ts-video-'+side).selectOption(pid===512?'202:512':'101:256');
        await page.waitForFunction(([s,n])=>document.getElementById('name-'+s).title.endsWith('PID '+n),[side,pid]);
    };
    const jobs=()=>page.evaluate(()=>window.jobs);
    const waitJob=n=>page.waitForFunction(n=>window.jobs.length>=n,n);
    const a='Program-202-PID-512.ts', b='Program-101-PID-256.ts';
    await setup(false);
    await q('a').setInputFiles(mux);
    await select('a',512);
    assert(await q('ts-queue').isChecked());
    assert(await q('auto-vmaf').isChecked());
    assert.deepEqual(await jobs(),[]);
    await q('compare-programs').click();
    await waitJob(1);
    await q('tab-report').click();
    await page.evaluate(()=>window.hideBench());
    assert.deepEqual(await jobs(),[{files:[a,b],preview:undefined,stopped:false}]);
    assert(await q('vmaf-view').isHidden());
    assert(await q('quality-offer').isHidden());
    assert.equal(await q('vmaf-strip').getAttribute('data-state'),'busy');
    await select('b',512);
    await waitJob(2);
    assert.deepEqual((await jobs()).map(j=>[j.files,j.stopped]),[[[a,b],true],[[a,a],false]]);
    await q('vmaf-cancel').click();
    await q('tab-ts').click();
    await q('ts-queue').uncheck();
    await select('a',256);
    assert(!(await q('auto-vmaf').isChecked()));
    assert.equal((await jobs()).length,2);
    await q('ts-queue').check();
    await waitJob(3);
    assert.deepEqual((await jobs())[2].files,[b,a]);
    await q('eject-a').click();
    assert((await jobs())[2].stopped);
    await q('eject-b').click();
    // With normal automatic preview, hiding the page before and during the
    // file decoder must leave the queued score and its worker intact.
    await setup(true);
    for (const side of ['a','b']) await q(side).setInputFiles(mux);
    await select('a',512);
    await page.evaluate(()=>window.hideBench());
    await select('b',256);
    await waitJob(1);
    await page.evaluate(()=>window.hideBench());
    assert.equal((await jobs())[0].preview,a);
    assert(!(await jobs())[0].stopped);
    assert.equal(await q('vmaf-strip').getAttribute('data-state'),'queued');
    assert(await q('quality-offer').isHidden());
    await q('stop').click();
    await page.waitForFunction(()=>window.jobs[0].stopped);
    // Simulate fresh native grants. A filename alone never enables VMAF.
    await page.addInitScript(()=>{
        window.webkit={messageHandlers:{videoBenchCapture:{postMessage:async data=>{
            if (data.op!=='select') return false;
            if (data.name?.startsWith('Picker')) return {selected:true,transportProgram:true};
            return true;
        }}}};
    });
    await setup(false);
    const pick=name=>q('a').setInputFiles({name,mimeType:'video/mp4',buffer:Buffer.from('test grant')});
    await pick('External (TS copy 1 · P1).mp4');
    assert(!(await q('auto-vmaf').isChecked()));
    await pick('Picker (TS copy 1 · P1).mp4');
    await page.waitForFunction(()=>document.getElementById('auto-vmaf').checked);
    await pick('External (TS copy 1 · P1).mp4');
    assert(!(await q('auto-vmaf').isChecked()));
    assert.deepEqual(await jobs(),[]);
    console.log('PASS TS default, program change, background worker, opt-out, stop, hidden queue and Mac picker grants.');
},'empty');
