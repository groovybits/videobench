// SPDX-License-Identifier: LGPL-2.1-or-later
// Transfer a measured two-rate tape through the browser's save and relink controls.
'use strict';
const assert=require('node:assert/strict');
const {readFileSync,mkdtempSync,writeFileSync,rmSync}=require('node:fs');
const {tmpdir}=require('node:os');
const {join}=require('node:path');
const {spawnSync}=require('node:child_process');
const {createHash}=require('node:crypto');
const {quick}=require('./encoder-panels.cjs');

const q=(page,id)=>page.locator('#'+id);
const rates=[750,4000];
const cues=['0.25','0.375'];
const aCue='0.125', span='1';

function probe(output,track,label) {
    const dir=mkdtempSync(join(tmpdir(),'videobench-portable-'));
    try {
        const path=join(dir,'export.mp4');
        writeFileSync(path,output.buffer);
        const result=spawnSync('ffprobe',['-v','error','-select_streams','v:0','-count_frames',
            '-show_entries','stream=codec_name,width,height,nb_read_frames,duration:packet=size',
            '-show_packets','-of','json',path],{encoding:'utf8',maxBuffer:16*1024*1024});
        assert.equal(result.status,0,`${label} ffprobe failed: ${result.error || result.stderr}`);
        const data=JSON.parse(result.stdout), stream=data.streams?.[0];
        assert(stream,`${label} has no video stream`);
        assert.equal(stream.codec_name,'h264',`${label} codec`);
        assert.deepEqual([stream.width,stream.height,Number(stream.nb_read_frames)],
            [track.width,track.height,track.frames],`${label} decoded dimensions and pictures`);
        const duration=Number(stream.duration);
        const sizes=data.packets.map(packet=>Number(packet.size));
        assert(Number.isFinite(duration) && duration>0 && sizes.length>0 &&
            sizes.every(size=>Number.isSafeInteger(size) && size>0),`${label} invalid packet evidence`);
        const bytes=sizes.reduce((sum,size)=>sum+size,0);
        const kbps=bytes*8/duration/1000;
        assert(Number.isFinite(kbps) && kbps>0,`${label} invalid measured rate`);
        console.log(`${label} ${output.name}: ${track.targetKbps} kb/s target, ${kbps.toFixed(2)} kb/s coded video (${bytes} bytes / ${duration} s)`);
    } finally {
        rmSync(dir,{recursive:true,force:true});
    }
}

async function manualPreview(page) {
    await q(page,'options-open').click();
    await q(page,'auto-preview').uncheck();
    await q(page,'options-close').click();
}

async function download(page,button) {
    const [file]=await Promise.all([page.waitForEvent('download'),button.click()]);
    return {name:file.suggestedFilename(),buffer:readFileSync(await file.path())};
}

async function relink(page,files) {
    const [picker]=await Promise.all([
        page.waitForEvent('filechooser'),q(page,'tape-relink-pick').click()
    ]);
    assert(picker.isMultiple());
    await picker.setFiles(files);
}

async function mobileReachable(page,ids,dialog=false) {
    assert.deepEqual(page.viewportSize(),{width:390,height:844});
    for (const item of ids) {
        const id=typeof item==='string' ? item : 'Save recipe';
        const control=typeof item==='string' ? q(page,item) : item;
        assert(await control.isVisible(),`${id} is hidden`);
        await control.scrollIntoViewIfNeeded();
        const state=await control.evaluate((el,dialog)=>{
            const r=el.getBoundingClientRect();
            const hit=document.elementFromPoint(r.left+r.width/2,r.top+r.height/2);
            const panel=document.querySelector('#tape-window');
            return {left:r.left,right:r.right,top:r.top,bottom:r.bottom,
                hit:!!hit && (hit===el || el.contains(hit)),
                pageWidth:document.documentElement.scrollWidth,
                panelOverflow:dialog && panel.scrollWidth>panel.clientWidth};
        },dialog);
        assert(state.left>=0 && state.right<=390 && state.top>=0 && state.bottom<=844 && state.hit,
            `${id} is not reachable: ${JSON.stringify(state)}`);
        assert(state.pageWidth<=390 && !state.panelOverflow,`${id} horizontal overflow: ${JSON.stringify(state)}`);
    }
}

