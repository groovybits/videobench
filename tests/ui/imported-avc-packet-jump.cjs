// SPDX-License-Identifier: LGPL-2.1-or-later
const assert=require('node:assert/strict');
const {execFileSync}=require('node:child_process');
const {readFileSync}=require('node:fs');
const {createHash}=require('node:crypto');

const count=24;
const source=(...args)=>execFileSync('ffmpeg',['-nostdin','-v','error',
    '-f','lavfi','-i','testsrc2=size=320x180:rate=24:duration=1,setparams=range=tv:color_primaries=bt709:color_trc=bt709:colorspace=bt709',
    ...args,'-c:v','libx264','-threads:v','1','-bf','2','-f','mpegts','pipe:1']);
const withAudio=(program,pid,slices)=>source('-f','lavfi','-i','sine=frequency=440:duration=1',
    '-map','0:v','-map','1:a','-c:a','aac','-pes_payload_size','0',
    '-x264-params','b-adapt=0:slices='+slices,'-mpegts_service_id',String(program),'-streamid','0:'+pid);
function flagAudio(bytes) {
    const probe=type=>JSON.parse(execFileSync('ffprobe',['-v','error','-select_streams',type,
        '-show_packets','-show_entries','packet=pts,pos','-of','json','pipe:0'],{input:bytes})).packets;
    const ticks=probe('v').map(row=>Number(row.pts)).sort((a,b)=>a-b);
    const audio=probe('a').find(({pts,pos})=>pts>ticks[6] && pts<ticks[10] &&
        !ticks.includes(Number(pts)) && (bytes[Number(pos)+3]&32) && bytes[Number(pos)+4]>0);
    assert(audio,'Expected an audio PES with an adaptation field between picture timestamps');
    bytes[Number(audio.pos)+5]|=128;
    return {audio,ticks};
}
const reference=withAudio(101,256,1);
const {audio,ticks}=flagAudio(reference);
const audioPair=ticks.findLastIndex(tick=>tick<=Number(audio.pts))+1;
const picturePTS=ticks[audioPair-1];
const toUS=pts=>Math.round(pts*100/9);
const pictureTimeUs=toUS(picturePTS)-toUS(ticks[0]);
assert(ticks[0]>0 && picturePTS<Number(audio.pts) && Number(audio.pts)<ticks[audioPair]);
const mux=source('-map','0:v','-map','0:v','-x264-params','b-adapt=0:slices=1',
    '-streamid','0:256','-streamid','1:512','-program','program_num=101:st=0','-program','program_num=202:st=1');
const multiSlice=withAudio(202,512,2);
flagAudio(multiSlice);
const file=(bytes,name='import.ts')=>new File([bytes],name,{type:'video/mp2t'});

const savedReport=JSON.stringify({
    source_sha256:[reference,mux].map(bytes=>createHash('sha256').update(bytes).digest('hex')),
    alignment:{reference_count:count,candidate_count:count,
        pairs:ticks.map((_,i)=>[i,i,0]),times_us:[0,1].map(()=>ticks.map(tick=>Math.round((tick-ticks[0])*100/9)))},
    models:{neg:'vmaf_v0.6.1neg',v1:'vmaf_v1.0.16_3d0h',legacy:'vmaf_v0.6.1'},
    vmaf_alias:'neg',working:{sources:[[320,180],[320,180]],target:[320,180],
        kernel:'bicubic',assumed709:[false,false]},
    frames:ticks.map((_,frameNum)=>({frameNum,metrics:{neg:80,vmaf:80,v1:80,legacy:83,
        cambi:1,cambi_source:.5,cambi_full_reference:.5,psnr_y:49,psnr_cb:48,psnr_cr:47,float_ssim:.97}}))
});

