// SPDX-License-Identifier: LGPL-2.1-or-later
// A fresh comparison can resume on the same preview map. A direct seek
// does not create a measurement. Use generated media throughout.
const assert=require('node:assert/strict');
const fs=require('node:fs');
require('./local-player.cjs')(async(page,file)=>{
    const q=id=>page.locator('#'+id);
    const wait=()=>page.waitForFunction(()=>!document.getElementById('show-tapes').disabled &&
        Number(document.getElementById('count').textContent)>8,null,{timeout:30000});
    const manual=async()=>{
        await q('options-open').click();
        await q('auto-preview').uncheck();
        await q('options-close').click();
    };
    const row=q('local-tapes').locator('article').filter({hasText:'Return to pair'});
    const load=async()=>{
        await q('show-tapes').click();
        await row.getByRole('button',{name:'Load',exact:true}).click();
        await q('tape-window').waitFor({state:'hidden'});
        await q('tape-review').locator('details[open]').waitFor();
        assert.match(await q('tape-review').innerText(),/Saved preview · Pair 8 of/);
        assert.doesNotMatch(await q('tape-review').innerText(),/VMAF/);
    };
    await manual();
    for(const side of ['a','b']) await q(side).setInputFiles(file('a.mp4'));
    await q('compare').click();
    await wait();
    await q('graphs-open').click();
    await q('graphs-metric').selectOption({label:'B · Contrast'});
    await q('graphs-close').click();
    await q('timeline').fill('8');
    const ratings=q('ratings'), scale=ratings.locator('.ratings-scale');
    assert(await scale.isHidden());
    await q('tab-ratings').click();
    assert(await scale.isVisible());
    const viewport=page.viewportSize();
    for (const width of [320,390,1180]) {
        await page.setViewportSize({width,height:844});
        assert(await q('bay-ratings').evaluate(bay=>{
            const controls=[...bay.querySelectorAll('.ratings-scale button')];
            return !bay.querySelector('.idle').getClientRects().length &&
                bay.scrollWidth<=bay.clientWidth+1 && controls.length===5 &&
                controls.every(b=>b.offsetWidth>=44 && b.offsetHeight>=44 && b.scrollWidth<=b.clientWidth+1);
        }), 'Rating scale must fit at '+width+'px');
    }
    await page.setViewportSize(viewport);
    await q('tab-scopes').click();
    await q('tab-report').click();
    assert(await scale.isHidden());
    assert(await q('results').isVisible());
    await q('tab-ratings').click();
    assert(await scale.isVisible());
    await ratings.locator('summary').first().click();
    assert(await scale.isHidden());
    await ratings.locator('summary').first().click();
    await q('ratings').locator('.ratings-scale button').nth(3).click();
    await q('show-tapes').click();
    await q('tape-title').fill('Return to pair');
    await q('save-tape').click();
    const [job]=await Promise.all([page.waitForEvent('download'),row.getByRole('button',{name:/Tape.json/}).click()]);
    await job.saveAs(file('Tape.json'));
    const tape=JSON.parse(fs.readFileSync(file('Tape.json')));
    assert.deepEqual(tape.settings.selection,{previewPair:7});
    const {picture,preview}=tape.settings;
    assert.equal(picture.side,1);
    assert.equal(picture.metric,'contrast');
    assert.deepEqual(picture.decks.map(s=>s.length),preview.timesUs.map(s=>s.length));
    assert.deepEqual(tape.settings.ratings,[{type:'overall',score:4,pair:8}]);
    assert.equal(tape.settings.readings.length,tape.settings.preview.pairs.length);
    assert(tape.settings.readings.every(([d,m])=>d===0 && m===0));
    assert(!('vmaf' in tape.settings));
    assert(!('previewKey' in tape.settings));
    await page.reload();
    await manual();
    await load();
    const chart=q('tape-review').getByLabel('Saved preview pair');
    assert.equal(await chart.inputValue(),'8');
    assert.match(await q('tape-review').innerText(),/RGB MSE 0.00/);
    const graph=q('tape-review').locator('.saved-picture');
    await graph.locator('summary').click();
    assert.equal(await graph.locator('select').inputValue(),'1:contrast');
    const cursor=graph.getByLabel('Saved picture sample');
    assert.equal(await cursor.inputValue(),String(preview.pairs[7][1]+1));
    await cursor.fill(String(preview.pairs[4][1]+1));
    assert.equal(await chart.inputValue(),'5');
    await graph.locator('select').selectOption('0:luma');
    await chart.fill('3');
    assert.equal(await cursor.inputValue(),String(preview.pairs[2][0]+1));
    assert.match(await graph.locator('.saved-picture-value').textContent(),/A .*Pair 3/);
    await graph.locator('summary').click();
    assert.match(await q('tape-review').innerText(),/Saved preview · Pair 3 of/);
    await q('tape-review').getByRole('button',{name:'Return to saved'}).click();
    assert.equal(await chart.inputValue(),'8');
    await q('tape-review').getByText('Saved personal ratings · 1').click();
    assert.match(await q('tape-review').innerText(),/Overall · 4\/5/);
    assert(await q('tape-review').evaluate(el=>el.scrollWidth<=el.clientWidth+1));
    const view=q('tape-review').getByRole('button',{name:'View saved pair'});
    await view.click();
    await q('tape-review').getByRole('status').filter({hasText:'Paused at the saved times'}).waitFor();
    await q('originals').waitFor();
    assert.notEqual(await q('play').getAttribute('aria-pressed'),'true');
    const videos=await q('originals').locator('video').evaluateAll(videos=>videos.map(v=>[v.paused,v.currentTime]));
    assert.equal(videos.length,2);
    videos.forEach(([paused,t],i)=>{
        const {timesUs,pairs}=tape.settings.preview;
        assert(paused && Math.abs(t-timesUs[i][pairs[7][i]]/1e6)<.002,'Seek to the saved times');
    });
    for (const side of ['a','b']) assert.equal(await q('start-'+side).inputValue(),'0');
    assert.equal(await q('count').textContent(),'');
    await q('compare').click();
    await wait();
    assert.equal(await q('timeline').inputValue(),'8');
    await q('tab-ratings').click();
    await ratings.locator('.ratings-note').filter({hasText:'restored from this device'}).waitFor();
    assert.equal(await ratings.locator('.ratings-history li').count(),1,'Local vote should survive a reload exactly once');
    await q('timeline').fill('3');
    await q('tab-report').click();
    await view.click();
    assert.equal(await q('timeline').inputValue(),'8');
    await page.reload();
    await manual();
    await load();
    await q('span').fill('1');
    await q('compare').click();
    await wait();
    assert.equal(await q('timeline').inputValue(),'1');
    await q('tab-ratings').click();
    await ratings.locator('.ratings-scale button').first().waitFor();
    await ratings.locator('.ratings-note').filter({hasText:'automatically'}).waitFor();
    assert.equal(await ratings.locator('.ratings-history li').count(),0,'A different analysis window must not inherit the saved rating');
    await q('tab-report').click();
    assert.match(await q('tape-review').innerText(),/different timing or pairs/);
    await q('b').setInputFiles(file('b.mp4'));
    assert(await q('tape-review').isHidden());
    // Simulate the one-shot native folder bridge. No scored graph is present.
    await page.addInitScript(()=>{
        window.webkit={messageHandlers:{videoBenchCapture:{async postMessage(m){
            if (m.op==='inspect') throw Error('Use browser decoding for this fixture');
            return ['select','begin','end','current'].includes(m.op);
        }}}};
    });
    await page.reload();
    await q('native-tape-input').waitFor({state:'attached'});
    fs.mkdirSync(file('native'));
    for(const deck of ['A','B']) fs.copyFileSync(file('a.mp4'),file('native/'+deck+'.mp4'));
    // Swift omits a nil length on full-length native folders.
    delete tape.settings.lengthMs;
    // A local Mac folder can also carry the opt-in review copy settings.
    tape.settings.reviewCopy={view:'b',shape:'square',fit:'fit',length:15,split:0,cursor:true,scores:false};
    assert(await page.evaluate(t=>window.groovyTape.prepare(JSON.stringify(t)),tape));
    await q('native-tape-input').setInputFiles([file('native/A.mp4'),file('native/B.mp4')]);
    await q('tape-review').locator('details[open]').waitFor();
    assert.match(await q('tape-review').innerText(),/Saved preview · Pair 8 of/);
    assert.equal(await chart.inputValue(),'8');
    assert.equal(await graph.locator('select').inputValue(),'1:contrast');
    await q('compare').click();
    await wait().catch(async e=>{console.error(await q('status').textContent());throw e;});
    assert.equal(await q('timeline').inputValue(),'8');
    await q('tab-report').click();
    await q('copy-open').click();
    assert.equal(await q('copy-view').inputValue(),'b');
    assert.equal(await q('copy-shape').inputValue(),'square');
    assert(await q('copy-remember').isChecked());
    await q('copy-close').click();
    const snapshot=JSON.parse(await page.evaluate(()=>window.groovyTape.snapshot()));
    assert.deepEqual(snapshot.reviewCopy,tape.settings.reviewCopy);
    console.log('PASS picture graphs, preview graph, ratings isolation, paused two-deck seek, identical-map resume, changed cues, deck replacement and native folder bridge');
},'video');
