// SPDX-License-Identifier: LGPL-2.1-or-later
// node tests/ui/imported-avc-clock.cjs [--clock-only]
const assert = require('node:assert/strict');
const {execFileSync} = require('node:child_process');
const {readFileSync} = require('node:fs');
const {pathToFileURL} = require('node:url');

const trackA = {program:13,pid:560,origin:270001};
const trackB = {program:27,pid:864,origin:990004};
const target = 2;
const us = ticks => Math.round(ticks*100/9);
const bytes = execFileSync('ffmpeg', ['-nostdin','-v','error','-f','lavfi','-i',
    'testsrc2=size=320x180:rate=24:duration=1', '-filter_complex',
    `[0:v]split[a][b];[a]settb=1/90000,setpts=PTS+${trackA.origin}[p];`+
    `[b]settb=1/90000,setpts=PTS+${trackB.origin}[q]`,
    '-map','[p]','-map','[q]','-c:v','libx264','-threads:v','1','-bf','2',
    '-x264-params','b-adapt=0:slices=1','-enc_time_base:v','1:90000','-fps_mode','passthrough',
    '-color_range','tv','-colorspace','bt709','-color_primaries','bt709','-color_trc','bt709',
    '-streamid',`0:${trackA.pid}`,'-streamid',`1:${trackB.pid}`,
    '-program',`program_num=${trackA.program}:st=0`,'-program',`program_num=${trackB.program}:st=1`,
    '-mpegts_copyts','1','-muxdelay','0','-f','mpegts','pipe:1'], {timeout:15000});
const {packets} = JSON.parse(execFileSync('ffprobe', ['-v','error','-protocol_whitelist','pipe',
    '-select_streams','v:1','-show_packets','-show_entries','packet=pts,pos','-of','json','pipe:0'],
    {input:bytes,timeout:15000,encoding:'utf8'}));
assert(packets.some((p,i) => i && p.pts < packets[i-1].pts), 'Expected reordered AVC');
const pictures = packets.sort((a,b) => a.pts-b.pts);
assert.equal(pictures.length,24);
assert.equal(pictures[0].pts,trackB.origin);
const rounded = pictures.map(({pts}) => us(pts)-us(trackB.origin));
assert.notEqual(rounded[target],us(pictures[target].pts-trackB.origin), 'Fixture must expose one-microsecond rounding drift');

async function clock() {
    const {createPacketMeter,selectTransportVideo,verifiedImportedAVCMap} = await import('../../lab/videobench/transport-picture.js');
    const {transportClock} = await import('../../lab/videobench/transport.js');
    const {packetPictureClock,setPacketPictureContext} = await import('../../lab/videobench/packet-finding.js');
    const original = new File([bytes],'clock.ts',{type:'video/mp2t'});
    const selected = await selectTransportVideo(original,trackB.program,trackB.pid);

    // Run the same worker operation as the imported TS deck. Shim only the
    // worker host's synchronous blob reads and same-origin WASM response.
    const source = await selected.arrayBuffer();
    selected.slice = (start,end) => source.slice(start,end);
    const decoder = pathToFileURL(require.resolve('../../lab/videobench/engine/decoder.wasm'));
    const before = globalThis.fetch;
    globalThis.fetch = async url => {
        const path = new URL(url);
        path.search = '';
        assert.equal(path.href,decoder.href);
        return new Response(readFileSync(path));
    };
    globalThis.FileReaderSync = class {readAsArrayBuffer(buffer) {return buffer;}};
    let frame;
    globalThis.self = {postMessage(message) {frame=message;}};
    const frames = [];
    try {
        await import('../../lab/videobench/engine/quality-worker.js');
        await self.onmessage({data:{tsPreview:selected,tsMonitor:true}});
        while (!frame.end) {
            assert(!frame.error,frame.error);
            assert(frames.length < pictures.length, 'Worker emitted extra pictures');
            frames.push({timeUs:frame.us,originUs:frame.originUs});
            self.onmessage();
        }
    } finally {
        globalThis.fetch = before;
        delete globalThis.self;
        delete globalThis.FileReaderSync;
    }
    assert.deepEqual(frames,rounded.map(timeUs => ({timeUs,originUs:us(trackB.origin)})));
    const evidence = {...trackB,decodedTimes:frames.map(f => f.originUs+f.timeUs)};
    const map = await verifiedImportedAVCMap(original,evidence);
    assert(map,'Expected original PES evidence for selected Program 27 / PID 864');
    const playback = transportClock(map,{rebaseAbsolutePTS:true});
    const metadata = {decoded:frames.length};
    assert.deepEqual(frames.map(frame => playback.locate(frame,metadata)),pictures.map(({pts,pos}) => {
        const byte = Number(pos);
        assert.equal(bytes.readUInt16BE(byte+1)&8191,trackB.pid);
        return {pts,byte,packet:byte/188};
    }));
    assert.equal(transportClock(map).locate(frames[target],metadata),null,'Legacy timebase must miss the rounding probe');
    assert.equal(await verifiedImportedAVCMap(original,{...evidence,...trackA}),null,
        'Equal frame counts and cadence cannot transfer the proof to the other PID');

    const meter = createPacketMeter(bytes.length);
    meter.push(bytes);
    const data = meter.finish();
    const result = {};
    const job = {data,file:original,program:trackB.program,videoPID:trackB.pid};
    setPacketPictureContext(result,{file:original,clock:playback},'b');
    assert.equal(packetPictureClock('b',job,result),playback);
    assert.equal(packetPictureClock('b',{...job,videoPID:trackA.pid},result),null);
    assert.equal(packetPictureClock('b',{...job,file:new File([bytes],original.name)},result),null);
    setPacketPictureContext(result,null,'b');
    assert.equal(packetPictureClock('b',job,result),null);
    console.log('PASS worker clock matches 24 original PTS and offsets; wrong PID, replacement and revoked proof rejected');
}

