// SPDX-License-Identifier: LGPL-2.1-or-later
// Drive the real trial controls with a display fixture. No files or encoder.
const assert=require('node:assert/strict');
require('./local-player.cjs')(async page=>{
    const q=id=>page.locator('#'+id);
    await page.evaluate(async()=>{
        const {mountTrial,bitrateRecipe}=await import('./experiment.js');
        const $=id=>document.getElementById(id);
        const log=window.reviewLog=[];
        const trial=mountTrial({$,review:config=>log.push(config),inspect:()=>{},save:()=>{}});
        const recipe=bitrateRecipe(2,10,[1500,4000]);
        const observed={matched:3,unmatched:[0,0],samples:[3,3],
            peak:{pairIndex:1,usA:3000000,usB:3000000,distance:0,preview_rgb_mse:2}};
        $('trial-drawer').hidden=false;
        $('trial-drawer').open=true;
        window.showTrial=(saved=false)=>trial.show({observed,trial:{recipe}},saved);
        window.showTrial();
    });
    const line=q('gi-prediction');
    assert.equal(await line.count(),1,'Show the two video targets and a prediction before review');
    assert.match(await line.innerText(),/Prediction.*4000 kb\/s.*1500 kb\/s/);
    assert.match(await q('gi-check').innerText(),/file size/i);
    for (const width of [320,390,1200]) {
        await page.setViewportSize({width,height:850});
        assert(await line.isVisible());
        assert(await line.evaluate(el=>el.clientWidth>0 && el.scrollWidth<=el.clientWidth));
    }
    for (const bad of ['','0','4000','5000','1.5']) {
        await q('gi-low').fill(bad);
        assert(await q('gi-edit').isDisabled());
        assert(await q('gi-save').isDisabled());
        assert.equal(await line.textContent(),'');
    }
    await q('gi-low').fill('610');
    await q('gi-high').fill('1250');
    assert.match(await line.innerText(),/1250 kb\/s.*610 kb\/s/);
    assert.doesNotMatch(await line.innerText(),/1500|4000|%/);
    assert.deepEqual(await page.evaluate(()=>reviewLog),[]);
    await q('gi-edit').click();
    const configs=await page.evaluate(()=>reviewLog);
    assert.equal(configs.length,1);
    assert.deepEqual(configs[0].variants,[610,1250].map(bitrate_kbps=>({
        codec:'libx264',preset:'fast',pixel_format:'yuv420p',bitrate_kbps})));
    assert.equal(configs[0].start_seconds,2);
    assert.equal(configs[0].seconds,10);
    await page.evaluate(()=>showTrial(true));
    assert.match(await line.innerText(),/Prediction.*4000 kb\/s.*1500 kb\/s/);
    assert(await q('gi-save').isHidden());
    console.log('PASS proposed video targets, controlled recipe, invalid input, widths, saved trial and explicit review');
},'empty');
