// SPDX-License-Identifier: LGPL-2.1-or-later
// No clips or language model. Exercise the native availability bridge in an empty player.
const assert=require('node:assert/strict');
require('./local-player.cjs')(async page=>{
    await page.addInitScript(()=>{
        const fake=window.probe={state:'available',calls:[],changes:0};
        const bridge={postMessage(body) {
            // The Mac app shares its bridge with empty-deck initialization.
            if (window.name==='videoBenchCapture' && body.op==='select') return Promise.resolve(false);
            fake.calls.push(body);
            if (fake.delay) return new Promise(resolve=>{fake.finish=resolve;});
            return Promise.resolve(fake.state);
        }};
        Object.defineProperty(window,'webkit',{configurable:true,value:{
            messageHandlers:{[window.name || 'videoBenchNotes']:bridge}
        }});
        // Test both directions of a background/foreground transition.
        fake.hide=hidden=>{
            Object.defineProperty(document,'hidden',{configurable:true,value:hidden});
            document.dispatchEvent(new Event('visibilitychange'));
        };
    });
    const q=id=>page.locator('#'+id);
    const done=()=>page.waitForFunction(()=>!document.getElementById('model-check').disabled);
    const calls=async count=>assert.deepEqual(await page.evaluate(()=>probe.calls),
        Array.from({length:count},()=>({op:'modelAvailability'})));
    for (const handler of ['videoBenchNotes','videoBenchCapture']) {
        await page.evaluate(name=>{window.name=name;},handler);
        await page.reload();
        await page.waitForFunction(()=>document.getElementById('gi-model').value==='local');
        await done();
        assert(await q('gi-auto-write').isChecked());
        await calls(1);
        await page.evaluate(()=>{
            const field=document.getElementById('gsi-question');
            field.value='Keep my question';
            field.dispatchEvent(new Event('input'));
            document.getElementById('gi-model').addEventListener('change',()=>probe.changes++);
            probe.hide(true);
            probe.state='disabled';
        });
        await calls(1);
        await page.evaluate(()=>probe.hide(false));
        await done();
        assert.match(await q('apple-model-status').textContent(),/Apple Intelligence is off/);
        assert.match(await q('gi-model').locator('option[value="local"]').textContent(),/Check setup/);
        assert.equal(await q('gi-model').inputValue(),'local');
        assert(!await q('gi-auto-write').isChecked());
        await calls(2);
        await page.evaluate(()=>{
            probe.state='available';
            window.dispatchEvent(new PageTransitionEvent('pageshow',{persisted:true}));
        });
        await done();
        assert.equal(await q('gi-model').locator('option[value="local"]').textContent(),'Apple Intelligence');
        assert.equal(await q('gsi-question').inputValue(),'Keep my question');
        assert.equal(await page.evaluate(()=>probe.changes),0);
        assert(await q('gi-auto-write').isChecked());
        await calls(3);
        await page.evaluate(()=>{
            const menu=document.getElementById('gi-model');
            menu.value='standard';
            menu.dispatchEvent(new Event('change'));
            probe.hide(true);
            probe.hide(false);
        });
        await done();
        assert.equal(await q('gi-model').inputValue(),'standard');
        assert.equal(await q('gsi-question').inputValue(),'Keep my question');
        assert(!await q('gi-auto-write').isChecked());
        await calls(4);
        // Return before a previous check finishes. A stale reply must not
        // obscure the new state or choose another model.
        await page.evaluate(()=>{
            probe.delay=true;
            probe.hide(true);
            probe.hide(false);
            probe.delay=false;
            probe.state='preparing';
            probe.hide(true);
            probe.hide(false);
        });
        await done();
        await page.evaluate(()=>probe.finish('available'));
        assert(!await q('gi-auto-write').isChecked());
        await calls(6);
        assert.match(await q('apple-model-status').textContent(),/preparing the on-device model/);
        assert.equal(await q('gi-model').inputValue(),'standard');
        assert.equal(await q('gsi-question').inputValue(),'Keep my question');
        assert.equal(await page.evaluate(()=>probe.changes),1);
        console.log('PASS',handler,'rechecked on return, preserved chosen model and draft, ignored stale availability');
    }
},'empty');
