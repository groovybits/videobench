// SPDX-License-Identifier: LGPL-2.1-or-later
const assert=require('node:assert/strict');
const {execFileSync}=require('node:child_process');
const {readFileSync}=require('node:fs');

const count=24;
const source=(...args)=>execFileSync('ffmpeg',['-nostdin','-v','error',
    '-f','lavfi','-i','testsrc2=size=320x180:rate=24:duration=1,setparams=range=tv:color_primaries=bt709:color_trc=bt709:colorspace=bt709',
    ...args,'-c:v','libx264','-threads:v','1','-bf','2','-f','mpegts','pipe:1']);
const reference=source('-f','lavfi','-i','sine=frequency=440:duration=1','-map','0:v','-map','1:a',
    '-c:a','aac','-x264-params','b-adapt=0:slices=1','-mpegts_service_id','101');
const mux=source('-map','0:v','-map','0:v','-x264-params','b-adapt=0:slices=1',
    '-streamid','0:256','-streamid','1:512','-program','program_num=101:st=0','-program','program_num=202:st=1');
const multiSlice=source('-x264-params','b-adapt=0:slices=2','-mpegts_service_id','202','-streamid','0:512');
const file=(bytes,name='import.ts')=>new File([bytes],name,{type:'video/mp2t'});

async function evidence() {
    const {selectTransportVideo,verifiedImportedAVCMap}=await import('../../lab/videobench/transport-picture.js');
    const module=new WebAssembly.Module(readFileSync(require.resolve('../../lab/videobench/engine/decoder.wasm')));
    async function decode(input) {
        const bytes=new Uint8Array(await input.arrayBuffer());
        const e=new WebAssembly.Instance(module,{env:{read_at(offset,dest,size) {
            new Uint8Array(e.memory.buffer,dest,size).set(bytes.subarray(offset,offset+size));
            return size;
        }}}).exports;
        e._initialize();
        try {
            assert.equal(e.video_open_ts_preview(bytes.length),0);
            const times=[];
            let next;
            while ((next=e.video_next())>0) times.push(e.video_time_us());
            assert.equal(next,0);
            assert.equal(times.length,count);
            return times;
        } finally { e.video_close(); }
    }
    const direct=file(reference), original=file(mux), uncertain=file(multiSlice);
    const directEvidence={program:101,pid:256,decodedTimes:await decode(direct),singleVideoInput:true};
    const directMap=await verifiedImportedAVCMap(direct,directEvidence);
    assert.equal(directMap.picturePackets.length,count);
    const offset=directMap.picturePackets[0][2];
    const unexpected=Buffer.from(reference.subarray(offset,offset+188));
    unexpected.writeUInt16BE((unexpected.readUInt16BE(1)&0xe000)|700,1);
    const rogue=file(Buffer.concat([reference,unexpected]));
    assert.equal(await verifiedImportedAVCMap(rogue,directEvidence),null);
    const decodedTimes=await decode(await selectTransportVideo(original,202,512));
    const map=await verifiedImportedAVCMap(original,{program:202,pid:512,decodedTimes});
    assert.equal(map.picturePackets.length,count);
    for (const [,,offset] of map.picturePackets) assert.equal(mux.readUInt16BE(offset+1)&8191,512);
    assert.equal(await verifiedImportedAVCMap(original,{program:202,pid:512,decodedTimes,singleVideoInput:true}),null);
    assert.equal(await verifiedImportedAVCMap(uncertain,{program:202,pid:512,
        decodedTimes:await decode(uncertain),singleVideoInput:true}),null);
    console.log('PASS decoder clock evidence for original AAC/AVC and selected multiplex PES, with safe refusals');
}

async function browser(page) {
    const q=id=>page.locator('#'+id);
    const load=(side,bytes)=>q(side).setInputFiles({name:side+'.ts',mimeType:'video/mp2t',buffer:bytes});
    const ready=(side,program,pid)=>page.waitForFunction(({side,title})=>
        document.querySelector('#ready-'+side).dataset.state==='loaded' &&
        document.querySelector('#name-'+side).title===title,
        {side,title:'Program '+program+' · Video PID '+pid});
    const map=q('ts-picture-map');
    async function compare() {
        if (await q('compare').isVisible()) await q('compare').click();
        else {
            await q('tab-report').click();
            await q('report-action').filter({hasText:/^Compare clips$/}).click();
        }
        await page.waitForFunction(()=>Number(document.querySelector('#count').textContent)>1 &&
            !document.querySelector('#show-tapes').disabled,null,{timeout:30000});
        await q('tab-ts').click();
    }
    await q('options-open').click();
    for (const id of ['auto-preview','auto-vmaf','auto-audio','auto-ai']) await q(id).uncheck();
    await q('auto-mux').check();
    await q('auto-vmaf').dispatchEvent('change');
    await q('options-close').click();
    await load('a',reference);
    await ready('a',101,256);
    await load('b',mux);
    await q('ts-video-b').selectOption('202:512');
    await ready('b',202,512);
    await compare();
    await map.getByText(`A · Program 101 · Video PID 256 · ${count}/${count} samples located`).waitFor();
    await map.getByText(`B · Program 202 · Video PID 512 · ${count}/${count} samples located`).waitFor();

    await q('ts-side-b').click();
    await q('ts-tab-pids').click();
    await q('ts-stream').selectOption('512');
    const canvas=q('ts-traffic');
    await canvas.scrollIntoViewIfNeeded();
    const box=await canvas.boundingBox();
    assert(box?.width);
    const before=await q('position').innerText();
    let jump;
    for (let bin=0;bin<96;bin++) {
        const x=(bin+.5)*box.width/96;
        await page.mouse.move(box.x+x,box.y+box.height/2);
        const pair=/Seek pair (\d+)/.exec(await canvas.getAttribute('title') || '');
        if (pair && !before.match(new RegExp('\\bPair '+pair[1]+'\\b'))) {
            jump={x,pair:Number(pair[1])};
            break;
        }
    }
    assert(jump,'The selected original video PID should offer a packet jump');
    await canvas.click({position:{x:jump.x,y:box.height/2}});
    await page.waitForFunction(pair=>Number(/Pair (\d+)/.exec(document.querySelector('#position').textContent)?.[1])===pair,jump.pair);
    if (await q('deck-setup[aria-expanded=false]').isVisible()) await q('deck-setup').click();
    await q('ts-video-b').selectOption('101:256');
    await ready('b',101,256);
    await map.waitFor({state:'hidden'});

    // Same name, program and PID as the first B selection. Decoding still
    // works, but two slices per PES are outside the verified picture map.
    await load('b',multiSlice);
    await ready('b',202,512);
    await compare();
    await q('ts-tab-overview').click();
    await map.getByText(`A · Program 101 · Video PID 256 · ${count}/${count} samples located`).waitFor();
    assert.equal(await map.getByText(/B · Program/).count(),0);
    console.log('PASS imported TS packet navigation, program invalidation and uncertain replacement');
}

evidence().then(()=>{
    if (!process.argv.includes('--evidence-only')) return require('./local-player.cjs')(browser,'empty');
}).catch(error=>{console.error(error);process.exitCode=1;});
