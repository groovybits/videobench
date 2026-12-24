// Exercise the exact numeric edit list downloaded by the browser. A single
// master supplies the approved picture and sound order to the local renderer.
const assert=require('node:assert/strict');
const {execFileSync}=require('node:child_process');
const {readFileSync}=require('node:fs');
require('./local-player.cjs')(async(page,file)=>{
    const $=id=>page.locator('#'+id);
    await page.goto(page.url()+'#avc-preview');
    await page.reload();
    await $('avc-control').check();
    await $('a').setInputFiles(file('sound-a.mp4'));
    await $('b').setInputFiles(file('a.mp4'));
    await $('compare').click();
    await $('results').waitFor({timeout:30000});
    await $('tab-picture').click();
    await $('pv-edits').locator('summary').click();
    const set=(key,n)=>$('edit-'+key).fill(String(n));
    const confirm=async action=>{
        await $('edit-'+action).click();
        await $('edit-approve').click();
    };
    await set('out',36);
    await confirm('keep');
    await set('in',12);
    await set('out',24);
    await confirm('remove');
    await $('edit-segments').locator('li').first().getByRole('button',{name:'Later'}).click();
    await $('edit-approve').click();
    const [download]=await Promise.all([page.waitForEvent('download'),$('edit-export').click()]);
    const csv=file('approved.csv');
    await download.saveAs(csv);
    const rows=readFileSync(csv,'utf8').trim().split(/\r?\n/);
    assert.equal(rows.length,3);
    assert.deepEqual(rows.slice(1).map(r=>r.split(',').slice(0,5).map(Number)),[
        [1,1000000,1500000,0,500000],[2,0,500000,500000,1000000]]);
    const output=file('approved.mov');
    execFileSync('python3',['-IB','tools/render-edits.py',file('sound-a.mp4'),'--edl',csv,output]);
    const pcm=f=>execFileSync('ffmpeg',['-nostdin','-v','error','-i',f,'-map','0:a','-f','s16le','-']);
    const source=pcm(file('sound-a.mp4'));
    assert.deepEqual(pcm(output),Buffer.concat([source.subarray(88200,132300),source.subarray(0,44100)]));
    const frames=execFileSync('ffprobe',['-v','error','-select_streams','v','-show_entries','stream=nb_frames','-of','csv=p=0',output]);
    assert.equal(Number(String(frames).trim()),24);
    console.log('PASS browser decisions to MOV, 24 frames and exact reordered PCM from the local master');
});
