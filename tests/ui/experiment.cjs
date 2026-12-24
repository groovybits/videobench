// Two real tracks, one missing picture. Only explicit operator actions may
// persist a tape, export a recipe or replace B. No network or model required.
const assert=require('node:assert/strict');
const {readFileSync}=require('node:fs');
const localPlayer=require('./local-player.cjs');

localPlayer(async (page,file)=>{
    const q=id=>page.locator('#'+id);
    const {validBrowserPair}=await import('../../lab/videobench/experiment.js');
    const download=async button=>{
        const [saved]=await Promise.all([page.waitForEvent('download'),button.click()]);
        return JSON.parse(readFileSync(await saved.path(),'utf8'));
    };
    await page.goto(page.url()+'#avc-preview');
    await page.reload();
    await q('avc-control').check();
    for(const side of ['a','b']) await q(side).setInputFiles(file(side+'.mp4'));
    await q('compare').click();
    await q('results').waitFor({timeout:30000});
    await q('tab-report').click();
    await page.locator('#gi-review summary').click();
    await q('gi-read').click();
    const observed=await q('gi-observation').textContent();
    console.log(await q('gi-trial').innerText());
    assert.match(observed,/Pair \d+ · A \d+\.\d{6} s · B \d+\.\d{6} s/);
    assert.match(await q('gi-coverage').textContent(),/47 pairs · A 1 of 48 unpaired · B 0 of 47 unpaired/);
    assert(await q('gi-controls').isVisible());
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
    await q('quick-tapes').click();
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
    await q('quick-tapes').click();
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
    await q('tape-title').fill('Active only');
    await q('save-tape').click();
    const single=page.locator('#local-tapes article').filter({hasText:'Active only'});
    await single.waitFor();
    // Read only this synthetic profile. Verify all three files byte for byte.
    const archived=await page.evaluate(async()=>{
        const {tapeTransaction}=await import('./result-store.js?v=meter11');
        const cards=await tapeTransaction('readonly',store=>store.getAll());
        const media=await tapeTransaction('readonly',(_,store)=>store.get(cards.find(c=>c.title==='Both outputs').id));
        const single=await tapeTransaction('readonly',(_,store)=>store.get(cards.find(c=>c.title==='Active only').id));
        const digest=async f=>Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',await f.arrayBuffer())));
        return {single:Object.keys(single).sort(),hashes:await Promise.all([media.a,media.other,media.b].map(digest))};
    });
    assert.deepEqual(archived.single,['a','b']);
    assert.deepEqual(archived.hashes,[readFileSync(file('a.mp4')),...copies].map(bytes=>
        Array.from(require('node:crypto').createHash('sha256').update(bytes).digest())));
    await page.reload();
    await q('quick-tapes').click();
    await pair.getByRole('button',{name:'Load',exact:true}).click();
    await q('tape-window').waitFor({state:'hidden'});
    assert.equal(await q('variant').inputValue(),'1');
    assert.equal(await q('start-a').inputValue(),'0.125');
    assert.equal(await q('span').inputValue(),'1');
    assert.equal(await q('start-b').inputValue(),'0.375');
    assert.match(await q('name-b').innerText(),/1250k/);
    await q('variant').selectOption('0');
    assert.equal(await q('start-b').inputValue(),'0.25');
    assert.match(await q('name-b').innerText(),/610k/);
    await q('quick-tapes').click();
    assert(await q('save-pair').isVisible());
    await q('close-tapes').click();

    // Measure each generated file at its own cue, then start a new page so
    // neither the current result nor a parked comparison can mask lost data.
    const readTape=title=>page.evaluate(async title=>{
        const {tapeTransaction}=await import('./result-store.js?v=meter11');
        const cards=await tapeTransaction('readonly',store=>store.getAll());
        return cards.find(card=>card.title===title);
    },title);
    const saveBoth=async title=>{
        await q('quick-tapes').click();
        await q('tape-title').fill(title);
        await q('save-pair').click();
        await page.locator('#local-tapes article').filter({hasText:title}).waitFor();
        await q('close-tapes').click();
        return readTape(title);
    };
    await q('avc-control').check();
    for (const slot of ['0','1']) {
        await q('variant').selectOption(slot);
        await q('compare').click();
        await q('results').waitFor({timeout:30000});
    }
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
    await q('avc-control').check();
    await page.evaluate(()=>{
        window.compared=0;
        document.addEventListener('benchmeasured',()=>window.compared++);
    });
    await q('quick-tapes').click();
    await page.locator('#local-tapes article').filter({hasText:measured.title})
        .getByRole('button',{name:'Load',exact:true}).click();
    await q('tape-window').waitFor({state:'hidden'});
    assert.equal(await q('variant').inputValue(),'1');
    await q('variant').selectOption('0');
    const lines=await q('report-run').innerText();
    assert.match(lines,/B1 selected/);
    assert.equal(lines.match(/unpaired/g)?.length,4);
    assert(await q('report-run').evaluate(e=>e.scrollWidth<=e.clientWidth+1));
    const copy=await saveBoth('Switched pair');
    assert.notEqual(copy.id,measured.id);
    assert.equal(copy.run.active,0);
    assert.deepEqual(copy.run.tracks.map(t=>!!t.report),[true,true],'Both measurements must survive a slot switch and resave');
    assert.deepEqual(copy.run.tracks,measured.run.tracks);
    assert.deepEqual(await readTape(measured.title),measured);

    await q('start-b').fill('0.5');
    const edited=await saveBoth('Changed B1 cue');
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
    await q('quick-tapes').click();
    assert(await q('save-pair').isHidden());
    await q('close-tapes').click();
    assert(await q('gi-trial').isHidden());
    await q('encoder-quick').click();
    assert(await q('trial-export').isHidden());
    await page.locator('#encoder-help summary').click();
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
    console.log('PASS pair evidence, gap disclosure, validated rates, tape round-trip, review, two-output save, exact media, cues, measured resave, active-only and invalidation');
});