require('./local-player.cjs')(async(page,fixture)=>{
    const url=page.url();
    await page.goto(url+'#avc-preview');
    await page.reload();
    await q(page,'avc-control').check();
    await manualPreview(page);

    const movie=(name,buffer)=>({name,mimeType:'video/mp4',buffer});
    const master=movie('Generated master.mp4',readFileSync(fixture('a.mp4')));
    const originalB=movie('Generated original B.mp4',readFileSync(fixture('b.mp4')));
    await q(page,'a').setInputFiles(master);
    await q(page,'b').setInputFiles(originalB);
    await q(page,'encoder-open').click();
    await quick(page);
    await q(page,'second-bitrate').fill(String(rates[0]));
    await q(page,'encoder-run').click();
    await page.getByRole('button',{name:'Save both in TapeDeck…',exact:true}).waitFor({timeout:30000})
        .catch(async cause=>{
            throw new Error('Two browser encodes unavailable. '+await q(page,'encoder-status').textContent(),{cause});
        });
    const outputs=[];
    for (const [i,rate] of rates.entries()) {
        const button=page.getByRole('button',{name:`Save B${i+1} · ${rate} kb/s`,exact:true});
        const {name,buffer}=await download(page,button);
        assert(name.endsWith(`-${rate}k.mp4`),name);
        outputs.push(movie(name,buffer));
    }
    assert(!outputs[0].buffer.equals(outputs[1].buffer));
    await q(page,'encoder-close').click();

    await q(page,'start-a').fill(aCue);
    await q(page,'span').fill(span);
    await q(page,'span').blur();
    for (const [i,cue] of cues.entries()) {
        await q(page,'variant').selectOption(String(i));
        await q(page,'start-b').fill(cue);
        await q(page,'compare').click();
        await q(page,'results').waitFor({timeout:30000});
        assert.notEqual(await q(page,'quality').textContent(),'');
    }

    const title='Portable measured bitrate pair';
    await page.setViewportSize({width:390,height:844});
    await mobileReachable(page,['variant','show-tapes']);
    await q(page,'show-tapes').click();
    await q(page,'tape-title').fill(title);
    await mobileReachable(page,['save-pair','tape-relink-pick'],true);
    await q(page,'save-pair').click();
    const saved=q(page,'local-tapes').locator('article').filter({hasText:title});
    for (const i of [1,2]) await saved.getByRole('button',{name:`B${i} report ↓`,exact:true}).waitFor();
    assert.match(await saved.innerText(),/B1 ·[^\n]*Start 0\.25 s · Archived comparison[\s\S]*B2 selected ·[^\n]*Start 0\.375 s · Archived comparison/);
    await mobileReachable(page,[saved.getByRole('button',{name:'Save recipe',exact:true})],true);
    const exported=await download(page,saved.getByRole('button',{name:'Save recipe',exact:true}));
    const recipe={...exported,mimeType:'application/json'};
    const manifest=JSON.parse(recipe.buffer);
    assert.equal(manifest.run.active,1);
    assert.deepEqual(manifest.run.tracks.map(t=>[t.targetKbps,t.cue]),rates.map((rate,i)=>[rate,cues[i]]));
    for (const entry of [manifest,manifest.run,...manifest.run.tracks]) {
        for (const key of ['report','previewKey','vmaf','quality','measurement','graph']) {
            assert(!Object.hasOwn(entry,key),`Recipe contains saved ${key}`);
        }
    }

    const cross=process.env.VIDEOBENCH_CROSS_ENGINE==='1';
    const sourceWebKit=process.env.VIDEOBENCH_WEBKIT==='1';
    const mobileWebKit=cross ? !sourceWebKit : sourceWebKit;
    const {webkit,chromium}=require('playwright');
    const target=cross ? await (mobileWebKit ?
        webkit.launch({executablePath:process.env.WEBKIT_PATH}) :
        chromium.launch({executablePath:process.env.CHROME_PATH,args:['--mute-audio',
            '--disable-background-networking','--disable-extensions','--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE 127.0.0.1']})) :
        page.context().browser();
    let context;
    try {
        context=await target.newContext({
            viewport:{width:390,height:844},
            isMobile:mobileWebKit,hasTouch:mobileWebKit,serviceWorkers:'block'
        });
        const other=await context.newPage();
        const errors=[];
        other.on('pageerror',e=>errors.push(e.message));
        other.setDefaultTimeout(6500);
        const origin=new URL(url).origin;
        await other.route('**/*',route=>new URL(route.request().url()).origin===origin ?
            route.continue() : route.abort());
        await other.goto(url);
        await manualPreview(other);
        await q(other,'show-tapes').click();
        await q(other,'local-tapes').getByText('No tapes saved yet.',{exact:true}).waitFor();
        await mobileReachable(other,['tape-relink-pick'],true);
        await relink(other,[outputs[1],originalB,recipe,master,outputs[0]]);
        await q(other,'tape-window').waitFor({state:'hidden',timeout:15000}).catch(async cause=>{
            throw new Error('Portable relink did not open. '+await q(other,'tape-relink-status').textContent(),{cause});
        });
        assert.match(await q(other,'status').textContent(),/B2 selected\. Switch B1\/B2 in the take selector\. Saved cues restored\. No archived scores or ratings loaded\. Use Compare clips for fresh measurements at these cues\./);
        assert.equal(await q(other,'variant').locator('option').count(),2);
        await q(other,'tape-take-b').locator('option').filter({hasText:originalB.name}).waitFor({state:'attached'});
        await mobileReachable(other,['variant','tape-take-b','show-tapes']);

        const checkDecks=async i=>{
            assert.equal(await q(other,'variant').inputValue(),String(i));
            assert.equal(await q(other,'name-a').textContent(),master.name);
            assert.equal(await q(other,'name-b').textContent(),outputs[i].name);
            assert.equal(await q(other,'start-a').inputValue(),aCue);
            assert.equal(await q(other,'start-b').inputValue(),cues[i]);
            for (const id of ['span','span-seconds']) assert.equal(await q(other,id).inputValue(),span);
            for (const id of ['results','tape-review']) assert(await q(other,id).isHidden(),id);
            for (const id of ['count','quality','quality-mean','report-quality']) {
                assert.equal(await q(other,id).textContent(),'',id);
            }
            assert(await q(other,'blind-open').isDisabled());
        };
        await checkDecks(1);
        await q(other,'variant').selectOption('0');
        await checkDecks(0);
        await q(other,'variant').selectOption('1');
        await checkDecks(1);

        const measure=async i=>{
            const label=`B${i+1}`;
            // The relink maps the active B and the other slot by digest, not by picker order.
            const slot=i===manifest.run.active?'b':'other';
            const identity=manifest.files[manifest.slots[slot]];
            assert(identity,`${label} recipe file identity missing`);
            assert.equal(identity.bytes,outputs[i].buffer.length,`${label} file size`);
            assert.equal(identity.sha256,createHash('sha256').update(outputs[i].buffer).digest('hex'),
                `${label} file digest`);
            assert.equal(await q(other,'variant').inputValue(),String(i));
            assert.equal(await q(other,'name-b').textContent(),outputs[i].name);
            assert.equal(manifest.run.tracks[i].targetKbps,rates[i],`${label} requested rate`);
            probe(outputs[i],manifest.run.tracks[i],label);
            await q(other,'compare').click();
            await q(other,'results').waitFor({timeout:30000}).catch(async cause=>{
                throw new Error(`${label} comparison did not finish. ${await q(other,'status').textContent()}`,{cause});
            });
            const count=Number(await q(other,'count').textContent());
            assert(count>0,`${label} has no measured pairs. ${await q(other,'status').textContent()}`);
            assert.equal(await q(other,'name-b').textContent(),outputs[i].name);
            assert.match(await q(other,'report-run').locator('strong').textContent(),
                new RegExp(`^${label} selected · ${rates[i]} kb/s target · .* · ${count} pairs`));

            const {buffer}=await download(other,q(other,'download'));
            const [header,...rows]=buffer.toString('utf8').trim().split(/\r?\n/);
            assert.match(header,/^a_sample,b_sample,a_time_us,b_time_us,/);
            assert.equal(rows.length,count,`${label} CSV pair count`);
            const times=rows.map(row=>row.split(',').slice(2,4).map(Number));
            for (const [side,cue] of [aCue,cues[i]].entries()) {
                const start=Number(cue)*1e6, end=start+Number(span)*1e6;
                assert(times.every(pair=>pair[side]>=start && pair[side]<=end),
                    `${label} CSV times outside deck ${'AB'[side]}'s stored window`);
            }
            return times;
        };
        const b2=await measure(1);
        await q(other,'variant').selectOption('0');
        await checkDecks(0);
        assert.notDeepEqual(await measure(0),b2,'B1 reused the B2 pair clocks');

        const comparison=async()=>({
            visible:await q(other,'results').isVisible(),
            report:await q(other,'report-run').textContent(),
            pairs:await q(other,'count').textContent(),
            decks:await other.locator('#name-a, #name-b').allTextContents(),
            starts:await other.locator('#start-a, #start-b, #span').evaluateAll(inputs=>inputs.map(input=>input.value)),
            takes:await other.locator('#variant, #tape-take-a, #tape-take-b').evaluateAll(menus=>menus.map(menu=>[
                menu.value,Array.from(menu.options,option=>[option.value,option.text,option.disabled])
            ]))
        });
        const before=await comparison();
        // Reject incorrect B2 bytes, then cancel the verified retry while B1 is measured.
        const wrong=Buffer.from(outputs[1].buffer);
        wrong[Math.floor(wrong.length/2)]^=0xff;
        await q(other,'show-tapes').click();
        const relinkStatus=q(other,'tape-relink-status');
        await relink(other,[outputs[0],master,recipe,{...outputs[1],buffer:wrong},originalB]);
        await relinkStatus.filter({hasText:'Missing or mismatched selected file for tape slot b.'})
            .waitFor({timeout:15000});
        assert(await q(other,'tape-window').isVisible());
        assert.deepEqual(await comparison(),before,'incorrect relink changed the measured B1 comparison');

        const [prompt]=await Promise.all([
            other.waitForEvent('dialog').then(async dialog=>{
                await dialog.dismiss();
                return dialog.message();
            }),
            relink(other,[outputs[0],master,recipe,outputs[1],originalB])
        ]);
        assert.match(prompt,/^Replace the working decks with this recipe\?/);
        await relinkStatus.filter({hasText:'Recipe cancelled. The current decks are unchanged.'}).waitFor();
        await q(other,'close-tapes').click();
        assert.deepEqual(await comparison(),before,'cancelled relink changed the measured B1 comparison');
        assert.deepEqual(errors,[]);
    } finally {
        if(cross) await target.close();
        else await context?.close();
    }
    console.log('PASS portable two-rate relink measures B2 then B1 independently and preserves B1 after a mismatch and cancelled retry');
},'video');
