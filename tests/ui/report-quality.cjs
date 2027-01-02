// Exercise the actual scorer with two generated clips and a shorter preview.
const assert=require('node:assert/strict');
const {execFileSync}=require('node:child_process');
const {createHash}=require('node:crypto');
const {readFileSync}=require('node:fs');

const digest=path=>createHash('sha256').update(readFileSync(path)).digest('hex');

function decodedTimes(path) {
    const {frames}=JSON.parse(execFileSync('ffprobe',['-v','error','-select_streams','v:0',
        '-show_entries','frame=best_effort_timestamp_time','-of','json',path]));
    const times=frames.map(frame=>Math.round(Number(frame.best_effort_timestamp_time)*1e6));
    return times.map(time=>time-times[0]);
}

const run=()=>require('./local-player.cjs')(async(page,file)=>{
    const q=id=>page.locator('#'+id);
    const text=id=>q(id).textContent();
    let passes=0, comparing=false;
    const countScoring=worker=>{
        if (!comparing && worker.url().includes('quality-worker.js')) passes++;
    };
    page.on('worker',countScoring);
    async function compare() {
        comparing=true;
        try {
            await q('compare').click();
            await q('results').waitFor({timeout:30000});
        } finally { comparing=false; }
    }
    const errors=[];
    page.on('pageerror',error=>errors.push(error.message));
    // Use a leading edit on A and the browser's local file decoder for both decks.
    const edited=file('edited-a.mov');
    execFileSync('ffmpeg',['-nostdin','-v','error','-n','-itsoffset','0.25',
        '-i',file('a.mp4'),'-map','0:v:0','-c:v','copy','-use_editlist','1',edited]);
    async function disableAutomaticAnalysis() {
        await q('options-open').click();
        for(const id of ['auto-preview','auto-audio','auto-vmaf']) await q(id).uncheck();
        await q('options-close').click();
    }
    await disableAutomaticAnalysis();
    await q('a').setInputFiles(edited);
    const selectedTake=file('b.mp4');
    // Re-encode only B and keep the original take with the same display name.
    const reencoded=file('reencoded.mp4');
    execFileSync('ffmpeg',['-nostdin','-v','error','-n','-i',selectedTake,
        '-vf','scale=320:180','-an','-c:v','libx264','-crf','36','-threads','1',reencoded]);
    await q('b').setInputFiles([
        {name:'b.mp4',mimeType:'video/mp4',buffer:readFileSync(reencoded)},
        {name:'b.mp4',mimeType:'video/mp4',buffer:readFileSync(selectedTake)}
    ]);
    await q('variant').selectOption('1');
    await q('span').fill('1');
    // Dismiss the length hint before the next click so the layout can settle.
    await q('span').press('Enter');
    assert.equal(await q('span-seconds').inputValue(),'1');
    await q('tab-report').click();
    assert.equal(await q('tab-report').getAttribute('aria-selected'),'true');
    try {
        await compare();
    } catch (error) {
        const detail=[await text('status'),await text('placeholder'),await text('help'),...errors].filter(Boolean);
        throw new Error('Preview comparison did not produce a visible report. '+detail.join(' · '),{cause:error});
    }
    assert.match(await text('sampling-note'),/Local file decode/);
    assert(await q('file-quality').isHidden());
    const preview=await text('quality');
    await q('tab-vmaf').click();
    await q('vmaf-inspect').click();
    await q('vmaf-options').locator('summary').click();
    await q('vmaf-assume').check();
    await q('vmaf-run').click();
    await page.locator('#vmaf-feedback:is([data-state=success],[data-state=error])').waitFor({timeout:60000});
    assert.match(await text('vmaf-state'),/Both file digests match/);
    const [download]=await Promise.all([page.waitForEvent('download'),q('vmaf-json').click()]);
    const report=file('quality.json');
    await download.saveAs(report);
    const {frames,alignment,working,source_sha256}=JSON.parse(readFileSync(report));
    assert.deepEqual(source_sha256,[digest(edited),digest(selectedTake)]);
    assert.deepEqual(working.decks.map(deck=>deck.origin_us),[250000,0]);
    const mean=(key,precision=2)=>(frames.reduce((n,f)=>n+f.metrics[key],0)/frames.length).toFixed(precision);
    await q('vmaf-close').click();
    await q('tab-report').click();
    await q('file-quality').waitFor();
    assert.equal(await q('quality-model').inputValue(),'neg');
    assert.equal(await text('quality-lead'),'Similarity');
    assert.equal(await text('quality-mean'),mean('neg'));
    assert.equal(await text('quality-alt'),mean('v1'));
    assert.equal(await text('quality-legacy'),mean('legacy'));
    assert.equal(await text('quality-count'),String(frames.length));
    assert(+await text('count')<frames.length);
    assert.equal(await text('quality-coverage'),'A '+frames.length+'/'+alignment.reference_count+' · B '+frames.length+'/'+alignment.candidate_count);
    assert.match(await text('quality-context'),/BT.709 assumed for A and B.*640×360.*yuv420p/);
    if (await q('rewind').isEnabled()) await q('rewind').click();
    await q('show-stats').click();
    const metrics=frames[0].metrics;
    const overlay=()=>q('frame-stats').innerText();
    assert((await overlay()).includes('VMAF NEG '+metrics.neg.toFixed(2)),await overlay());
    assert((await overlay()).includes('SSIM '+metrics.float_ssim.toFixed(5)));
    assert((await overlay()).includes('PSNR Y/Cb/Cr dB '+['psnr_y','psnr_cb','psnr_cr'].map(k=>metrics[k].toFixed(2)).join('/')));
    await q('quality-model').selectOption('v1');
    assert((await overlay()).includes('VMAF v1 '+metrics.v1.toFixed(2)));
    await q('enlarge').click();
    if (page.viewportSize().width>=800) assert((await overlay()).includes('CAMBI A '+metrics.cambi_source.toFixed(3)));
    await page.locator('.monitor-close').click();
    assert.equal(await text('quality-lead'),'Perceptual');
    assert.equal(await text('quality-mean'),mean('v1'));
    assert.equal(await text('quality-alt'),mean('neg'));
    assert.equal(await text('quality'),preview);
    await q('quality-technical').locator('summary').click();
    assert.deepEqual(await q('quality-metrics').locator('dd').allTextContents(),
        ['psnr_y','psnr_cb','psnr_cr','float_ssim','cambi_full_reference','cambi_source','cambi']
            .map((key,i)=>mean(key,i<3?2:i===3?5:3)));
    for(const width of [1400,390,320]){
        await page.setViewportSize({width,height:850});
        if (process.env.QUALITY_REPORT_SHOT)
            await q('file-quality').screenshot({path:process.env.QUALITY_REPORT_SHOT+'-'+width+'.png'});
        assert(await q('file-quality').evaluate(el=>el.scrollWidth<=el.clientWidth+1),'quality overflow at '+width);
    }
    await page.emulateMedia({media:'print'});
    assert(await q('quality-model').isHidden());
    assert(await q('quality-mean').isVisible());
    assert.equal(await q('quality-mean').innerText(),mean('v1'));
    assert(await q('quality-metrics').isVisible());
    await page.emulateMedia({media:'screen'});
    await q('quality-graphs').click();
    await q('vmaf-inspect').click();
    await q('vmaf-file').setInputFiles(report);
    await page.locator('#vmaf-feedback[data-state=success]').waitFor();
    assert(frames.length<alignment.reference_count,'fixture must leave reference frames unscored');
    const state=await text('vmaf-state');
    assert(state.endsWith(`Scored pairs cover ${frames.length}/${alignment.reference_count} frames in A and ${frames.length}/${alignment.candidate_count} in B.`),state);
    const [reopened]=await Promise.all([page.waitForEvent('download'),q('vmaf-json').click()]);
    const roundTrip=file('quality-reopened.json');
    await reopened.saveAs(roundTrip);
    const saved=JSON.parse(readFileSync(roundTrip));
    assert.deepEqual(saved.alignment,alignment);
    assert.deepEqual(saved.frames,frames);
    await q('vmaf-close').click();
    const graph=q('vmaf-overview').locator('canvas');
    const graphClock=q('vmaf-overview').locator('.vm-clock');
    const select=async a=>{
        const {width,height}=await graph.boundingBox();
        await graph.click({position:{x:width*(a+.5)/alignment.reference_count,y:height/2}});
    };
    const clocks=()=>Promise.all(['a','b'].map(side=>text('clock-'+side)));
    const playhead=()=>q('timeline').inputValue();
    const picture=()=>q('image').evaluate(canvas=>canvas.toDataURL());
    await graph.waitFor();
    // B closes the gap left by A frame 15. Check the two resulting deck clocks.
    const row=alignment.pairs.findIndex(([a])=>a===16);
    assert(row>=0);
    assert.equal(alignment.pairs[row][1],15);
    const initialPlayhead=await playhead();
    await select(16);
    assert.notEqual(await playhead(),initialPlayhead);
    for (const [side,clock] of (await clocks()).entries()) {
        const index=side?15:16;
        assert(clock.endsWith((alignment.times_us[side][index]/1e6).toFixed(3)+' s'),clock);
    }
    const [aUs,bUs]=[alignment.times_us[0][16],alignment.times_us[1][15]];
    assert.equal(await graphClock.textContent(),`Preview · Source time (µs) · A ${aUs} / B ${bUs} · A 16 / B 15 · NEG ${frames[row].metrics.neg.toFixed(2)}`);

    const selected=await clocks();
    const selectedPlayhead=await playhead();
    const overview=await graph.elementHandle();
    const selectedReading=await overview.getAttribute('aria-valuetext');
    await q('tab-report').click();
    await overview.evaluate(canvas=>{
        canvas.dispatchEvent(new KeyboardEvent('keydown',{key:'ArrowLeft',bubbles:true}));
    });
    assert.equal(await overview.getAttribute('aria-valuetext'),selectedReading);
    assert.equal(await playhead(),selectedPlayhead);
    assert.deepEqual(await clocks(),selected);
    await overview.dispose();
    await q('tab-vmaf').click();
    // A 15 shares B 15's time but was omitted from B and has no scored partner.
    assert.equal(alignment.times_us[0][15],alignment.times_us[1][15]);
    await select(15);
    assert.match(await graphClock.textContent(),/Unpaired A frame 15 · No score/);
    const [sourceA,sourceB]=await clocks();
    assert(sourceA.endsWith((alignment.times_us[0][15]/1e6).toFixed(3)+' s'),sourceA);
    assert.equal(sourceB,'B —');
    const gapReading=await graphClock.textContent();
    await q('tab-report').click();
    await q('tab-vmaf').click();
    assert.equal(await graphClock.textContent(),gapReading);
    assert.deepEqual(await clocks(),[sourceA,sourceB]);
    await select(16);
    assert.deepEqual(await clocks(),selected);

    const [a,b]=alignment.pairs.at(-1);
    assert(alignment.times_us[0][a]>1e6);
    await select(a);
    assert.equal(await graphClock.textContent(),`Scored pair · Outside preview range · A ${a} / B ${b} · NEG ${frames.at(-1).metrics.neg.toFixed(2)}`);
    assert.deepEqual(await clocks(),selected);

    await page.setViewportSize({width:390,height:844});
    await q('graphs-open').press('Enter');
    assert.equal(await q('graphs-metric').inputValue(),'A · VMAF NEG');
    const scorePlot=q('graphs-plots').locator('canvas').first();
    const pairedPlayhead=await playhead();
    assert.equal(await q('graphs-position').inputValue(),'16');
    const focusMode=q('graphs-focus');
    assert(await q('graphs-close').evaluate(el=>el===document.activeElement));
    // Touch WebKit does not include every button in the default Tab cycle.
    // Use the visible button there and check sequential keyboard focus on desktop.
    const touch=process.env.VIDEOBENCH_WEBKIT==='1';
    if (touch) await focusMode.tap();
    else {
        await page.keyboard.press('Shift+Tab');
        assert(await focusMode.evaluate(el=>el===document.activeElement));
        await page.keyboard.press('Space');
    }
    assert.equal(await focusMode.getAttribute('aria-pressed'),'true');
    assert(await q('graphs-metric').isHidden());
    if (touch) await scorePlot.focus();
    else {
        await page.keyboard.press('Tab');
        assert(await q('graphs-close').evaluate(el=>el===document.activeElement));
        await page.keyboard.press('Tab');
    }
    assert(await scorePlot.evaluate(el=>el===document.activeElement));
    await page.keyboard.press('ArrowLeft');
    assert.equal(await q('graphs-position').inputValue(),'15');
    assert.equal(await scorePlot.getAttribute('aria-valuenow'),'15');
    assert.equal(await text('graphs-picture'),'Unpaired · A');
    assert.match(await text('graphs-region'),/No verified partner/);
    const [gapA,gapB]=await clocks();
    assert(gapA.endsWith((alignment.times_us[0][15]/1e6).toFixed(3)+' s'),gapA);
    assert.equal(gapB,'B —');
    await page.keyboard.press('ArrowRight');
    assert(await scorePlot.evaluate(el=>el===document.activeElement));
    assert.equal(await scorePlot.getAttribute('aria-valuenow'),'16');
    assert.equal(await playhead(),pairedPlayhead);
    assert.deepEqual(await clocks(),selected);
    const pairScoreReading=await q('graphs-plots').locator('output').first().textContent();
    assert.equal(pairScoreReading.trim().replace(/\s+/g,' '),
        (aUs/1e6).toFixed(6)+' s · '+Number(frames[row].metrics.neg.toFixed(3))+' points');

    await page.keyboard.press('End');
    assert.equal(await text('graphs-picture'),'Full-file score');
    assert.equal(await text('graphs-region'),'Outside preview range');
    assert.deepEqual(await clocks(),selected);
    const retiredScorePlot=await scorePlot.elementHandle();
    await page.keyboard.press('Escape');
    await q('graphs-view').waitFor({state:'hidden'});
    assert(await q('graphs-open').evaluate(el=>el===document.activeElement));

    await page.setViewportSize({width:1400,height:850});
    // Reopen the actual graph after stepping the player outside the dialog.
    await q('next').press('Enter');
    assert.equal(Number(await playhead()),Number(pairedPlayhead)+1);
    await q('graphs-open').press('Enter');
    assert.equal(await q('graphs-metric').inputValue(),'A · VMAF NEG');
    assert.equal(await scorePlot.getAttribute('aria-valuenow'),'17');
    await scorePlot.press('ArrowLeft');
    assert.equal(await scorePlot.getAttribute('aria-valuenow'),'16');
    assert.deepEqual(await clocks(),selected);
    await page.keyboard.press('Escape');
    await q('graphs-view').waitFor({state:'hidden'});
    assert(await q('graphs-open').evaluate(el=>el===document.activeElement));

    await q('tab-report').click();
    await page.waitForFunction(()=>!document.querySelector('#graphs-plots canvas'));
    async function rejectRetiredSeek() {
        const before=[await playhead(),await clocks(),await picture(),await overlay()];
        assert(await retiredScorePlot.evaluate(canvas=>!canvas.isConnected));
        await retiredScorePlot.dispatchEvent('keydown',{key:'Home'});
        assert.deepEqual([await playhead(),await clocks(),await picture(),await overlay()],before);
    }
    async function graphCSV(metric) {
        await q('graphs-metric').selectOption(metric);
        if (await q('graphs-range').getAttribute('open')===null)
            await q('graphs-range').locator('summary').click();
        const [csv]=await Promise.all([page.waitForEvent('download'),q('graphs-export').click()]);
        return readFileSync(await csv.path(),'utf8');
    }
    await q('graphs-open').click();
    const referenceCSV=await graphCSV('A · Mean luma');
    const oldTakeCSV=await graphCSV('B · Mean luma');
    const oldScoreCSV=await graphCSV('A · VMAF NEG');
    await q('graphs-close').click();
    await q('tab-vmaf').click();
    await q('vmaf-inspect').click();
    const lateReport=JSON.parse(readFileSync(report));
    const lateMetrics=lateReport.frames[0].metrics;
    lateMetrics.vmaf=lateMetrics.neg=lateMetrics.neg===0?1:0;
    // Hold only this file read while exercising the real variant handler.
    await page.evaluate(()=>{
        const read=File.prototype.text;
        File.prototype.text=function() {
            if (this.name!=='late-quality.json') return read.call(this);
            delete File.prototype.text;
            let release;
            const gate=new Promise(resolve=>{release=resolve;});
            const pending=gate.then(()=>read.call(this));
            window.finishQualityImport=async()=>{release();await pending;};
            return pending;
        };
    });
    await q('vmaf-file').setInputFiles({name:'late-quality.json',mimeType:'application/json',
        buffer:Buffer.from(JSON.stringify(lateReport))});
    await page.waitForFunction(()=>typeof window.finishQualityImport==='function');
    assert.equal(await q('vmaf-feedback').getAttribute('data-state'),'busy');
    // Deliver the take-selection event while the modal still owns focus.
    await q('variant').evaluate(select=>{
        select.value='0';
        select.dispatchEvent(new Event('change',{bubbles:true}));
    });
    assert.equal(await text('variant-count'),'B 1 / 2');
    assert.equal(await q('vmaf-feedback').getAttribute('data-state'),'ready');
    if (await q('vmaf-view').isVisible()) await q('vmaf-close').click();
    await q('tab-report').click();
    await compare();
    assert(await q('file-quality').isHidden());
    assert.equal(await text('quality-mean'),'');
    await q('graphs-open').click();
    const newTakeCSV=await graphCSV('B · Mean luma');
    assert.notEqual(newTakeCSV,oldTakeCSV);
    const newTakeClocks=await clocks();
    await page.evaluate(()=>window.finishQualityImport());
    assert.equal(await q('vmaf-feedback').getAttribute('data-state'),'ready');
    assert.equal(await graphCSV('B · Mean luma'),newTakeCSV);
    assert.equal(await graphCSV('A · Mean luma'),referenceCSV);
    assert.deepEqual(await clocks(),newTakeClocks);
    assert.equal(await q('graphs-metric').locator('option[value="A · VMAF NEG"]').count(),0);
    await q('graphs-close').click();
    await rejectRetiredSeek();

    // Score the alternate take, fail on its missing tags, then retry it.
    await q('tab-vmaf').click();
    await q('vmaf-inspect').click();
    assert.equal(await q('vmaf-assume').isChecked(),false);
    const scored=state=>page.locator('#vmaf-feedback[data-state='+state+']').waitFor({timeout:60000});
    await q('vmaf-run').click();
    await scored('error');
    assert.match(await text('vmaf-state'),/missing.*tag|tag.*missing/i);
    assert(await q('vmaf-readings').isHidden());
    await q('vmaf-close').click();
    await q('tab-report').click();
    if (await q('show-stats').getAttribute('aria-pressed')!=='true') await q('show-stats').click();
    assert.match(await overlay(),/No linked file score/);
    await q('graphs-open').click();
    assert.equal(await q('graphs-metric').locator('option[value="A · VMAF NEG"]').count(),0);
    await q('graphs-close').click();

    await q('tab-vmaf').click();
    await q('vmaf-inspect').click();
    if (await q('vmaf-options').getAttribute('open')===null) await q('vmaf-options').locator('summary').click();
    await q('vmaf-assume').check();
    await q('vmaf-run').click();
    await scored('success');
    const [retryDownload]=await Promise.all([page.waitForEvent('download'),q('vmaf-json').click()]);
    const retry=JSON.parse(readFileSync(await retryDownload.path()));
    assert.deepEqual(retry.source_sha256,[source_sha256[0],digest(reencoded)]);
    assert.notEqual(retry.source_sha256[1],source_sha256[1]);
    await q('vmaf-close').click();
    await q('tab-report').click();
    await q('graphs-open').click();
    assert.notEqual(await graphCSV('A · VMAF NEG'),oldScoreCSV);
    const [firstA,firstB]=retry.alignment.pairs[0];
    await q('graphs-position').fill(String(firstA));
    // Compact overlays show the chosen primary score. Extra lines are
    // available in the panel label even when they do not fit on the monitor.
    assert((await overlay()).includes('VMAF v1 '+retry.frames[0].metrics.v1.toFixed(2)),await overlay());
    const allStats=await q('frame-stats').getAttribute('aria-label');
    assert.match(allStats,new RegExp('Scored frames A '+(firstA+1)+' / B '+(firstB+1)));
    assert(allStats.includes('NEG '+retry.frames[0].metrics.neg.toFixed(2)),allStats);
    await q('graphs-close').click();
    await rejectRetiredSeek();

    await q('variant').selectOption('1');
    await q('file-quality').waitFor();
    assert.equal(await text('quality-mean'),mean('v1'));
    await rejectRetiredSeek();
    await retiredScorePlot.dispose();
    await q('graphs-open').click();
    assert.equal(await graphCSV('A · VMAF NEG'),oldScoreCSV);
    await q('graphs-position').fill('16');
    assert.deepEqual(await clocks(),selected);
    assert.equal(await q('graphs-plots').locator('output').first().textContent(),pairScoreReading);
    assert.equal(await text('graphs-picture'),(await text('position'))+' · B2');
    await q('graphs-close').click();

    await q('start-a').fill('0.125');
    await q('start-b').fill('0.083');
    await q('span').fill('2');
    await q('span').press('Enter');
    assert.equal(await q('span-seconds').inputValue(),'2');
    await compare();
    assert.match(await text('sampling-note'),/Local file decode/);
    await q('graphs-open').click();
    await q('graphs-metric').selectOption('A · VMAF NEG');
    const trimmedPlayhead=await playhead();
    const trimmedPicture=await picture();
    await q('graphs-position').fill('16');
    assert.equal(await text('graphs-picture'),(await text('position'))+' · B2');
    assert.notEqual(await playhead(),trimmedPlayhead);
    assert.notEqual(await picture(),trimmedPicture);
    // Each clock reports the preview's local sample number and its source time.
    // A begins at frame 3 and B at frame 2, yielding local sample 14 on both.
    for (const [side,clock] of (await clocks()).entries()) {
        const time=(alignment.times_us[side][side?15:16]/1e6).toFixed(3)+' s';
        assert.match(clock,/^[AB]\s+14\s+·/);
        assert(clock.endsWith(time),clock);
    }
    const plot=q('graphs-plots').locator('canvas').first();
    // Check the selected take's decoded presentation times independently of the report.
    const [ptsA,ptsB]=[edited,selectedTake].map(decodedTimes);
    assert.equal(ptsB.length+1,ptsA.length);
    const stamp=us=>(us/1e6).toFixed(6)+' s';
    const graphClocks=async (a,b)=>{
        assert.equal(await q('variant').inputValue(),'1');
        assert.equal(await q('graphs-position').inputValue(),String(a));
        assert.equal(await text('graphs-clock'),`A ${stamp(ptsA[a])}   B ${b===null?'—':stamp(ptsB[b])}`);
    };
    await graphClocks(16,15);
    await plot.press('ArrowLeft');
    await graphClocks(15,null);
    assert.match(await plot.getAttribute('aria-valuetext'),/No matching score/);
    assert.equal(await text('graphs-picture'),'Unpaired · A');
    assert.equal(await text('clock-b'),'B —');
    await plot.press('ArrowLeft');
    await graphClocks(14,14);
    await plot.press('ArrowRight');
    await graphClocks(15,null);
    await plot.press('ArrowRight');
    await graphClocks(16,15);
    assert.equal(await text('graphs-picture'),(await text('position'))+' · B2');

    assert(alignment.pairs.some(([a,b])=>a===17 && b===16));
    const pair16=Number(await playhead());
    await plot.press('ArrowRight');
    await graphClocks(17,16);
    assert.equal(Number(await playhead()),pair16+1);
    assert.match(await text('clock-a'),/A\s+15\s+·\s+0\.708 s$/);
    assert.match(await text('clock-b'),/B\s+15\s+·\s+0\.667 s$/);

    // The same report now has preview pictures through the end of both clips.
    assert.deepEqual([a,b],[alignment.reference_count-1,alignment.candidate_count-1]);
    const beforeEnd=await picture();
    await plot.press('End');
    assert.equal(await q('graphs-position').inputValue(),String(a));
    assert.equal(await playhead(),await q('timeline').getAttribute('max'));
    assert.equal(await text('graphs-picture'),(await text('position'))+' · B2');
    assert.notEqual(await picture(),beforeEnd);
    for (const [side,clock] of (await clocks()).entries()) {
        const time=(alignment.times_us[side][side?b:a]/1e6).toFixed(3)+' s';
        assert(clock.endsWith(time),clock);
    }
    await q('graphs-close').click();
    await q('tab-vmaf').click();
    const staleGraph=await graph.elementHandle();
    const staleReading=await staleGraph.getAttribute('aria-valuetext');
    await q('tab-report').click();
    // Preserve B's display name while changing the selected file's bytes.
    await q('b').setInputFiles({name:'b.mp4',mimeType:'video/quicktime',buffer:readFileSync(edited)});
    assert(await q('file-quality').isHidden());
    assert.equal(await text('quality-mean'),'');
    assert.equal(await text('quality-metrics'),'');
    assert.equal(await q('quality-model').inputValue(),'v1');
    await q('tab-vmaf').click();
    await q('vmaf-inspect').click();
    await q('vmaf-file').setInputFiles(report);
    await page.locator('#vmaf-feedback[data-state=error]').waitFor();
    assert.match(await text('vmaf-state'),/Report does not match deck B/);
    assert(await q('vmaf-readings').isHidden());
    assert(await q('vmaf-json').isHidden());
    assert(await q('vmaf-csv').isHidden());
    assert.equal(await graph.count(),0);
    await q('vmaf-close').click();

    // Complete the swap and build a current preview with the reversed decks.
    await q('a').setInputFiles(file('b.mp4'));
    await q('tab-report').click();
    await compare();
    assert(Number(await text('count'))>0);
    const swapped=await clocks();
    // Pick a shared timestamp before the omission so a time-only seek can land.
    const [tapFrame]=alignment.pairs.find(([a,b])=>a===b && a>0);
    await staleGraph.evaluate((canvas,{frame,count})=>{
        if (canvas.isConnected) throw Error('Stale graph is still in the page');
        // Replay a tap with the old layout on the retired control.
        canvas.getBoundingClientRect=()=>({left:0,width:count});
        canvas.dispatchEvent(new MouseEvent('click',{clientX:frame}));
    },{frame:tapFrame,count:alignment.reference_count});
    assert.equal(await staleGraph.getAttribute('aria-valuetext'),staleReading);
    assert.deepEqual(await clocks(),swapped);
    await staleGraph.dispose();

    await q('tab-vmaf').click();
    await q('vmaf-inspect').click();
    await q('vmaf-file').setInputFiles(report);
    await page.locator('#vmaf-feedback[data-state=error]').waitFor();
    assert.match(await text('vmaf-state'),/Report does not match deck A/);
    assert(await q('vmaf-readings').isHidden());
    assert.equal(await graph.count(),0);

    // Carry only the exported report and generated files into a blank context.
    const fresh=await page.context().browser().newPage({
        viewport:page.viewportSize(),serviceWorkers:'block'
    });
    fresh.setDefaultTimeout(6500);
    fresh.on('pageerror',error=>errors.push(error.message));
    fresh.on('worker',countScoring);
    const url=page.url(), origin=new URL(url).origin;
    await fresh.route('**/*',route=>{
        const target=new URL(route.request().url());
        if (target.protocol==='blob:' || target.origin===origin) return route.continue();
        errors.push(target.href);
        return route.abort();
    });
    await fresh.goto(url);
    page=fresh;
    await disableAutomaticAnalysis();
    await q('a').setInputFiles(edited);
    await q('tab-report').click();
    assert(await q('file-quality').isHidden());
    await q('tab-vmaf').click();
    await q('vmaf-inspect').click();
    await q('vmaf-file').setInputFiles(report);
    // An imported reading remains inspectable with a missing deck, without binding a picture.
    await page.locator('#vmaf-feedback[data-state=success]').waitFor();
    const unverified='Report only · Missing source B';
    assert.equal(await text('vmaf-state'),unverified);
    assert(await q('vmaf-readings').isVisible());
    const singlePlayhead=await playhead();
    await q('vmaf-readings').locator('.vm-trace').press('End');
    assert.match(await q('vmaf-readings').locator('.vm-clock').textContent(),/Missing source B/);
    assert.equal(await playhead(),singlePlayhead);
    await q('vmaf-close').click();
    await q('clear').click();

    await q('tab-vmaf').click();
    await q('vmaf-inspect').press('Enter');
    await q('vmaf-file').setInputFiles(report);
    await page.locator('#vmaf-feedback[data-state=success]').waitFor();
    assert.equal(await text('vmaf-state'),'Report only · Missing source A and B');
    const detachedClocks=await clocks();
    const detachedPlayhead=await playhead();
    const detail=q('vmaf-readings');
    await detail.locator('.vm-trace').press('End');
    assert.deepEqual(await detail.locator('.vm-readout b').allTextContents(),
        [String(frames.length-1),String(a),String(b),frames.at(-1).metrics.neg.toFixed(2)]);
    assert.match(await detail.locator('.vm-clock').textContent(),/Missing source A and B/);
    assert.deepEqual(await clocks(),detachedClocks);
    assert.equal(await playhead(),detachedPlayhead);
    await page.keyboard.press('Escape');
    await q('vmaf-view').waitFor({state:'hidden'});
    assert(await q('vmaf-inspect').evaluate(el=>el===document.activeElement));
    await q('tab-report').click();
    assert(await q('file-quality').isHidden());
    assert(await q('graphs-open').isDisabled());

    async function importSavedReport(state) {
        await q('tab-vmaf').click();
        await q('vmaf-inspect').click();
        await q('vmaf-file').setInputFiles(report);
        await page.locator('#vmaf-feedback[data-state='+state+']').waitFor();
    }
    await q('a').setInputFiles(edited);
    const changed=readFileSync(file('b.mp4'));
    changed[changed.length-1]^=1;
    await q('b').setInputFiles({name:'b.mp4',mimeType:'video/mp4',buffer:changed});
    await importSavedReport('error');
    assert.match(await text('vmaf-state'),/Report does not match deck B/);
    assert(await detail.isHidden());
    await q('vmaf-close').click();

    await q('b').setInputFiles(file('b.mp4'));
    await q('span').fill('1');
    await q('span').press('Enter');
    await q('tab-report').click();
    await compare();
    await importSavedReport('success');
    assert.match(await text('vmaf-state'),/Both file digests match/);
    const beforeSelection=await playhead();
    const beforeClocks=await clocks();
    await detail.getByRole('slider',{name:'Scored pair',exact:true}).fill(String(row));
    assert.deepEqual(await detail.locator('.vm-readout b').allTextContents(),
        [String(row),'16','15',frames[row].metrics.neg.toFixed(2)]);
    assert.match(await detail.locator('.vm-clock').textContent(),/^Preview/);
    assert.notEqual(await playhead(),beforeSelection);
    const afterClocks=await clocks();
    for (const [side,index] of alignment.pairs[row].slice(0,2).entries()) {
        assert.notEqual(afterClocks[side],beforeClocks[side]);
        assert(afterClocks[side].endsWith((alignment.times_us[side][index]/1e6).toFixed(3)+' s'));
    }
    await q('vmaf-close').click();
    await q('span').fill('2');
    await q('span').press('Enter');
    await q('tab-report').click();
    await compare();

    // Keep the verified source clocks and omit the final score from the saved report.
    const partial=JSON.parse(readFileSync(report));
    partial.frames.pop();
    partial.alignment.pairs.pop();
    const last=partial.frames.length-1;
    const totals=[alignment.reference_count,alignment.candidate_count];
    await q('tab-vmaf').click();
    await q('vmaf-inspect').click();
    await q('vmaf-file').setInputFiles({
        name:'partial.json',mimeType:'application/json',buffer:Buffer.from(JSON.stringify(partial))
    });
    await page.locator('#vmaf-feedback[data-state=success]').waitFor();
    assert.deepEqual(await detail.locator('.vm-coverage span').allTextContents(),
        totals.map((total,side)=>`${'AB'[side]} · ${last+1}/${total} scored · ${total-last-1} unscored`));
    const partialPlot=detail.locator('.vm-trace');
    await partialPlot.press('End');
    const lastPair=partial.alignment.pairs[last].slice(0,2);
    assert.deepEqual(await detail.locator('.vm-readout b').allTextContents(),
        [String(last),...lastPair.map(String),partial.frames[last].metrics.neg.toFixed(2)]);
    assert.match(await detail.locator('.vm-clock').textContent(),/^Preview/);
    const verifiedClocks=await clocks();
    for (const [side,index] of lastPair.entries())
        assert(verifiedClocks[side].endsWith((alignment.times_us[side][index]/1e6).toFixed(3)+' s'));
    await q('vmaf-close').click();
    await q('graphs-open').click();
    await q('graphs-metric').selectOption('A · VMAF NEG');
    const partialGraph=q('graphs-plots').locator('canvas').first();
    await partialGraph.press('End');
    assert.match(await partialGraph.getAttribute('aria-valuetext'),/No matching score/);
    assert.equal(await q('graphs-position').inputValue(),String(a));
    assert.deepEqual(await clocks(),verifiedClocks);
    await q('graphs-close').click();
    await q('tab-report').click();
    const endSlider=await q('review-timeline').isVisible()?q('review-timeline'):q('timeline');
    await endSlider.fill(await endSlider.getAttribute('max'));
    await q('tab-vmaf').click();
    assert.equal(await q('vmaf-overview').locator('.vm-clock').textContent(),
        `Preview pair · No score mapped to A frame ${a} · Source time (µs) · A ${alignment.times_us[0][a]} / B ${alignment.times_us[1][b]} · ← Nearest scored A frame ${lastPair[0]}`);
    assert.equal(passes,3);
    assert.deepEqual(errors,[]);
    console.log('PASS saved quality graph opens in a fresh context, verifies originals and seeks both deck clocks');
},'video');

module.exports=run;
if (require.main===module) run();
