// SPDX-License-Identifier: LGPL-2.1-or-later
// Only generated local clips are served through browser.cjs's mocked HTTPS host.
const assert=require('node:assert/strict');
const fs=require('node:fs');
const {execFileSync}=require('node:child_process');
require('./browser.cjs')(async({p,fixture,click,media,requests,clips,done,text})=>{
    const q=id=>p.locator('#'+id);
    const dir=require('node:path').dirname(fixture('sample.m3u8'));
    execFileSync('ffmpeg',['-nostdin','-loglevel','error','-n','-i','a.mp4','-an','-vf','scale=320:180',
        '-c:v','libx264','-threads','1','-f','hls','-hls_segment_type','fmp4','-hls_fmp4_init_filename',
        'small-init.mp4','-hls_time','2','-hls_list_size','0','small.m3u8'],{cwd:dir});
    fs.writeFileSync(fixture('master.m3u8'),['#EXTM3U','#EXT-X-VERSION:7',
        '#EXT-X-STREAM-INF:BANDWIDTH=400000,RESOLUTION=320x180','small.m3u8',
        '#EXT-X-STREAM-INF:BANDWIDTH=2100000,RESOLUTION=640x360','sample.m3u8',''].join('\n'));
    clips.push('master.m3u8','small.m3u8','small-init.mp4','small0.m4s');
    await click('clear');
    await q('feed-a').locator('summary').click();
    await q('url-a').fill(media+'master.m3u8');
    await click('load-a');
    await q('hls-picker').waitFor();
    assert.equal(await q('hls-a').inputValue(),'1');
    assert.deepEqual(requests,['master.m3u8']);
    await q('hls-b').selectOption('1');
    assert(await q('hls-load').isDisabled());
    await q('hls-b').selectOption('0');
    await click('hls-load');
    await p.waitForFunction(()=>!document.querySelector('#hls-picker').open || !document.querySelector('#hls-load').disabled);
    assert(await q('hls-picker').isHidden(),await text('hls-state'));
    assert.match(await text('name-a'),/640×360/);
    assert.match(await text('name-b'),/320×180/);
    assert.equal(await q('url-a').inputValue(),'');
    await click('compare');
    await done();
    assert(Number(await text('count'))>25,await text('status'));
    console.log('PASS HLS variant picker, duplicate block and two overlapping renditions · '+await text('count')+' pairs');
});
