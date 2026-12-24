// PK is per deck. The selected speaker has a live readout while a scan is
// pending in Chromium. The completed envelope refreshes a paused cue in
// Chromium and WebKit. No unmeasured reading is copied from the other deck.
const assert=require('node:assert/strict');
require('./local-player.cjs')(async p=>{
    const click=id=>p.locator('#'+id).click();
    const pk=side=>p.locator('#peak-'+side).getAttribute('aria-valuenow');
    const audible=side=>p.waitForFunction(s=>Number(document.querySelector('#peak-'+s).getAttribute('aria-valuenow')??-60)>-60,side,{timeout:7000});
    await p.locator('#show-tapes:visible, #quick-tapes:visible').first().click();
    await click('demo-run');
    await p.locator('#report-sound').filter({hasText:'Measuring audio · A'}).waitFor({timeout:30000});
    await click('options-open');
    await p.locator('#auto-vmaf').uncheck();
    await click('options-close');
    await click('play-b');
    await click('sound-b');
    if(await p.evaluate(()=>!!HTMLMediaElement.prototype.captureStream)) {
        await audible('b');
        assert.equal(await pk('a'),null);
        await click('sound-a');
        await audible('a');
        assert.equal(await pk('b'),null);
    }
    await p.locator('#report-sound').filter({hasText:'Measuring audio · B'}).waitFor({timeout:18000});
    if(await p.locator('#play').getAttribute('aria-pressed')==='true')await click('play');
    await p.locator('#report-sound').filter({hasText:'Audio measured · A + B'}).waitFor({timeout:18000});
    if(await p.locator('#rewind').isEnabled())await click('rewind');
    await click('play');
    await audible('a');
    await audible('b');
    console.log('PASS speaker selection, no opposite-deck bleed and both completed meter envelopes');
},'empty');
