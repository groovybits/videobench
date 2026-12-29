// Only the empty console and device-local preference are needed for this check.
const assert=require('node:assert/strict');
require('./local-player.cjs')(async page=>{
    const q=id=>page.locator('#'+id);
    const open=()=>q('options-open').click();
    const close=()=>q('options-close').click();
    const finish=value=>page.locator('#console-finish [value='+value+']');
    const applied=value=>page.locator('body[data-finish='+value+'] #console-finish input[value='+value+']:checked').waitFor({state:'attached'});
    const saved=()=>q('finish-status').filter({hasText:'Saved on this device.'}).waitFor();
    const styles=()=>page.evaluate(()=>{
        const appearance=el=>{
            const style=getComputedStyle(el);
            return [style.background,style.color,style.filter,style.opacity];
        };
        return {
            shell:['.rack','.deck','.review','.selector'].map(sel=>appearance(document.querySelector(sel))),
            signals:Array.from(document.querySelectorAll('#screen, #screen *, .signal-line i, #bay-scopes canvas'),appearance),
            dials:['.time-window','.signal-bank','#clock-a','#clock-b'].map(sel=>appearance(document.querySelector(sel))),
            checks:Array.from(document.querySelectorAll('#options-view input[type=checkbox]'),c=>c.checked)
        };
    });
    await page.locator('#show-signals:enabled').waitFor();
    await open();
    assert(await page.getByRole('radio',{name:'Light Silver'}).isChecked());
    await applied('silver');
    const viewport=page.viewportSize();
    const original=await styles();
    assert(!await page.evaluate(async()=> (await indexedDB.databases()).some(db=>db.name==="ensomnia-console-appearance")));
    await finish('silver').press('ArrowLeft');
    await applied('classic');
    await saved();
    const dark=await styles();
    assert.notDeepEqual(dark.dials,original.dials);
    assert.deepEqual(dark.signals,original.signals);
    await close();
    await page.reload();
    await applied('classic');
    await open();
    await finish('classic').press('ArrowRight');
    await applied('silver');
    await saved();
    const silver=await styles();
    const keys=await page.evaluate(()=>['#tab-streams','#play-a','#play-b','#encoder-open','#show-tapes','#options-open'].map(
        id=>getComputedStyle(document.querySelector(id)).backgroundImage));
    assert(keys[0].includes('gradient') && keys.every(item=>item===keys[0]),'Silver keys should match the inactive tabs');
    assert.deepEqual(silver.signals,original.signals);
    assert.deepEqual(silver.checks,original.checks);
    silver.shell.forEach((item,i)=>assert.notDeepEqual(item,dark.shell[i]));
    await close();
    await page.reload();
    await applied('silver');
    await open();
    await page.getByRole('radio',{name:'Macroblock'}).check();
    await saved();
    const blocks=await styles();
    assert.deepEqual(blocks.signals,original.signals);
    assert.deepEqual(blocks.checks,original.checks);
    blocks.shell.forEach((item,i)=>assert.notDeepEqual(item,silver.shell[i]));
    const pattern=()=>page.evaluate(()=>getComputedStyle(document.querySelector('.deck')).backgroundImage);
    const first=await pattern();
    assert(first.split('linear-gradient').length>60,'Render the colored pieces');
    await close();
    assert.equal(await pattern(),first,'Keep the pattern still while using the console');
    await page.reload();
    await applied('macroblock');
    assert.notEqual(await pattern(),first,'Draw a fresh pattern for the new session');
    await open();
    for (const [width,height] of [[320,568],[360,640],[390,844],[844,390],[1024,768],[1440,960]]) {
        await page.setViewportSize({width,height});
        assert(await q('options-view').evaluate(dialog=>{
            const labels=Array.from(dialog.querySelectorAll('#console-finish label'));
            return document.documentElement.scrollWidth<=innerWidth+1 && dialog.scrollWidth<=dialog.clientWidth+1 &&
                labels.every(el=>el.offsetHeight>=44 && el.scrollWidth<=el.clientWidth+1 &&
                    el.offsetHeight<2*parseFloat(getComputedStyle(el).lineHeight)+32);
        }),'Finish labels must fit at '+width);
    }
    await page.setViewportSize(viewport);
    await finish('classic').check();
    await saved();
    assert.deepEqual(await styles(),dark);
    await close();
    await page.reload();
    await applied('classic');

    // Without storage, changing finish should remain usable and warn honestly.
    await page.addInitScript(()=>Object.defineProperty(window,'indexedDB',{value:undefined}));
    await page.reload();
    await open();
    await applied('silver');
    await finish('classic').check();
    await applied('classic');
    await q('finish-status').filter({hasText:'Could not save'}).waitFor();
    await close();
    await page.reload();
    await open();
    assert(await finish('silver').isChecked());
    console.log('PASS console finishes, isolated colors, keyboard selection, six widths, reload and storage denial');
},'empty');
