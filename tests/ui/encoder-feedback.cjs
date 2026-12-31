// SPDX-License-Identifier: LGPL-2.1-or-later
// The local server grants a slot, then we hold its reply until the user has
// chosen whether to interrupt. This makes the interaction independent of CPU speed.
const assert=require('node:assert/strict');
require('./local-player.cjs')(async(page,fixture)=>{
    const q=id=>page.locator('#'+id);
    const enc=q('encoder-open'),encB=q('encoder-open-b'),dialog=q('encoder-view'),stop=q('stop');
    const load=side=>q(side).setInputFiles(fixture(side+'.mp4'));
    const held=()=>page.waitForFunction(()=>!!window.resumeAnalysis);
    const release=()=>page.evaluate(()=>window.resumeAnalysis());
    const names=()=>Promise.all(['a','b'].map(side=>q('name-'+side).textContent()));
    const press=async key=>process.env.VIDEOBENCH_WEBKIT==='1'?key.tap():key.click();
    async function decide(key,accept) {
        const [message]=await Promise.all([
            page.waitForEvent('dialog').then(async d=>{
                const message=d.message();
                if(accept) await d.accept();
                else await d.dismiss();
                return message;
            }),press(key)
        ]);
        assert.match(message,/Stop .*analysis.*open ENC/);
        assert.match(message,/Cancel to keep analyzing/);
    }
    async function opened(source) {
        await dialog.waitFor();
        assert(await stop.isHidden());
        assert.equal(await q('encoder-from').inputValue(),source);
        assert.equal(await q('encoder-to').inputValue(),'b');
        await q('encoder-close').click();
        await dialog.waitFor({state:'hidden'});
    }
    await page.evaluate(()=>{
        const request=window.fetch;
        window.fetch=async (...args)=>{
            const response=await request(...args);
            if (String(args[0])==='/_queue/join') await new Promise(resolve=>{
                window.resumeAnalysis=()=>{delete window.resumeAnalysis;resolve();};
            });
            return response;
        };
    });

    // Automatic inspection of B can be interrupted without a prompt.
    await load('b');
    await held();
    await press(encB);
    assert.match(await q('action-receipt').innerText(),/automatic analysis.*ENC/);
    assert(await dialog.isHidden());
    await release();
    await opened('b');
    assert.equal((await names())[1],'b.mp4');

    // Declining leaves the same manual job running to completion.
    await q('options-open').click();
    for (const id of ['auto-preview','auto-audio','auto-vmaf']) await q(id).uncheck();
    await q('options-close').click();
    await q('inspect').click();
    await held();
    assert(await encB.isEnabled() && await q('b').isDisabled());
    await decide(encB,false);
    assert(await stop.isVisible() && await dialog.isHidden());
    await release();
    await q('results').waitFor({timeout:30000});
    assert(await dialog.isHidden() && await stop.isHidden());

    // With both decks present, preserve both names and cues across cancellation.
    await load('a');
    await q('start-b').fill('0.5');
    await q('compare').click();
    await held();
    await decide(encB,true);
    assert(await dialog.isHidden());
    assert.match(await q('action-receipt').innerText(),/Stopping analysis.*ENC/);
    await press(enc); // A second key cannot replace the pending request.
    assert.match(await q('action-receipt').innerText(),/Waiting for analysis/);
    await release();
    await opened('a'); // Both keys use A after the pending analysis stops.
    assert.deepEqual(await names(),['a.mp4','b.mp4']);
    assert.equal(await q('start-b').inputValue(),'0.5');
    assert(await q('results').isHidden());

    // An exception during setup must release the job before another click.
    await page.evaluate(()=>{
        const el=document.getElementById('status');
        const {set,get}=Object.getOwnPropertyDescriptor(Node.prototype,'textContent');
        Object.defineProperty(el,'textContent',{configurable:true,get,set(value){
            if(value==='Preparing local previews…'){
                delete el.textContent;
                throw Error('Synthetic setup failure');
            }
            set.call(el,value);
        }});
    });
    await q('compare').click();
    await q('status').filter({hasText:'Could not compare'}).waitFor();
    assert(await enc.isEnabled() && await stop.isHidden());
    await enc.focus();
    await enc.press('Enter');
    await opened('a');

    // A playback task must retain its original lock.
    await q('watch').click();
    await held();
    assert(await enc.isDisabled() && await encB.isDisabled());
    await stop.click();
    await release();
    await stop.waitFor({state:'hidden'});
    assert(await enc.isEnabled() && await encB.isEnabled());
    console.log('PASS ENC feedback, manual choice, automatic interruption, deck routing, setup recovery and playback lock');
},'video');