async function evidence() {
    const {selectTransportVideo,verifiedImportedAVCMap,createPacketMeter}=await import('../../lab/videobench/transport-picture.js');
    const {audioDiscontinuityFinding,setPacketPictureContext}=await import('../../lab/videobench/packet-finding.js');
    const {transportClock}=await import('../../lab/videobench/transport.js');
    const {measurementRows}=await import('../../lab/videobench/gsi-browser.js');
    const {nativeQuality}=await import('../../lab/videobench/quality.js');
    assert.equal(nativeQuality(savedReport).count,count);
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
    assert.deepEqual(directEvidence.decodedTimes,ticks.map(toUS));
    assert.equal(directMap.picturePackets.length,count);
    assert.equal(directMap.times[audioPair-1],pictureTimeUs);
    assert.equal(directMap.picturePackets[audioPair-1][1],picturePTS);
    const meter=createPacketMeter(direct.size);
    meter.push(reference);
    const data=meter.finish(), samples=directMap.times.map(timeUs=>({timeUs}));
    const result={sequences:[samples,samples],metadata:[{decoded:count},{decoded:count}],
        pairs:samples.map((_,i)=>({reference:i,candidate:i}))};
    const job={file:direct,data,program:101,videoPID:256,byPID:new Map(data.pids.map(row=>[row.pid,row]))};
    setPacketPictureContext(result,{file:direct,clock:transportClock(directMap,{rebaseAbsolutePTS:true}),
        audioDiscontinuity:directMap.audioDiscontinuity},'a');
    const event=audioDiscontinuityFinding('a',job,result);
    assert.equal(event.pair,audioPair-1);
    assert.ok(event.text.includes('PTS '+audio.pts+' (90 kHz)'));
    const rows=measurementRows({result,mux:{a:{...data,tail:data.tail_bytes}},audioEvents:{a:event}});
    assert.deepEqual(rows.find(row=>row.id==='transport.audio.a')?.source,
        {tab:'ts',side:'a',kind:'audio-discontinuity'});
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
    const uncertainMeter=createPacketMeter(uncertain.size);
    uncertainMeter.push(multiSlice);
    assert.equal(uncertainMeter.finish().discontinuities,1);
    console.log('PASS decoder clock evidence, verified audio reading, and saved report fixture');
    console.log(`Audio PTS ${audio.pts} selects picture PTS ${picturePTS} (90 kHz), `+
        `pair ${audioPair} at ${pictureTimeUs} µs from first PTS ${ticks[0]}`);
}

