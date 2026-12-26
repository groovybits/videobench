// Generated local files and optionally the two public 360p/180p tape MP4s.
const assert = require('node:assert/strict');
const {execFileSync} = require('node:child_process');
const {readFileSync} = require('node:fs');
const run = require('./local-player.cjs');

process.exitCode=1;
run(async (page,fixture)=>{
    const el=id=>page.locator('#'+id);
    const score=async()=>{
        await el('vmaf-run').click();
        await page.locator('#vmaf-feedback:is([data-state=success],[data-state=error])').waitFor({timeout:180000});
        assert(await el('vmaf-readings').isVisible(),await el('vmaf-state').innerText());
        assert.match(await el('vmaf-state').innerText(),/Both file digests match/);
        const [file]=await Promise.all([page.waitForEvent('download'),el('vmaf-json').click()]);
        return {file,report:JSON.parse(readFileSync(await file.path()))};
    };
    await page.setViewportSize({width:320,height:568});
    execFileSync('ffmpeg',['-nostdin','-n','-v','error','-i',fixture('b.mp4'),
        '-vf','scale=320:180','-c:v','libx264','-threads','1',fixture('small.mp4')]);
    await el('a').setInputFiles(fixture('a.mp4'));
    await el('b').setInputFiles(fixture('small.mp4'));
    await el('tab-vmaf').click();
    await el('vmaf-inspect').click();
    await el('vmaf-run').click();
    await page.locator('#vmaf-feedback[data-state=error]').waitFor();
    assert.match(await el('vmaf-state').innerText(),/Missing color tags/);
    assert(await el('vmaf-assume').isVisible());
    assert(await el('vmaf-readings').isHidden());
    await el('vmaf-assume').check();
    const {report}=await score();
    assert.deepEqual(report.working.target,[640,360]);
    assert.deepEqual(report.working.assumed709,[true,true]);
    assert.equal(report.alignment.reference_count,48);
    assert.equal(report.alignment.candidate_count,47);
    const pairs=report.alignment.pairs;
    assert(pairs.some(([a])=>a<15) && pairs.some(([a])=>a>15));
    assert(pairs.every(([a,b])=>a===b+Number(b>=15)),'Incorrect mapping across missing frame');
    assert(await el('vmaf-view').evaluate(node=>node.scrollWidth<=node.clientWidth+1));
    console.log('PASS scaled and gapped 360p/180p inputs, correct pairs',pairs.length,'of 47');
    await el('vmaf-close').click();
    if(process.argv[2] && process.argv[3]) {
        await page.setViewportSize({width:390,height:844});
        await el('a').setInputFiles(process.argv[2]);
        await el('b').setInputFiles(process.argv[3]);
        await el('tab-vmaf').click();
        await el('vmaf-inspect').click();
        assert(!await el('vmaf-assume').isChecked());
        const {report:r,file}=await score();
        const {pairs,reference_count,candidate_count}=r.alignment;
        assert.deepEqual([reference_count,candidate_count],[192,192]);
        assert.deepEqual(r.working.sources,[[640,360],[320,180]]);
        assert.deepEqual(r.working.target,[640,360]);
        assert.deepEqual(r.working.assumed709,[true,true]);
        assert(pairs.length>64 && pairs.every(([a,b])=>a===b));
        assert.equal(r.frames.length,pairs.length);
        assert.match(await el('vmaf-readings').innerText(),/640×360 · bicubic.*assumed/);
        assert(await el('vmaf-view').evaluate(node=>node.scrollWidth<=node.clientWidth+1));
        if(process.env.BENCH_SHOTS) {
            await file.saveAs(process.env.BENCH_SHOTS+'/tape.json');
            await page.screenshot({path:process.env.BENCH_SHOTS+'/tape.png'});
        }
        console.log('PASS public tape',await el('vmaf-readings').locator('.vm-coverage').innerText(),
            await el('vmaf-readings').locator('.vm-models').innerText());
    }
    process.exitCode=0;
});
