// Exercise the real player, audio worklet, WebAssembly matcher and six B slots.
// A loopback origin lets the worklet load its module without a mock network.
const assert=require('node:assert/strict');
const {readFileSync}=require('node:fs');
const run=require('./local-player.cjs');

async function compare(p,fixture) {
    const click = id => el(id).click();
    const text = id => el(id).innerText();
    const done = () => p.waitForFunction(()=>!document.getElementById('show-tapes').disabled,null,{timeout:70000});
    const el = id => p.locator('#'+id);
    const compareNow = async () => {
        if (await el('compare').isVisible()) await click('compare');
        else {
            await click('tab-report');
            await click('repeat-compare');
        }
    };
    const master = fixture('sound-a.mp4');
    const encodes = ['sound-b.mp4','sound-a.mp4','b.mp4','a.mp4','black.mp4','portrait.webm'].map(fixture);
    const measured = () => p.evaluate(() => window.compared);
    const select = async n => {
        await el('variant').selectOption(String(n));
        await done();
    };
    const input = (id,value) => p.evaluate(([id,value]) => {
        const box = document.getElementById(id);
        box.value=String(value);
        box.dispatchEvent(new Event('input',{bubbles:true}));
    },[id,value]);
    const csv = async button => {
        const [download] = await Promise.all([p.waitForEvent('download'),button.click()]);
        return readFileSync(await download.path(),'utf8');
    };
    const inspect = async (openTabs=true) => {
        // These instruments defer cursor updates until their tab opens.
        if (openTabs) for (const tab of ['picture','sync','cadence','report']) await click('tab-'+tab);
        // Reading the sample tables continues after the preview is ready.
        await p.locator('#file-rates .rate-table').waitFor({state:'attached'});
        return p.evaluate(() => {
        const get=id=>document.getElementById(id);
        return {
            cursor:get('timeline').value, cue:get('start-b').value, split:get('split').value,
            encode:get('name-b').textContent, slot:get('variant-count').textContent,
            status:get('status').textContent,
            ...Object.fromEntries(['clock-a','clock-b','count','quality','details','sampling-note','activity-summary',
                'coverage-a','coverage-b','gaps','position','streams-panel','sync-panel','cadence-panel','preview-panel']
                .map(id=>[id,get(id).textContent])),
            vote:document.querySelector('.ratings-target').textContent,
            image:get('image').toDataURL(), strips:['a','b'].map(k=>get('strip-'+k).toDataURL())
        };
        });
    };
    await done();
    await click('options-open');
    await el('auto-preview').uncheck();
    await click('options-close');
    await p.evaluate(()=>{
        window.compared=0;
        document.addEventListener('benchmeasured',()=>++window.compared);
    });
    await el('a').setInputFiles(master);
    await el('b').setInputFiles(encodes);
    const records = [];
    let firstVote, audio;
    for (let slot=0;slot<6;slot++) {
        if (slot) await select(slot);
        assert.equal(await text('count'),'');
        assert.equal(await el('report-sound').textContent(),'','no audio link from a previous encode');
        if (slot===2) await input('start-b',.125);
        await compareNow();
        await done();
        assert.equal(await measured(),slot+1,await text('status'));
        assert(await el('results').isVisible());
        await input('timeline',slot+2);
        await input('split',33+slot);
        if (!slot) {
            await click('tab-ratings');
            assert(await p.locator('#ratings .ratings-scale').isVisible());
            await p.getByRole('button',{name:'4 Good'}).click();
            firstVote=await csv(p.getByRole('button',{name:'Save ratings CSV'}));
            assert(firstVote.includes(',4,Good'));
            await click('tab-audio');
            // Files start both scans automatically. Clicking Measure mid-scan cancels B.
            await p.locator('#report-sound').filter({hasText:'Audio measured · A + B'}).waitFor({state:'attached',timeout:17000});
            const save=p.getByRole('button',{name:/Save B levels/});
            await el('measure-b').filter({hasText:'Measure'}).waitFor({timeout:17000});
            assert(await save.isVisible(),await text('audio-panel'));
            audio=await csv(save);
            await click('tab-report');
            await click('copy-open');
            await el('copy-shape').selectOption('square');
            await el('copy-remember').check();
            await click('copy-close');
        }
        const button = await el('download').isEnabled() ? 'download' : 'save-signals';
        records.push({button,report:await csv(el(button)),ui:await inspect()});
    }
    assert.equal(await el('variant').locator('option').filter({hasText:'✓'}).count(),6);
    // Even on identical inputs, a fresh capture would create a video element.
    await p.evaluate(()=>{
        window.decoderCount=0;
        const original=document.createElement.bind(document);
        document.createElement=(tag,...args)=>{
            if (tag==='video') window.decoderCount++;
            return original(tag,...args);
        };
    });
    for (const slot of [2,0,4,1,5,3,0]) {
        // A picker may send input before change. Returning to tape one must
        // repaint the active tab before focus changes or the user clicks again.
        if (slot===0) {
            await input('variant',0);
            await done();
        } else await select(slot);
        const {ui,button,report}=records[slot];
        assert.equal(await el('sync-panel').textContent(),ui['sync-panel'],'sync cursor before opening the tab');
        assert(await el('results').isVisible(),'report should already be visible');
        if (slot===0) {
            const link=el('report-sound').getByRole('button',{name:'Audio measured · A + B · Open levels'});
            assert(await link.isVisible(),'restore the measured audio link on picker input');
        }
        const after=await inspect(false);
        for (const key of Object.keys(ui)) assert.deepEqual(after[key],ui[key],'slot '+slot+' '+key);
        assert.equal(await csv(el(button)),report);
        assert.equal(await measured(),6);
        if (slot===0 || slot===1) {
            await click('copy-open');
            assert.equal(await el('copy-remember').isChecked(),slot===0);
            assert.equal(await el('copy-shape').inputValue(),slot===0?'square':'auto');
            await click('copy-close');
        }
    }
    for (const [tab,region] of [['picture','preview-panel'],['sync','sync-panel'],['cadence','cadence-panel']]) {
        await select(1);
        await click('tab-'+tab);
        await input('variant',0);
        await done();
        assert(await el(region).isVisible(),tab+' stays selected');
        assert.equal(await el(region).textContent(),records[0].ui[region],tab+' before another click');
        assert.equal(await text('variant-count'),'B 1 / 6');
        await el('variant').dispatchEvent('change');
        assert.equal(await text('position'),records[0].ui.position);
    }
    await click('tab-ratings');
    assert.equal(await p.evaluate(()=>window.decoderCount),0);
    assert(await p.locator('#ratings .ratings-scale').isVisible());
    assert.equal(await csv(p.getByRole('button',{name:'Save ratings CSV'})),firstVote);
    await p.getByRole('button',{name:'Undo last'}).click();
    await click('tab-report');
    await el('report-sound').getByRole('button').click();
    assert(await el('bay-audio').isVisible());
    assert.equal(await csv(p.getByRole('button',{name:/Save B levels/})),audio);
    await click('tab-report');
    await select(1);
    await select(0);
    assert.equal(await p.locator('.ratings-history li').count(),0,'a recalled run must not resurrect undone votes');
    await input('start-b',.25);
    await select(1);
    assert.equal(await text('count'),records[1].ui.count);
    await select(0);
    assert.equal(await text('count'),'');
    assert.equal(await el('start-b').inputValue(),'0.25');
    await select(1);
    await input('span',.5);
    await select(3);
    assert.equal(await text('count'),'');
    assert.equal(await el('variant').locator('option').filter({hasText:'✓'}).count(),0);
    for (const replace of ['start-a','a','b','avc-control']) {
        await compareNow();
        await done();
        assert(await el('results').isVisible(),await text('status'));
        await select(0);
        if (replace==='start-a') await input(replace,.1);
        else if (replace==='avc-control') await el(replace).dispatchEvent('change');
        else await el(replace).setInputFiles(replace==='a'?master:encodes);
        await select(3);
        assert.equal(await text('count'),'');
        assert.equal(await el('variant').locator('option').filter({hasText:'✓'}).count(),0);
    }
    await compareNow();
    await click('stop');
    await done();
    await select(0);
    await select(3);
    assert(await el('results').isHidden());
    await click('eject-b');
    assert.equal(await el('variant').locator('option').count(),0);
    await click('clear');
    assert(await el('ratings').isHidden());
    assert(await el('results').isHidden());
    console.log('PASS six exact recalls, independent decks, audio, ratings, exports, controls, source changes and cancellation.');
}

run(compare);
