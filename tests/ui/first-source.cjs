// SPDX-License-Identifier: LGPL-2.1-or-later
// Generated files, a built-in test reel and a held Play request only.
const assert=require('node:assert/strict');
const {readFileSync}=require('node:fs');
const {selectReel}=require('./test-card.cjs');
require('./local-player.cjs')(async(p,file)=>{
    const q=id=>p.locator('#'+id), picker=side=>q('tape-take-'+side);
    const auto=['auto-preview','auto-vmaf','auto-audio','auto-mux','auto-ai'];
    await p.setViewportSize({width:390,height:844});
    await q('options-open').click();
    for(const key of auto) {
        await q(key).uncheck();
        await q(key).dispatchEvent('change');
    }
    await q('options-close').click();
    const clip=(name,src='a')=>({name,mimeType:'video/mp4',buffer:readFileSync(file(src+'.mp4'))});
    const pending=async(side,name)=>{
        const menu=picker(side);
        assert(await menu.isVisible());
        assert(await q('keep-take-'+side).isHidden());
        assert.equal(await menu.inputValue(),'');
        assert.equal(await menu.locator('option:checked').textContent(),name);
        assert.equal(await menu.locator('option[value="keep"]').textContent(),'Keep '+name+' in working tape');
        assert.equal(await menu.getAttribute('title'),name);
    };
    const saved=side=>picker(side).evaluate(el=>Array.from(el.options,o=>o.value).filter(v=>/^\d+$/.test(v)));
    const capture=async label=>{
        if(process.env.SOURCE_SHOTS) await p.locator('.deck-a').screenshot({path:process.env.SOURCE_SHOTS+'/'+label+'.png'});
    };
    await q('a').setInputFiles(clip('First clip.mp4'));
    await pending('a','First clip.mp4');
    assert.deepEqual(await saved('a'),[]);
    assert(await picker('b').isHidden());
    await capture('first');
    await q('a').setInputFiles(clip('New.mp4','b'));
    await pending('a','New.mp4');
    assert(!(await picker('a').textContent()).includes('First clip'));
    await picker('a').selectOption('keep');
    assert.deepEqual(await saved('b'),['1']);
    assert.equal(await picker('a').locator('option[value="keep"]').count(),0);
    await picker('b').selectOption('1');
    assert.equal(await q('name-b').textContent(),'New.mp4');
    assert.equal(await picker('b').locator('option[value="keep"]').count(),0);
    await q('a').setInputFiles([clip('Alpha.mp4'),clip('Beta.mp4','b')]);
    assert.deepEqual(await saved('a'),['1','2','3']);
    await picker('a').selectOption('3');
    assert.equal(await q('name-a').textContent(),'Beta.mp4');
    await q('b').setInputFiles([clip('One.mp4'),clip('Two.mp4','b')]);
    await pending('b','One.mp4');
    await q('variant').selectOption('1');
    await pending('b','Two.mp4');
    assert.equal(await q('variant').locator('option').count(),2);
    await q('eject-b').click();
    assert.equal(await picker('b').locator('option[value="keep"]').count(),0);
    await q('eject-a').click();
    await selectReel(p,'compressed');
    await q('demo-copy').click();
    await q('encoder-close').click({timeout:15000});
    await pending('a','VideoBench-compressed.mp4');
    await picker('a').selectOption('keep');
    assert.deepEqual(await saved('a'),['1','2','3','4']);
    const events=[];
    await p.route('**/_queue/*',route=>{
        events.push(new URL(route.request().url()).pathname.split('/').pop());
        return route.fulfill({json:{ticket:'q'.repeat(32),position:1,limit:1}});
    });
    await q('a').setInputFiles(clip('Queued.mp4'));
    await q('play-a').click();
    await p.waitForFunction(()=>document.getElementById('status').textContent.includes('Queued'));
    await pending('a','Queued.mp4');
    assert.deepEqual(await picker('a').locator('option:enabled').evaluateAll(opts=>opts.map(o=>o.value)),['keep']);
    await picker('a').selectOption('keep');
    assert.deepEqual(await saved('b'),['1','2','3','4','5']);
    assert(await picker('a').isDisabled());
    assert(!events.includes('release'));
    await q('stop').click();
    await p.waitForFunction(()=>!document.getElementById('tape-take-a').disabled);
    assert.equal(events.filter(e=>e==='release').length,1);
    assert.equal(await picker('a').inputValue(),'5');
    await capture('kept');
    for (const key of auto) assert(!await q(key).isChecked());
    console.log('PASS first name without keep, replacement, keep once, multiple A, B variants, eject, Test Tapes and queued Play');
},'video');