async function browser(page) {
    const q=id=>page.locator('#'+id);
    const input=(side,buffer)=>({name:side+'.ts',mimeType:'video/mp2t',buffer});
    const load=(side,bytes)=>q(side).setInputFiles(input(side,bytes));
    const ready=(side,program,pid)=>page.waitForFunction(({side,title})=>
        document.querySelector('#ready-'+side).dataset.state==='loaded' &&
        document.querySelector('#name-'+side).title===title,
        {side,title:'Program '+program+' · Video PID '+pid});
    const map=q('ts-picture-map');
    const scanned=(side,bytes)=>q('report-mux-'+side).locator('button').filter({
        hasText:' · '+(bytes.length/188).toLocaleString()+' packets · '
    }).waitFor({state:'attached'});
    const waitPair=pair=>page.waitForFunction(
        pair=>Number(/Pair (\d+)/.exec(document.querySelector('#position').textContent)?.[1])===pair,pair);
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

    const title='Generated packet evidence';
    const savedPair=8, savedPairCount=Number(await q('count').textContent());
    await q('timeline').fill(String(savedPair));
    await waitPair(savedPair);
    await q('show-tapes').click();
    await q('tape-title').fill(title);
    await q('save-tape').click();
    const saved=q('local-tapes').locator('article').filter({hasText:title});
    await saved.getByRole('button',{name:'Report ↓',exact:true}).waitFor({timeout:15000});
    assert.match(await saved.textContent(),/saved preview/);
    const [download]=await Promise.all([
        page.waitForEvent('download'),saved.getByRole('button',{name:'Save recipe',exact:true}).click()
    ]);
    const recipe={name:'tape-recipe.json',mimeType:'application/json',buffer:readFileSync(await download.path())};
    const manifest=JSON.parse(recipe.buffer);
    for (const key of ['report','packets','picture','quality','vmaf']) assert(!Object.hasOwn(manifest,key),key);
    page.once('dialog',dialog=>dialog.type()==='confirm' &&
        dialog.message().startsWith('Replace the working decks with this recipe?') ? dialog.accept() : dialog.dismiss());
    await q('tape-relink').setInputFiles([input('b',mux),recipe,input('a',reference)]);
    await q('tape-window').waitFor({state:'hidden'}).catch(async cause=>{
        const detail=await q('tape-relink-status').textContent();
        throw new Error('Verified tape relink failed. '+detail,{cause});
    });
    await ready('a',101,256);
    await ready('b',202,512);
    assert(await q('results').isHidden());
    assert(await q('tape-review').isHidden());
    // A fresh scan may already show the independent audio discontinuity.
    // Pair controls and locations cannot return before a new comparison.
    assert.equal(await map.locator('input,button').count(),0);
    assert.doesNotMatch(await map.textContent(),/Selected TS pictures|samples located|Go to pair/);
    if (await map.isVisible()) assert.match(await map.textContent(),/audio.*discontinuity/i);
    await scanned('a',reference);
    await scanned('b',mux);
    await compare();
    await map.getByText(`A · Program 101 · Video PID 256 · ${count}/${count} samples located`).waitFor();
    await map.getByText(`B · Program 202 · Video PID 512 · ${count}/${count} samples located`).waitFor();

    await q('tab-report').click();
    if (await q('reading-details').getAttribute('open')===null)
        await q('reading-details').locator('summary').click();
    const event=page.locator('[data-reading="transport.audio.a"]');
    const assertAudioSeek=async()=>{
        await waitPair(audioPair);
        assert.equal(await q('clock-a').textContent(),`A ${audioPair} · ${(pictureTimeUs/1e6).toFixed(3)} s`);
        const picture=map.getByText(/^A · Program 101 · Video PID 256/).locator('xpath=following-sibling::p[1]');
        assert.match(await picture.textContent(),new RegExp('^Sample '+audioPair+' · PTS '+picturePTS+' · Packet '));
    };
    await event.getByRole('button',{name:/^Audio discontinuity A/}).press('Enter');
    const finding=await q('ts-finding').textContent();
    assert.match(finding,/Audio discontinuity flag · Program 101 · PID 257/);
    assert.ok(finding.includes('PTS '+audio.pts+' (90 kHz)'));
    await q('ts-tab-overview').click();
    await assertAudioSeek();
    await map.getByRole('slider',{name:'Seek matched TS pictures'}).fill('1');
    await waitPair(1);
    const packetJump=map.getByRole('button',{name:'Go to pair '+audioPair,exact:true});
    await packetJump.press('Space');
    await assertAudioSeek();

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
    await waitPair(jump.pair);
    if (await q('deck-setup[aria-expanded=false]').isVisible()) await q('deck-setup').click();
    await q('ts-video-b').selectOption('101:256');
    await ready('b',101,256);
    await map.getByText(/B · Program 202 · Video PID 512/).waitFor({state:'hidden'});
    await map.getByRole('button',{name:/^Go to pair/}).waitFor({state:'hidden'});

    // The switch above changes only the selection in the same multiplex.
    // Reopening the saved tape must restore its program before seeking.
    await q('show-tapes').click();
    page.once('dialog',dialog=>dialog.type()==='confirm' &&
        /^(Replace the working tape and both decks|Replace the current decks and report)\?/.test(dialog.message())
        ? dialog.accept() : dialog.dismiss());
    await saved.getByRole('button',{name:'Load',exact:true}).click();
    await q('tape-window').waitFor({state:'hidden'});
    await ready('a',101,256);
    await ready('b',202,512);
    const review=q('tape-review');
    await review.getByRole('button',{name:'View saved pair',exact:true}).click();
    await review.getByRole('status').filter({
        hasText:'Showing pair '+savedPair+' on the matching preview.'
    }).waitFor({timeout:30000});
    await waitPair(savedPair);
    await q('tab-ts').click();
    await q('ts-tab-overview').click();
    const restored=map.getByText(`B · Program 202 · Video PID 512 · ${count}/${count} samples located`,{exact:true});
    await restored.waitFor();
    await map.getByText(`Selected TS pictures · ${savedPairCount}/${savedPairCount} pairs located`,{exact:true}).waitFor();
    await map.getByRole('slider',{name:'Seek matched TS pictures'}).fill(String(savedPair+1));
    await waitPair(savedPair+1);
    const packet=Number(/Packet (\d+)/.exec(await restored.locator('xpath=following-sibling::p[1]').innerText())?.[1]);
    assert(Number.isInteger(packet) && packet*188<mux.length,'Expected a located packet in the original multiplex');
    assert.equal(mux.readUInt16BE(packet*188+1)&8191,512);

    // Same name, program and PID as the first B selection. Decoding still
    // works, but two slices per PES are outside the verified picture map.
    assert.notEqual(multiSlice.length,mux.length,'Replacement must have a distinct packet count');
    await q('ts-scan-b').setInputFiles(input('b',multiSlice));
    await ready('b',202,512);
    await scanned('b',multiSlice);
    await scanned('a',reference);
    assert(await q('results').isHidden());
    assert.equal(await map.getByText(/B · Program/).count(),0);
    await compare();
    await q('ts-tab-overview').click();
    await map.getByText(`A · Program 101 · Video PID 256 · ${count}/${count} samples located`).waitFor();
    assert.equal(await map.getByText(/B · Program/).count(),0);
    const unavailable=map.locator('p').filter({hasText:/^B · Audio discontinuity · Picture unavailable/});
    await unavailable.waitFor();
    assert.equal(await unavailable.getByRole('button').count(),0);
    const scrub=map.getByRole('slider',{name:'Seek matched TS pictures'});
    await scrub.press('Home');
    await waitPair(1);
    await scrub.press('ArrowRight');
    await waitPair(2);
    const nextControl = page.context().browser().browserType().name()==='webkit' ? 'Alt+Tab' : 'Tab';
    await page.keyboard.press(nextControl);
    assert.ok(await packetJump.evaluate(button=>button===document.activeElement));
    await page.keyboard.press(nextControl);
    assert.equal(await unavailable.evaluate(row=>row.contains(document.activeElement)),false);
    await waitPair(2);

    // Establish a noninitial position on the replacement comparison.
    await q('tab-report').click();
    if (await q('reading-details').getAttribute('open')===null)
        await q('reading-details').locator('summary').click();
    assert.equal(await page.locator('[data-reading="transport.audio.b"]').count(),0);
    await event.getByRole('button',{name:/^Audio discontinuity A/}).click();
    await waitPair(audioPair);
    const comparison=()=>Promise.all(['count','position','clock-a','clock-b','quality'].map(id=>q(id).textContent()));
    const current=await comparison();
    await q('tab-vmaf').click();
    await q('vmaf-inspect').click();
    await q('vmaf-file').setInputFiles({name:'quality.json',mimeType:'application/json',buffer:Buffer.from(savedReport)});
    await q('vmaf-feedback[data-state=error]').waitFor();
    assert.match(await q('vmaf-state').textContent(),/Report does not match deck B/);
    assert(await q('vmaf-readings').isHidden());
    await q('vmaf-close').click();
    await q('tab-report').click();
    assert(await q('file-quality').isHidden());
    assert.deepEqual(await comparison(),current);
    console.log('PASS Tape Set relink and per-deck rescans, verified packet jumps, and stale score rejection');
}

evidence().then(()=>{
    if (!process.argv.includes('--evidence-only')) return require('./local-player.cjs')(browser,'empty');
}).catch(error=>{console.error(error);process.exitCode=1;});
