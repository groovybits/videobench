// Exercise both score producers with different nonzero origins, uneven PTS
// intervals and one omitted picture. Use only generated, local fixtures.
const assert=require('node:assert/strict');
const {execFileSync}=require('node:child_process');
const {readFileSync}=require('node:fs');
const {join}=require('node:path');
const run=require('./browser.cjs');

run(async ({p,fixture,click,text})=>{
    const files=['clock-a.mp4','clock-b.mp4'].map(fixture);
    const clocks=files.map((file,i)=>{
        const filter="setparams=range=tv:color_primaries=bt709:color_trc=bt709:colorspace=bt709,"+
            (i?"select='not(eq(n,5))',":'')+
            'settb=1/24000,setpts='+(i?72000:48000)+'+1001*N+floor(N/3)*120';
        execFileSync('ffmpeg',['-nostdin','-v','error','-n','-f','lavfi','-i','testsrc2=s=320x180:r=24',
            '-vf',filter,'-enc_time_base:v','filter','-fps_mode','passthrough','-c:v','libx264',
            '-frames:v',i?'11':'12','-threads','1',file]);
        const {frames}=JSON.parse(execFileSync('ffprobe',['-v','error','-select_streams','v:0',
            '-show_entries','frame=pts_time','-of','json',file]));
        return frames.map(f=>Math.round(Number(f.pts_time)*1e6));
    });
    const origins=clocks.map(row=>row[0]);
    const relative=clocks.map(row=>row.map(t=>t-row[0]));
    assert.deepEqual(origins,[2000000,3000000]);
    assert.deepEqual(relative.map(row=>row.length),[12,11]);
    assert.equal(relative[0][3],130125);
    for (const [i,side] of ['a','b'].entries()) await p.locator('#'+side).setInputFiles(files[i]);
    await click('tab-vmaf');
    await click('vmaf-inspect');
    await click('vmaf-run');
    await p.locator('#vmaf-feedback:is([data-state=success],[data-state=error])').waitFor({timeout:60000});
    assert(await p.locator('#vmaf-readings').isVisible(),await text('vmaf-state'));
    const [download]=await Promise.all([p.waitForEvent('download'),click('vmaf-json')]);
    const path=await download.path(), web=JSON.parse(readFileSync(path));
    const native=JSON.parse(execFileSync('python3',['-IB',join(__dirname,'../quality/scaled_replay.py'),
        path,...files],{timeout:60000}));
    for (const report of [web,native]) {
        assert.deepEqual(report.working.decks.map(d=>d.origin_us),origins);
        assert.deepEqual(report.alignment.times_us,relative);
        assert(!report.alignment.pairs.some(([a])=>a===5));
    }
    console.log('PASS · browser and native VMAF deck origins and all presentation times match FFprobe');
},{reels:true});
