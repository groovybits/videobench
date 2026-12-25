// SPDX-License-Identifier: LGPL-2.1-or-later
// Run with local-player in Chromium and with VIDEOBENCH_WEBKIT=1.
// No interaction after Compare until both automatic readings are complete.
const assert=require('node:assert/strict');
const run=require('./local-player.cjs');

run(async (p,fixture)=>{
    const el=id=>p.locator('#'+id);
    const click=id=>el(id).click();
    const done=()=>p.waitForFunction(()=>!document.getElementById('show-tapes').disabled,null,{timeout:70000});
    const report=()=>el('report-sound').textContent();
    const closed=()=>p.waitForFunction(()=>window.contexts.length && window.contexts.every(ctx=>ctx.state==='closed'));
    await done();
    // Keep this test on explicit Compare, even under slow fixture I/O.
    await click('options-open');
    await el('auto-preview').uncheck();
    await click('options-close');
    await el('a').setInputFiles(fixture('sound-a.mp4'));
    await el('b').setInputFiles(fixture('sound-b.mp4'));
    await p.evaluate(()=>{
        window.contexts=[];
        window.AudioContext=new Proxy(window.AudioContext,{
            construct(Target,args){
                const ctx=new Target(...args);
                window.contexts.push(ctx);
                return ctx;
            }
        });
    });
    await click('compare');
    await done();
    try {
        await el('report-sound').filter({hasText:'Audio measured · A + B'}).waitFor({state:'attached',timeout:17000});
    } catch (error) {
        console.error(await report(),await el('audio-panel').textContent());
        throw error;
    }
    await closed();
    assert.equal(await p.evaluate(()=>window.contexts.length),1,'automatic scans share one closed context');
    console.log('PASS automatic A + B with no further clicks');
    await click('tab-audio');
    await click('measure-a');
    assert.equal(await report(),'Audio measured · A + B · Open levels');
    await click('measure-a');
    await closed();
    await p.getByText('Scan cancelled. Previous levels kept.').waitFor();
    assert.equal(await report(),'Audio measured · A + B · Open levels');
    await click('measure-a');
    await el('measure-a').filter({hasText:'Measure A'}).waitFor({timeout:10000});
    assert.equal(await p.getByRole('button',{name:/Save A levels/}).count(),1);
    assert.equal(await report(),'Audio measured · A + B · Open levels');
    await closed();
    console.log('PASS manual cancel and retry update the report and close audio');
    await el('deck-more').locator('summary').click();
    await click('repeat-compare');
    await click('stop');
    await done();
    await closed();
    assert.equal(await report(),'');
    const count=()=>p.evaluate(()=>window.contexts.length);
    assert.equal(await count(),4,'one automatic context, two manual and one stopped');
    console.log('PASS Stop releases audio during picture analysis');
    await click('options-open');
    await el('auto-audio').uncheck();
    await click('options-close');
    await click('compare');
    await click('stop');
    await done();
    assert.equal(await count(),4,'opting out must not open an audio context');
    console.log('PASS audio opt-out opens no context');
});
