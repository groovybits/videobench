// Exercise the actual phone-width controls and the one-time VMAF offer.
const assert=require('node:assert/strict');
require('./local-player.cjs')(async(page,fixture)=>{
    await page.setViewportSize({width:390,height:844});
    const q=id=>page.locator('#'+id);
    const apply=q('setup-apply'), proposal=q('setup-proposal');
    const everything=page.getByRole('button',{name:'Everything',exact:true});
    await page.goto(page.url()+'#analyzers');
    await q('options-view').waitFor();
    assert(await q('auto-audio').isVisible());
    assert(await q('setup-request').isHidden());
    await page.locator('#analyzers summary').click();
    await everything.click();
    assert.match(await proposal.innerText(),/VMAF on/);
    assert(!await q('auto-vmaf').isChecked(), 'Preview must leave switches unchanged');
    // The requested exception matches the initial defaults. Start with VMAF
    // enabled so a broken Apply cannot pass by leaving those defaults intact.
    await apply.click();
    assert(await q('auto-vmaf').isChecked());
    await everything.click();
    assert(await apply.isDisabled());
    assert.match(await proposal.innerText(),/Already set/);
    await q('setup-request').fill('Check everything except VMAF');
    assert.match(await proposal.innerText(),/Audio on.*TS on.*Error patterns on.*VMAF off/);
    assert(await q('auto-vmaf').isChecked());
    assert(await apply.isEnabled());
    assert(await q('options-view').evaluate(el=>el.scrollWidth<=el.clientWidth+1), 'Analyzer dialog overflows horizontally');
    if (process.env.ANALYSIS_SCREENSHOT) await page.screenshot({path:process.env.ANALYSIS_SCREENSHOT});
    await apply.click();
    assert.match(await proposal.innerText(),/Applied/);
    for(const key of ['audio','mux','ai','vmaf']) assert.equal(await q('auto-'+key).isChecked(),key!=='vmaf',key);
    assert(await apply.isDisabled());
    await q('options-close').click();
    await q('options-view').waitFor({state:'hidden'});

    // A fresh comparison has no explicit VMAF preference. These local fixtures
    // lack color tags, so opt into the SDR assumption for this pair only.
    await page.reload();
    for(const side of ['a','b']) await q(side).setInputFiles(fixture('sound-'+side+'.mp4'));
    await q('vmaf-open').click();
    await page.locator('#vmaf-options summary').click();
    await q('vmaf-assume').check();
    await q('vmaf-close').click();
    assert(await q('quality-offer').isHidden());
    await q('compare').click();
    await q('offer-add').waitFor();
    await q('tab-report').click();
    await q('report-sound').filter({hasText:/Audio measured · A \+ B/}).waitFor({timeout:55000});
    await page.locator('#bay-report #offer-add').click();
    await q('vmaf-strip').waitFor({timeout:55000});
    assert(await q('vmaf-view').isHidden());
    await page.locator('#vmaf-strip:is([data-state="success"],[data-state="error"])').waitFor({timeout:30000});
    assert.equal(await q('vmaf-feedback').getAttribute('data-state'),'success',await q('vmaf-state').innerText());
    assert(await q('vmaf-view').isHidden());
    assert.equal(await q('vmaf-strip').getAttribute('data-state'),'success');
    assert.match(await q('vmaf-value').innerText(),/^\d+\.\d{2}$/);
    await q('vmaf-details').click();
    await q('vmaf-overview').waitFor();
    await q('vmaf-inspect').click();
    await q('vmaf-view').waitFor();
    await q('vmaf-close').click();
    assert.match(await q('report-quality').innerText(),/47\/48.*47\/47/);
    assert(await q('quality-offer').isHidden());
    assert(!await q('auto-vmaf').isChecked(), 'Add VMAF must not enable automatic scoring');
    // Ask while the comparison is still reading pictures. Cancel just the
    // audio scan as soon as its button appears, even on a fast machine.
    await page.reload();
    for(const side of ['a','b']) await q(side).setInputFiles(fixture('sound-'+side+'.mp4'));
    await q('vmaf-open').click();
    await page.locator('#vmaf-options summary').click();
    await q('vmaf-assume').check();
    await q('vmaf-close').click();
    const initial=await page.evaluate(()=>{
        const el=id=>document.getElementById(id);
        const strip=el('vmaf-strip');
        const steps=window.scoreSteps=[];
        const observer=new MutationObserver(()=>{
            if (strip.hidden) return;
            const state=strip.dataset.state;
            if(steps.at(-1)?.state!==state)
                steps.push({state,phase:el('vmaf-phase').textContent,report:el('vmaf-report-stage').textContent});
            if(state==='queued' && el('measure-a')?.textContent==='Cancel') el('measure-a').click();
            if(state==='success' || state==='error') observer.disconnect();
        });
        observer.observe(strip,{attributes:true,attributeFilter:['data-state']});
        el('compare').click();
        el('offer-add').click();
        return el('offer-label').textContent;
    });
    assert.match(initial,/VMAF after comparison/);
    await page.locator('#vmaf-strip:is([data-state="success"],[data-state="error"])').waitFor({timeout:55000});
    const steps=await page.evaluate(()=>window.scoreSteps);
    assert.deepEqual(steps.map(s=>s.state),['queued','busy','success'],JSON.stringify(steps));
    assert.match(steps[0].phase,/Waiting for audio A/);
    assert.match(steps[1].report,/VMAF · /);
    assert.match(await q('report-sound').innerText(),/Audio scan cancelled/);
    assert(await q('quality-offer').isHidden() && await q('vmaf-report-stage').isHidden());
    assert.match(await q('report-quality').innerText(),/47\/48.*47\/47/);
    await q('clear').click();
    assert(await q('vmaf-strip').isHidden() && await q('vmaf-report-stage').isHidden());
    console.log('PASS 390×844 analyzer preview, Apply, Done, Compare and one-time VMAF for 47 matched frames.');
});
