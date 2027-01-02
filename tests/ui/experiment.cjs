// Two real tracks, one missing picture. Only explicit operator actions may
// persist a tape, export a recipe or replace B. No network or model required.
const assert=require('node:assert/strict');
const {readFileSync}=require('node:fs');
const {quick}=require('./encoder-panels.cjs');
const localPlayer=require('./local-player.cjs');

localPlayer(async (page,file)=>{
    const q=id=>page.locator('#'+id);
    const {validBrowserPair}=await import('../../lab/videobench/experiment.js');
    const manualComparison=async()=>{
        await q('avc-control').check();
        await q('options-open').click();
        await q('auto-preview').uncheck();
        await q('options-close').click();
    };
    const download=async button=>{
        const [saved]=await Promise.all([page.waitForEvent('download'),button.click()]);
        return JSON.parse(readFileSync(await saved.path(),'utf8'));
    };
    await page.goto(page.url()+'#avc-preview');
    await page.reload();
    await manualComparison();
    for(const side of ['a','b']) await q(side).setInputFiles(file(side+'.mp4'));
    await q('compare').click();
    await q('results').waitFor({timeout:30000});
    await q('tab-gsi').click();
    await page.locator('#gi-review[open] #gi-model').waitFor();
    await q('gi-read').click();
    const observed=await q('gi-observation').textContent();
    assert(await q('gi-trial').isHidden());
    assert.match(observed,/Pair \d+ · A \d+\.\d{6} s · B \d+\.\d{6} s/);
    assert.match(await q('gi-coverage').textContent(),/47 pairs · A 1 of 48 unpaired · B 0 of 47 unpaired/);
    assert(await q('encoder-view').isHidden());
    await q('gi-plan-toggle').click();
    assert.match(await q('gi-measured').innerText(),/47 preview pairs/);
    await q('gi-rates').click();
    assert(await q('gi-controls').isVisible());
    assert(await q('bay-report').isVisible());
    assert(await q('gi-low').evaluate(el=>document.activeElement===el));
    assert(await q('encoder-view').isHidden());
    await q('gi-inspect').click();
    assert.equal(await q('timeline').inputValue(),observed.match(/Pair (\d+)/)[1]);
    await q('gi-low').fill('4100');
    assert(await q('gi-save').isDisabled());
    assert(await q('gi-edit').isDisabled());
    await q('gi-low').fill('610');
    await q('gi-high').fill('1250');
    await q('gi-save').click();
    await q('tape-title').fill('Two-rate test');
    await q('save-tape').click();
    const row=page.locator('#local-tapes article').filter({hasText:'Two-rate test'});
    await row.waitFor();
    const press=name=>row.getByRole('button',{name,exact:true});
    const config=await download(press('Recipe ↓'));
    assert.deepEqual(config,{schema:'videobench.sweep.v1',start_seconds:0,seconds:'end',
        variants:[610,1250].map(bitrate_kbps=>({codec:'libx264',pixel_format:'yuv420p',preset:'fast',bitrate_kbps}))});
    const report=await download(press('Report ↓'));
    const peak=report.pairs.reduce((p,r)=>p[5]>=r[5]?p:r);
    assert(observed.includes('A '+(peak[2]/1e6).toFixed(6)+' s · B '+(peak[3]/1e6).toFixed(6)+' s'));
    assert(observed.includes('Hash distance '+peak[4]+'/64'));
    assert.equal(observed.match(/Pair (\d+)/)[1],String(report.pairs.indexOf(peak)+1));
    await page.setViewportSize({width:390,height:844});
    await page.reload();
    await q('show-tapes').click();
    await press('Load').click();
    await q('gi-trial').waitFor();
    assert(await q('gi-inspect').isHidden());
    assert.equal(await q('gi-observation').textContent(),observed);
    assert.equal(await q('gi-low').inputValue(),'610');
    assert.equal(await q('gi-high').inputValue(),'1250');
    assert(await q('gi-trial').evaluate(e=>e.scrollWidth<=e.clientWidth+1));
    await q('gi-edit').click();
    assert.equal(await q('name-b').textContent(),'b.mp4');
    assert.deepEqual(await download(q('trial-export')),config);
    await q('encoder-close').click();
    assert.equal(await q('name-b').textContent(),'b.mp4');
    await q('gi-edit').click();
    await q('encoder-run').click();
    await page.waitForFunction(()=>document.getElementById('variant').options.length===2 ||
        !document.getElementById('encoder-run').hidden,null,{timeout:30000});
    assert.equal(await page.locator('#variant option').count(),2,await q('encoder-status').textContent());
    assert.match(await q('variant').textContent(),/610k.*1250k/);
    const copies=[];
    for (const [i,rate] of [610,1250].entries()) {
        const [item]=await Promise.all([page.waitForEvent('download'),
            page.getByRole('button',{name:'Save B'+(i+1)+' · '+rate+' kb/s',exact:true}).click()]);
        assert(item.suggestedFilename().endsWith('-'+rate+'k.mp4'));
        copies.push(readFileSync(await item.path()));
    }
    assert(!copies[0].equals(copies[1]));
    // The encoder offers a save, but storage still needs a name and a click.
    await page.getByRole('button',{name:'Save both in TapeDeck…'}).click();
    await q('save-pair').waitFor();
    await row.waitFor();
    assert.equal(await page.locator('#local-tapes article').count(),1);
    await q('close-tapes').click();
    await q('start-a').fill('0.125');
    await q('span').fill('1');
    await q('start-b').fill('0.25');
    await q('variant').selectOption('1');
    await q('start-b').fill('0.375');
    await q('show-tapes').click();
    await q('tape-title').fill('Both outputs');
    await q('save-pair').click();
    const pair=page.locator('#local-tapes article').filter({hasText:'Both outputs'});
    await pair.waitFor();
    assert.match(await pair.innerText(),/WebCodecs/);
    assert.match(await pair.innerText(),/B2 selected/);
    assert.equal((await pair.innerText()).match(/No saved comparison/g).length,2);
    for (const [i,rate] of [610,1250].entries()) {
        const details=await pair.innerText();
        assert(details.includes(rate+' kb/s target · 640 × 360 · avc1.'));
        assert(details.includes(copies[i].length+' bytes · 48 frames'));
    }
    assert(await q('tape-window').evaluate(el=>el.scrollWidth<=el.clientWidth+1));
    await q('tape-title').fill('Active report');
    await q('save-tape').click();
    const single=page.locator('#local-tapes article').filter({hasText:'Active report'});
    await single.waitFor();
    // Both saves retain the original inputs and the two outputs, even with one active report.
    const archived=await page.evaluate(async()=>{
        const {tapeTransaction,loadTapeMedia}=await import('./result-store.js?v=studio024');
        const cards=await tapeTransaction('readonly',store=>store.getAll());
        const media=await loadTapeMedia(cards.find(c=>c.title==='Both outputs').id);
        const single=await loadTapeMedia(cards.find(c=>c.title==='Active report').id);
        const digest=async f=>Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',await f.arrayBuffer())));
        const saved=files=>Promise.all(files.map(digest));
        return {keys:Object.keys(single).sort(),single:await saved([single.a,single.b,single.v0,single.v1]),
            pair:await saved([media.a,media.b,media.v0,media.other])};
    });
    assert.deepEqual(archived.keys,['a','b','v0','v1']);
    const expected=[readFileSync(file('a.mp4')),copies[1],readFileSync(file('b.mp4')),copies[0]];
    const hashes=expected.map(bytes=>Array.from(require('node:crypto').createHash('sha256').update(bytes).digest()));
    assert.deepEqual(archived.single,hashes);
    assert.deepEqual(archived.pair,hashes);
    await page.reload();
    await q('show-tapes').click();
    await pair.getByRole('button',{name:'Load',exact:true}).click();
    await q('tape-window').waitFor({state:'hidden'});
    assert.equal(await q('variant').inputValue(),'1');
    assert.equal(await q('start-a').inputValue(),'0.125');
    assert.equal(await q('span').inputValue(),'1');
    assert.equal(await q('start-b').inputValue(),'0.375');
    assert.match(await q('name-b').innerText(),/1250k/);
    assert(await q('blind-open').isDisabled(),'Two encodes alone have no shared measurements');
    await q('variant').selectOption('0');
    assert.equal(await q('start-b').inputValue(),'0.25');
    assert.match(await q('name-b').innerText(),/610k/);
    await q('show-tapes').click();
    assert(await q('save-pair').isVisible());
    await q('close-tapes').click();

    // Measure each generated file at its own cue, then start a new page so
    // neither the current result nor a parked comparison can mask lost data.
    const readTape=title=>page.evaluate(async title=>{
        const {tapeTransaction}=await import('./result-store.js?v=studio024');
        const cards=await tapeTransaction('readonly',store=>store.getAll());
        return cards.find(card=>card.title===title);
    },title);
    const saveBoth=async (title,notes=false)=>{
        await q('show-tapes').click();
        await q('tape-title').fill(title);
        assert(!await q('tape-notes').isChecked());
        if (notes) await q('tape-notes').check();
        await q('save-pair').click();
        if (notes) {
            const snapshot=page.locator('#local-tapes article').filter({hasText:title}).locator('.tape-notes');
            await snapshot.locator('summary').click();
            assert.match(await snapshot.innerText(),/Delivery goal · Lowest preview error/);
        }
        await page.locator('#local-tapes article').filter({hasText:title}).waitFor();
        await q('close-tapes').click();
        return readTape(title);
    };
    await manualComparison();
    for (const slot of ['0','1']) {
        await q('variant').selectOption(slot);
        await q('compare').click();
        await q('results').waitFor({timeout:30000});
        if (slot==='0') assert(await q('blind-open').isDisabled(),'One measured encode is insufficient');
    }
    // Park and restore a measured B before saving. The blind votes should
    // survive a plain slot change just as the original measurements do.
    await q('review-ratings').click();
    assert(await q('bay-ratings').isVisible());
    assert(await q('blind-open').evaluate(el=>document.activeElement===el));
    await q('blind-open').click();
    await q('blind-y').click();
    await q('blind-score-x').locator('button').nth(3).click();
    await q('blind-score-y').locator('button').nth(2).click();
    await q('blind-save').click();
    await q('blind-close').click();
    await q('variant').selectOption('0');
    await q('variant').selectOption('1');
    assert.match(await q('blind-guide').textContent(),/1 round/);
    const measured=await saveBoth('Measured pair');
    assert.equal(measured.run.active,1);
    assert.equal(measured.run.version,await page.locator('body').getAttribute('data-player-build'));
    assert(validBrowserPair(measured));
    assert(validBrowserPair({...measured,a:'.125'}));
    for(const mutate of [
        c=>{ c.run.tracks[0].report.pairs[0][2]++; },
        c=>{ c.run.tracks[0].report.pairs[0][5]=Infinity; },
        c=>{ c.run.tracks[0].report.sampleTimesUs[0][0]=0; },
        c=>{ c.run.tracks[0].report.capture[0].retained--; },
        c=>{ c.run.tracks[0].cue='0.2'; },
        c=>{ c.run.tracks[0].elapsedMs=-1; },
        c=>{ c.a='0.5'; },
        c=>{ c.span='0.5'; },
        c=>{ c.run.tracks[1].frames=3601; },
        c=>{ c.run.tracks.reverse(); }
    ]) {
        const invalid=structuredClone(measured);
        mutate(invalid);
        assert(!validBrowserPair(invalid));
    }
    assert.deepEqual(measured.run.tracks.map(t=>t.cue),['0.25','0.375']);
    const clocks=startUs=>Array.from({length:24},(_,i)=>startUs+Math.round(i*1e6/24));
    for (const {cue,report} of measured.run.tracks) {
        assert.equal(report?.format,'groovy-preview/1');
        const {sampleTimesUs,pairs}=report;
        assert.deepEqual(report.samples,[24,24]);
        assert.deepEqual(sampleTimesUs,[clocks(125000),clocks(Number(cue)*1e6)]);
        assert(pairs.length>0);
        for (const pair of pairs) {
            assert(pair.length===6 && pair.every(Number.isFinite));
            assert.equal(pair[2],sampleTimesUs[0][pair[0]]);
            assert.equal(pair[3],sampleTimesUs[1][pair[1]]);
        }
    }
    await page.reload();
    await manualComparison();
    await page.evaluate(()=>{
        window.compared=0;
        document.addEventListener('benchmeasured',()=>window.compared++);
    });
    await q('show-tapes').click();
    await page.locator('#local-tapes article').filter({hasText:measured.title})
        .getByRole('button',{name:'Load',exact:true}).click();
    await q('tape-window').waitFor({state:'hidden'});
    assert.equal(await q('variant').inputValue(),'1');
    // No live result or retained preview pixels on this fresh page. Wait for
    // actual controls as each picture becomes available, never a fixed delay.
    await q('tab-ratings').click();
    await q('blind-open').click();
    const blind=q('blind-review');
    await blind.waitFor();
    assert(await blind.evaluate(el=>el.matches(':modal') &&
        /^rgb\(/.test(getComputedStyle(el,'::backdrop').backgroundColor)),
        'The ordinary deck labels must be behind a fully opaque backdrop');
    const phoneFit=async()=>{
        assert.equal(page.viewportSize().width,390);
        assert(await blind.evaluate(el=>el.scrollWidth<=el.clientWidth+1 &&
            el.getBoundingClientRect().width<=innerWidth+1),'Blind review should fit a narrow viewport');
    };
    const concealed=async()=>{
        const accessible=await blind.locator('[title]:visible,[aria-label]:visible,[alt]:visible')
            .evaluateAll(nodes=>nodes.map(n=>[n.title,n.getAttribute('aria-label'),n.getAttribute('alt')].join(' ')).join(' '));
        assert.doesNotMatch(await blind.innerText()+' '+accessible,
            /\.mp4\b|\bB[12]\b|\b(?:610|1,?250)\s*k|\b(?:0\.61|1\.25)\s*Mb/i);
        assert(await q('blind-export').isHidden() || await q('blind-export').isDisabled());
        await phoneFit();
    };
    const missing=measured.run.tracks.map(t=>new Set(t.report.pairs.map(row=>row[2])));
    const absent=clocks=>clocks.findIndex(us=>missing.some(clock=>!clock.has(us)));
    const gapIndex=absent(measured.run.tracks[0].report.sampleTimesUs[0]);
    assert(gapIndex>=0);
    await q('blind-scrub').fill(String(gapIndex));
    assert(await q('blind-save').isDisabled());
    assert(await q('blind-y').isDisabled());
    assert.match(await q('blind-instruction').textContent(),/No shared match/);
    if (gapIndex>0) await q('blind-mark').click();
    await q('blind-skip').click();
    if (!gapIndex) await q('blind-mark').click();
    const trials=[
        {X:1,Y:5,note:'<b data-test-note>Fine detail</b>'},
        {X:3,Y:3,note:'Both look equally good.'}
    ];
    for (const [i,trial] of trials.entries()) {
        if (i) await q('blind-repeat').click();
        assert(await q('blind-save').isDisabled());
        for (const label of ['x','y']) {
            await q('blind-'+label).click({timeout:15000});
            const scale=q('blind-score-'+label).locator('button');
            assert.equal(await scale.count(),5);
            await scale.nth(trial[label.toUpperCase()]-1).click({timeout:15000});
            if (label==='x') assert(await q('blind-save').isDisabled(),'A single vote must not finish a trial');
            await concealed();
        }
        if (!i && process.env.BENCH_REVIEW_DIR) {
            const capture=async name=>blind.screenshot({path:process.env.BENCH_REVIEW_DIR+'/blind-'+name+'.png'});
            await capture('phone');
            await page.setViewportSize({width:1440,height:900});
            await capture('desktop');
            await page.setViewportSize({width:390,height:844});
        }
        await q('blind-note').fill(trial.note);
        await q('blind-save').click();
        await concealed();
    }
    await q('blind-reveal').click();
    const revealed=q('blind-results');
    await revealed.waitFor();
    const text=await revealed.innerText();
    for (const name of ['B1','B2',trials[0].note]) assert(text.includes(name),text);
    assert.equal(await blind.locator('[data-test-note]').count(),0,'Notes must remain plain text');
    await phoneFit();
    const budget=blind.getByLabel('Maximum acceptable value');
    const kind=blind.getByLabel('Measurement to limit');
    for (const field of ['fileKbps','seconds','mse']) {
        await kind.selectOption(field);
        await budget.fill('100000');
        assert.equal(((await revealed.innerText()).match(/Meets limit/g)||[]).length,2);
    }
    const review=await download(q('blind-export'));
    assert.deepEqual(review.budget,{measurement:'mse',maximum:100000});
    assert.equal(review.scenes.length,2);
    assert(review.tracks.every(t=>t.elapsedMs>0 && t.mse>=0 && t.fileKbps>0));
    assert(!JSON.stringify(review).includes('.mp4'));
    assert.equal(review.format,'groovy-blind/1');
    assert.equal(review.votes.length,4);
    assert.equal(new Set(review.votes.map(v=>v.aUs)).size,1,'Both rounds must review the same reference picture');
    for (const [i,trial] of trials.entries()) {
        const votes=review.votes.filter(v=>v.round===i+1);
        assert.deepEqual(votes.map(v=>v.slot).sort(),[1,2]);
        assert.deepEqual(votes.map(v=>v.label).sort(),['X','Y']);
        for (const v of votes) {
            assert.equal(v.score,trial[v.label]);
            assert.equal(v.note,trial.note);
            const pair=measured.run.tracks[v.slot-1].report.pairs.find(row=>row[2]===v.aUs);
            assert(pair,'Only a measured reference position can receive a vote');
            assert.equal(v.bUs,pair[3]);
        }
    }
    await q('blind-close').click();
    await blind.waitFor({state:'hidden'});
    assert.equal(await q('variant').inputValue(),'1','Blind review must leave the selected encode alone');
    await q('variant').selectOption('0');
    assert.equal(await q('blind-open').innerText(),'Review scores');
    await q('blind-open').click();
    assert.deepEqual(await download(q('blind-export')),review);
    await q('blind-close').click();

    // Review the reopened encodes. Approval covers only one file, draft and
    // set of requirements, and must never survive cancelling the dialog.
    const delivery=q('delivery-view'), approve=q('delivery-approve'), checks=q('delivery-checks');
    const deliveries=[];
    const downloaded=item=>deliveries.push(item);
    page.on('download',downloaded);
    const locked=async()=>{
        assert(!await approve.isChecked());
        for (const id of ['delivery-save','delivery-media']) assert(await q(id).isDisabled(),id);
    };
    const openDelivery=async()=>{
        await q('tab-report').click();
        await q('delivery-open').click();
        await delivery.waitFor();
        assert(await delivery.evaluate(el=>el.matches(':modal')));
        await page.waitForFunction(()=>{
            const text=document.getElementById('delivery-checks').innerText;
            return (text.match(/640 × 360/g)||[]).length===2 && (text.match(/Audio · Absent/g)||[]).length===2;
        },null,{timeout:15000});
        await locked();
    };
    await openDelivery();
    assert.equal(await q('delivery-shape').inputValue(),'wide');
    assert.equal(page.viewportSize().width,390);
    assert(await delivery.evaluate(el=>el.scrollWidth<=el.clientWidth+1 &&
        el.getBoundingClientRect().width<=innerWidth+1),'Rendition review should fit a narrow viewport');
    await q('delivery-slot').selectOption('0');
    await q('delivery-copy').fill('Initial draft');
    await q('delivery-suggest').click();
    assert.match(await q('delivery-advice').innerText(),/LLM AI 🧠 · Local rules/);
    await q('delivery-draft').click();
    const firstCopy=await q('delivery-copy').inputValue();
    assert.match(firstCopy,/Initial draft[\s\S]*640 × 360/);
    await q('delivery-slot').selectOption('1');
    assert.equal(await q('delivery-copy').inputValue(),'');
    await q('delivery-slot').selectOption('0');
    assert.equal(await q('delivery-copy').inputValue(),firstCopy);
    await approve.check();
    await q('delivery-shape').selectOption('vertical');
    await locked();
    assert.match(await checks.innerText(),/Target 9:16/);
    await q('delivery-shape').selectOption('wide');
    await approve.check();
    await q('delivery-audio').check();
    await locked();
    assert.match(await checks.innerText(),/required/i);
    await q('delivery-audio').uncheck();
    await approve.check();
    await q('delivery-slot').selectOption('1');
    await locked();
    await approve.check();
    await q('delivery-copy').fill('Changed draft');
    await locked();
    await approve.check();
    await q('delivery-close').click();
    await delivery.waitFor({state:'hidden'});
    await openDelivery();
    assert.equal(deliveries.length,0,'Opening, editing and cancelling must never trigger downloads');
    await approve.check();
    await q('delivery-priority').selectOption('error');
    await locked();
    await q('delivery-suggest').click();
    assert.match(await q('delivery-advice').innerText(),/preview RGB MSE|same A pictures|delivery requirements/);
    const caption='Approved local draft · Testing the second encode';
    await q('delivery-slot').selectOption('1');
    await q('delivery-copy').fill(caption);
    await locked();
    await approve.check();
    const receipt=await download(q('delivery-save'));
    assert.equal(receipt.format,'groovy-rendition/1');
    assert.equal(receipt.slot,2);
    assert.equal(receipt.goal.shape,'wide');
    assert.equal(receipt.copy,caption);
    assert.equal(receipt.evidence.fileBytes,copies[1].length);
    assert.equal(receipt.sha256,require('node:crypto').createHash('sha256').update(copies[1]).digest('hex'));
    await approve.check();
    const [media]=await Promise.all([page.waitForEvent('download'),q('delivery-media').click()]);
    assert(readFileSync(await media.path()).equals(copies[1]),'Export the approved encode byte for byte');
    await q('delivery-close').click();
    await delivery.waitFor({state:'hidden'});
    page.off('download',downloaded);
    assert.equal(deliveries.length,2,'Only the requested review and selected encode were downloaded');
    assert.equal(await q('variant').inputValue(),'0','Local export should leave the selected deck alone');
    const lines=await q('report-run').innerText();
    assert.match(lines,/B1 selected/);
    assert.equal(lines.match(/unpaired/g)?.length,4);
    assert(await q('report-run').evaluate(e=>e.scrollWidth<=e.clientWidth+1));
    assert.equal(measured.localNotes,undefined);
    const copy=await saveBoth('Switched pair',true);
    assert.match(copy.localNotes.join(' '),/Local suggestion/);
    assert(!copy.localNotes.join(' ').includes(caption));
    assert.notEqual(copy.id,measured.id);
    assert.equal(copy.run.active,0);
    assert.deepEqual(copy.run.tracks.map(t=>!!t.report),[true,true],'Both measurements must survive a slot switch and resave');
    assert.deepEqual(copy.run.tracks,measured.run.tracks);
    assert.deepEqual(await readTape(measured.title),measured);

    await q('start-b').fill('0.5');
    assert(await q('blind-open').isDisabled(),'Reject stale results after a cue edit');
    const edited=await saveBoth('Changed B1 cue');
    assert.equal(edited.localNotes,undefined);
    assert.deepEqual(edited.run.tracks.map(t=>!!t.report),[false,true],'Only B1 changed');
    assert.deepEqual(edited.run.tracks[0],{...measured.run.tracks[0],cue:'0.5',report:null});
    assert.deepEqual(edited.run.tracks[1],measured.run.tracks[1]);
    assert.deepEqual(await readTape(measured.title),measured);
    assert.deepEqual(await readTape(copy.title),copy);
    await q('start-a').fill('0.25');
    const changed=await saveBoth('Changed A cue');
    assert.deepEqual(changed.run.tracks.map(t=>t.report),[null,null]);
    assert.deepEqual(await readTape(measured.title),measured);
    assert.equal(await page.evaluate(()=>window.compared),0);

    await q('a').setInputFiles(file('a.mp4'));
    await q('show-tapes').click();
    assert(await q('save-pair').isHidden());
    await q('close-tapes').click();
    assert(await q('gi-trial').isHidden());
    await q('encoder-open').click();
    assert(await q('trial-export').isHidden());
    await quick(page);
    await q('second-bitrate').fill('4000');
    await q('encoder-run').click();
    assert.match(await q('encoder-status').textContent(),/different target rates/);
    await q('second-bitrate').fill('750');
    await q('encoder-run').click();
    await page.getByRole('button',{name:'Save both in TapeDeck…'}).waitFor({timeout:30000});
    assert.match(await q('variant').textContent(),/750k.*4000k/);
    await q('encoder-close').click();
    const direct=await saveBoth('Master to two copies');
    assert.deepEqual(direct.run.tracks.map(t=>t.targetKbps),[750,4000]);
    assert.deepEqual(direct.run.tracks.map(t=>t.report),[null,null]);
    console.log('PASS pair evidence, gap disclosure, validated rates, tape round-trip, blind repeat and tied votes, reveal, mapped export, per-encode drafts, local approval, two-output save, exact media, cues, measured resave, full tape with active report and invalidation');
});