async function browser(page) {
    const q = id => page.locator('#'+id);
    const map = q('ts-picture-map');
    const bRow = map.getByText(/^B · Program/);
    const canvas = q('ts-traffic');
    const position = () => q('position').innerText();
    async function select(side,{program,pid}) {
        await q('ts-video-'+side).selectOption(`${program}:${pid}`);
        await page.waitForFunction(({side,title}) =>
            document.querySelector('#ready-'+side).dataset.state==='loaded' &&
            document.querySelector('#name-'+side).title===title,
        {side,title:`Program ${program} · Video PID ${pid}`});
    }
    await q('options-open').click();
    for (const id of ['auto-preview','auto-vmaf','auto-audio','auto-ai']) await q(id).uncheck();
    await q('auto-mux').check();
    await q('options-close').click();
    for (const [side,track] of [['a',trackA],['b',trackB]]) {
        await q(side).setInputFiles({name:`${side}.ts`,mimeType:'video/mp2t',buffer:bytes});
        await select(side,track);
    }
    if (await q('compare').isVisible()) await q('compare').click();
    else {
        await q('tab-report').click();
        await q('report-action').filter({hasText:/^Compare clips$/}).click();
    }
    await page.waitForFunction(() => Number(document.querySelector('#count').textContent)>1 &&
        !document.querySelector('#show-tapes').disabled,null,{timeout:30000});
    await q('tab-ts').click();
    await q('ts-side-b').click();
    await q('ts-tab-overview').click();
    await bRow.filter({hasText:'Program 27 · Video PID 864 · 24/24 samples located'}).waitFor();

    const {pts,pos} = pictures[target];
    const packet = Number(pos)/188;
    await q('ts-tab-pids').click();
    await canvas.scrollIntoViewIfNeeded();
    const box = await canvas.boundingBox();
    assert(box?.width);
    const point = {x:(Number(pos)+94)*box.width/bytes.length,y:box.height/2};
    await canvas.hover({position:point});
    assert.match(await canvas.getAttribute('title'),/Seek pair \d+/);
    await canvas.click({position:point});
    const jumped = await position();
    await q('ts-tab-overview').click();
    await map.getByText(`Sample ${target+1} · PTS ${pts} · Packet ${packet} · Byte ${pos}`,{exact:true}).waitFor();
    await map.getByRole('slider',{name:'Seek matched TS pictures'}).press('Home');
    const before = await position();
    assert.notEqual(before,jumped,'Move off the probed pair before testing the stale click');

    await q('ts-tab-pids').click();
    await canvas.hover({position:point});
    assert.match(await canvas.getAttribute('title'),/Seek pair \d+/);
    await q('ts-stream').selectOption('0');
    const staleTitle = await canvas.getAttribute('title');
    await canvas.click({position:point});
    assert.equal(await position(),before,'PAT chart must not reuse the selected AVC clock');
    await q('ts-tab-overview').click();
    await q('ts-program').selectOption(String(trackA.program));
    await bRow.waitFor({state:'hidden'});
    await q('ts-program').selectOption(String(trackB.program));
    await bRow.waitFor({state:'visible'});

    if (await q('deck-setup[aria-expanded=false]').isVisible()) await q('deck-setup').click();
    await select('b',trackA);
    await page.locator('#ts-picture-map[hidden]').waitFor({state:'attached'});
    assert.doesNotMatch(staleTitle ?? '',/Seek pair \d+/,'Changing the PID must clear the previous seek tooltip');
}

clock().then(() => {
    if (!process.argv.includes('--clock-only')) return require('./local-player.cjs')(browser,'empty');
}).catch(error => {console.error(error);process.exitCode=1;});
