// SPDX-License-Identifier: LGPL-2.1-or-later
// Exercise the real shelf and deck controls without a browser encoder or scoring.
'use strict';
const assert=require('node:assert/strict');
const {readFileSync}=require('node:fs');

require('./local-player.cjs')(async(page,fixture)=>{
    const q=id=>page.locator('#'+id);
    const tab=process.env.VIDEOBENCH_WEBKIT==='1'?'Alt+Tab':'Tab';
    const manual=['auto-preview','auto-vmaf','auto-audio','auto-mux','auto-ai'];
    await q('options-open').click();
    for (const id of manual) {
        await q(id).uncheck();
        await q(id).dispatchEvent('change');
    }
    await q('options-close').click();

    // A common unbroken prefix forces the shelf to wrap and the closed
    // pickers to retain the distinguishing source / encode labels up front.
    const prefix='Camera'.repeat(18);
    const names=[prefix+'Master.mp4',prefix+'Copy.mp4',prefix+'Alternate.mp4'];
    const clips=['a.mp4','b.mp4'].map(name=>readFileSync(fixture(name),'base64'));
    await page.evaluate(async({names,clips})=>{
        const {packTapeSet,saveTapeMedia}=await import('./result-store.js');
        const [a,b]=clips.map((data,i)=>new File([Uint8Array.from(atob(data),c=>c.charCodeAt(0))],
            names[i],{type:'video/mp4'}));
        const card={id:crypto.randomUUID(),created:Date.now(),title:'Long labels',summary:names.join(' / '),
            originalFiles:true,decks:'ab',a:'0',b:'0',span:'',report:null};
        const media={a,b};
        packTapeSet(card,media,[{file:a,id:1,role:'source',parent:null},{file:b,id:2,role:'encode',parent:1}]);
        await saveTapeMedia(card,media);
    },{names,clips});
    const saved=q('local-tapes').locator('article').filter({hasText:'Long labels'});
    await q('show-tapes').click();
    await saved.getByRole('button',{name:'Load',exact:true}).click();
    await q('tape-window').waitFor({state:'hidden'});

    async function layout(view) {
        const issues=await page.evaluate(async view=>{
            await new Promise(done=>requestAnimationFrame(()=>requestAnimationFrame(done)));
            const errors=[];
            const nodes=selector=>document.querySelectorAll(selector);
            if (document.documentElement.scrollWidth>innerWidth+1) errors.push('page overflow');
            const containers=view==='shelf'?'#tape-window,#tape-set,#tape-members,#tape-members li,#local-tapes article':
                '#takes-a,#takes-b,#status';
            for (const el of nodes(containers)) {
                const box=el.getBoundingClientRect();
                if (!box.width || box.left < -1 || box.right>innerWidth+1 || el.scrollWidth>el.clientWidth+1)
                    errors.push((el.id || el.tagName)+' outside viewport or overflowing');
            }
            const groups=view==='shelf'?'#tape-members li':'.tape-takes';
            for (const group of nodes(groups)) {
                const bounds=group.getBoundingClientRect();
                let last;
                for (const el of group.children) {
                    if (el.hidden) continue;
                    const box=el.getBoundingClientRect();
                    if (!box.height || box.width<60 || box.left<bounds.left-1 || box.right>bounds.right+1 ||
                        box.top<bounds.top-1 || box.bottom>bounds.bottom+1) errors.push((el.id || el.tagName)+' clipped');
                    if (last && box.left<last.right-1 && box.top<last.bottom-1) errors.push('overlapping tape controls');
                    last=box;
                }
            }
            return errors;
        },view);
        assert.deepEqual(issues,[],view+' at '+page.viewportSize().width+'px — '+issues.join(', '));
    }

    await page.setViewportSize({width:320,height:640});
    await q('b').setInputFiles({name:names[2],mimeType:'video/mp4',buffer:readFileSync(fixture('b.mp4'))});
    await q('tape-take-b').waitFor();
    await layout('add source');
    await q('inspect-b').press(tab);
    assert(await q('tape-take-b').evaluate(el=>el===document.activeElement));
    assert.equal(await q('tape-take-b').locator('option:checked').textContent(),names[2]);
    await q('tape-take-b').selectOption('keep');
    assert.equal(await q('tape-take-b').inputValue(),'3');
    assert((await q('status').textContent()).includes(names[2]));
    await layout('kept source');

    for (const [side,id] of [['a',2],['b',1]]) {
        const picker=q('tape-take-'+side);
        await q('inspect-'+side).press(tab);
        assert(await picker.evaluate(el=>el.matches(':focus-visible')),'Tab to picker '+side);
        assert.match(await picker.getAttribute('aria-label'),new RegExp('deck '+side,'i'));
        await picker.selectOption(String(id));
        assert.equal(await q('name-'+side).textContent(),names[id-1]);
        const label=await picker.getAttribute('title');
        assert.match(label,id===1?/^Source 1/:/^Encode 2/);
        assert(label.includes(' · '+names[id-1]+' · ') && label.endsWith(' MiB'));
    }
    const members=q('tape-members').locator('li');
    const remove=members.last().getByRole('button',{name:'Remove'});
    for (const [width,height] of [[320,640],[390,844],[1366,768]]) {
        await page.setViewportSize({width,height});
        await layout('pickers');
        await q('show-tapes').press('Enter');
        await saved.waitFor();
        assert.deepEqual(await members.getByRole('button').allTextContents(),['Deck B','Deck A','Remove']);
        const labels=await members.locator('span').allTextContents();
        assert(labels.every((label,i)=>label.includes(' · '+names[i]+' · ') && label.endsWith(' MiB')));
        await layout('shelf');
        await q('shelf-b').press(tab);
        if (await q('tape-members').evaluate(el=>el===document.activeElement)) await page.keyboard.press(tab);
        assert(await remove.evaluate(el=>{
            const list=el.closest('ul'), bounds=list.getBoundingClientRect(), box=el.getBoundingClientRect();
            const style=getComputedStyle(el), ring=parseFloat(style.outlineWidth)+parseFloat(style.outlineOffset);
            return el.matches(':focus-visible') && style.outlineStyle!=='none' &&
                box.right+ring<=bounds.left+list.clientWidth+1 && box.bottom+ring<=bounds.top+list.clientHeight+1 &&
                box.top-ring>=bounds.top-1;
        }),'Tab should reveal Remove and its focus ring at '+width+'px');
        await page.keyboard.press('Escape');
        await q('tape-window').waitFor({state:'hidden'});
    }
    for (const id of manual) assert(!await q(id).isChecked(),id);
    console.log('PASS long source and encode names, keyboard navigation and shelf at 320, 390 and 1366 px');
},'video');
