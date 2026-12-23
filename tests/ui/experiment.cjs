// Two real tracks, one missing picture. Only explicit operator actions may
// persist a tape, export a recipe or replace B. No network or model required.
const assert=require('node:assert/strict');
const {readFileSync}=require('node:fs');
const localPlayer=require('./local-player.cjs');

localPlayer(async (page,file)=>{
    const q=id=>page.locator('#'+id);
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
    await q('encoder-close').click();
    assert(await q('gi-trial').isHidden());
    await q('encoder-quick').click();
    assert(await q('trial-export').isHidden());
    await q('encoder-close').click();
    console.log('PASS pair evidence, gap disclosure, validated rates, tape round-trip, review, web batch and reset');
});
