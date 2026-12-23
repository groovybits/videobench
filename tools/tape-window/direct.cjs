// Use the staged gallery folder and the directory of generated AVC clips
// from tests/ui/direct.cjs. The harness serves all resources in memory.
const assert=require('node:assert/strict'), path=require('node:path');
require('./check.cjs')(async ({p,base,requests})=>{
    const q=id=>p.locator('#'+id);
    await p.goto(base+'bench.html');
    assert(requests.includes('/lab/videobench/experiment.js'));
    await q('encoder-open').click();
    const [choose]=await Promise.all([p.waitForEvent('filechooser'),q('encoder-source').click()]);
    await choose.setFiles(path.join(process.argv[3],'reference.mp4'));
    await q('encoder-run').click();
    const score=q('encoder-editor').getByText('Run VMAF',{exact:true});
    await score.waitFor({timeout:60000});
    assert(requests.includes('/lab/videobench/quick-encode.js'));
    assert(!requests.includes('/lab/videobench/engine/vmaf.wasm'));
    await score.click();
    await q('vmaf-readings').waitFor({timeout:120000});
    assert(requests.includes('/lab/videobench/engine/vmaf.wasm'));
    assert(!requests.some(url=>url.startsWith('/hls-video-gallery/assets/quick-')));
    console.log('PASS archive window, direct encode, on-demand VMAF',
        await q('vmaf-readings').locator('.vm-coverage').innerText());
}).catch(e=>{console.error(e);process.exitCode=1});
