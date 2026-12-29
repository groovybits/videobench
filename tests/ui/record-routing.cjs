// SPDX-License-Identifier: LGPL-2.1-or-later
// node tests/ui/record-routing.cjs. Generated A has 48 pictures, B has 47.
const assert=require('node:assert/strict');
const {quick}=require('./encoder-panels.cjs');
const {execFileSync}=require('node:child_process');
require('./local-player.cjs')(async(page,fixture)=>{
    const q=id=>page.locator('#'+id);
    const from=q('encoder-from'),to=q('encoder-to'),run=q('encoder-run');
    const ready=()=>q('encoder-preflight[data-state=ready]').waitFor();
    const names=()=>Promise.all(['a','b'].map(side=>q('name-'+side).textContent()));
    const route=()=>Promise.all([from.inputValue(),to.inputValue()]);
    async function pick(side) {
        await from.selectOption(side);
        const [chooser]=await Promise.all([page.waitForEvent('filechooser'),q('encoder-source').click()]);
        assert.equal(await chooser.element().getAttribute('id'),side);
        await chooser.setFiles(fixture(side+'.mp4'));
        await q('encoder-source').filter({hasText:side+'.mp4'}).waitFor();
    }
    async function confirm(side,accept) {
        const [prompt]=await Promise.all([page.waitForEvent('dialog').then(async dialog=>{
            if (accept) await dialog.accept();
            else await dialog.dismiss();
            return dialog;
        }),run.click()]);
        assert.equal(prompt.type(),'confirm');
        assert.match(prompt.message(),new RegExp('\\b'+side.toUpperCase()+'\\b'));
    }
    async function cancel() {
        // Stop on a partial frame count, even when the copy finishes faster than a second click.
        await q('encode-meter').evaluate(bar=>{
            const observer=new MutationObserver(()=>{
                if (bar.value>0 && bar.value<99) {
                    observer.disconnect();
                    document.getElementById('encoder-stop').click();
                }
            });
            observer.observe(bar,{attributes:true,attributeFilter:['value']});
        });
        await run.click();
        await q('encoder-status').filter({hasText:/cancelled/i}).waitFor({timeout:30000});
    }
    async function record(source,target,{solo=false}={}) {
        const other=source==='a'?'b':'a';
        await page.reload();
        await q('options-open').click();
        for (const id of ['auto-preview','auto-audio','auto-vmaf']) await q(id).uncheck();
        await q('options-close').click();
        if (!solo) {
            await q(other).setInputFiles(fixture(other+'.mp4'));
            await q('start-'+other).fill('0.5');
        }
        await q('encoder-open').click();
        await quick(page);
        if (solo) assert.deepEqual(await route(),['a','b'],'Empty bench should default to A → B');
        await pick(source);
        await quick(page);
        if (solo) {
            await ready();
            await q('encoder-close').click();
            await q('encoder-view').waitFor({state:'hidden'});
            await q('encoder-open-b').click();
            await quick(page);
            assert.deepEqual(await route(),['b','b'],'ENC on B should default to B → B');
            assert(await q('eject-a').isDisabled());
        }
        await to.selectOption(target);
        await ready();
        assert.deepEqual(await route(),[source,target]);
        const before=await names();
        if (!solo) assert.deepEqual(before,['a.mp4','b.mp4']);
        if (source===target || source==='b') {
            if (source===target) await confirm(source,false);
            else await cancel();
            await ready();
            assert.deepEqual(await names(),before);
            assert.deepEqual(await route(),[source,target]);
            if (!solo) assert.equal(await q('start-'+other).inputValue(),'0.5');
            assert(await q('record-handoff').isHidden());
        }
        if (source===target) await confirm(source,true);
        else await run.click();
        await q('encoder-stop').waitFor({state:'hidden',timeout:30000});
        assert.match(await q('encoder-status').textContent(),new RegExp('Copy ready in '+target.toUpperCase()));
        assert.equal(await q('encode-meter').getAttribute('aria-valuetext'),'100% · Ready in deck '+target.toUpperCase());
        const [download]=await Promise.all([page.waitForEvent('download'),
            q('encoder-view').getByRole('button',{name:'Save MP4',exact:true}).click()]);
        const expected=[...before];
        expected[target==='a'?0:1]=download.suggestedFilename();
        assert.deepEqual(await names(),expected);
        assert.equal(await q('start-'+target).inputValue(),'0');
        if (!solo && source===target) assert.equal(await q('start-'+other).inputValue(),'0.5');
        const frames=Number(execFileSync('ffprobe',['-v','error','-select_streams','v:0','-count_frames',
            '-show_entries','stream=nb_read_frames','-of','csv=p=0',await download.path()]));
        assert.equal(frames,source==='a'?48:47,'Saved movie must come from the selected deck');
        if (solo) {
            await q('encoder-view').getByRole('button',{name:'Analyze',exact:true}).click();
            await q('results').waitFor({timeout:30000});
            assert.equal(await q('mode-b').getAttribute('aria-pressed'),'true');
            assert(await q('mode-a').isDisabled());
        }
        console.log('PASS',source.toUpperCase(),'→',target.toUpperCase(),frames,'decoded frames');
    }
    await record('b','b',{solo:true});
    await record('b','a');
    await record('a','a');
    await record('a','b');

    async function automatic(pair) {
        await page.reload();
        await q('options-open').click();
        for (const id of ['auto-preview','auto-audio','auto-vmaf']) await q(id).uncheck();
        await q('options-close').click();
        await q('a').setInputFiles(fixture('a.mp4'));
        if (pair) await q('b').setInputFiles(fixture('b.mp4'));
        await q('options-open').click();
        await q('auto-preview').check();
        await q('options-close').click();
        await q('encoder-open').click();
        await quick(page);
        assert.deepEqual(await route(),['a','b'],'Prefer A → B whenever A is loaded');
        if (pair) await from.selectOption('b');
        await to.selectOption('a');
        await ready();
        assert(await q('delivery-mode').isVisible(),'All browser deck routes can enter Advanced');
        assert(await q('second-bitrate').isHidden());
        assert(await q('encoder-view').evaluate(el=>el.scrollWidth<=el.clientWidth+1));
        await page.evaluate(()=>{
            // A solo inspection has no pair to archive, so it never emits
            // benchmeasured. Both paths expose Stop once per analysis.
            window.analyses=0;
            new MutationObserver(changes=>{
                for (const change of changes) if (change.oldValue!==null) window.analyses++;
            }).observe(document.getElementById('stop'),{attributeFilter:['hidden'],attributeOldValue:true});
        });
        if (pair) await run.click();
        else await confirm('a',true);
        const expected=pair?/Comparison ready.*preview pairs/:/Analysis ready.*Deck A.*preview pictures/;
        await q('record-handoff').filter({hasText:expected}).waitFor({timeout:30000}).catch(async error=>{
            throw Error(await q('encoder-view').innerText(),{cause:error});
        });
        assert(await from.isDisabled() && await to.isDisabled());
        await q('record-return').click();
        assert.equal(await q('tab-report').getAttribute('aria-selected'),'true');
        assert.equal(await page.evaluate(()=>window.analyses),1);
        console.log('PASS automatic',pair?'B → A comparison':'A → A solo analysis');
    }
    await page.setViewportSize({width:360,height:740});
    await automatic(false);
    await automatic(true);
},'video');
