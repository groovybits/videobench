// SPDX-License-Identifier: LGPL-2.1-or-later
// Exercise the real shelf and deck controls without a browser encoder or scoring.
'use strict';
const assert=require('node:assert/strict');
const {readFileSync}=require('node:fs');
const phone={width:320,height:640};
const manualOptions=['auto-preview','auto-vmaf','auto-audio','auto-mux','auto-ai'];
const q=(page,id)=>page.locator('#'+id);

async function manual(page) {
    await q(page,'options-open').click();
    for (const id of manualOptions) {
        await q(page,id).uncheck();
        await q(page,id).dispatchEvent('change');
    }
    await q(page,'options-close').click();
}

// Check the rendered element and its hit target after scrolling it past the sticky header.
async function reachable(control) {
    await control.waitFor();
    const state=await control.evaluate(el=>{
        el.scrollIntoView({block:'center',inline:'nearest',behavior:'instant'});
        const r=el.getBoundingClientRect(), panel=el.closest('#tape-window');
        const hit=document.elementFromPoint(r.left+r.width/2,r.top+r.height/2);
        const select=el instanceof HTMLSelectElement;
        let clipped=false;
        if (select) {
            // Native selects may report the intrinsic width of their options as
            // scrollWidth even when the control itself fits and truncates text.
            for (let parent=el.parentElement;parent;parent=parent.parentElement) {
                const style=getComputedStyle(parent), box=parent.getBoundingClientRect();
                const x=/(hidden|clip|auto|scroll)/.test(style.overflowX);
                const y=/(hidden|clip|auto|scroll)/.test(style.overflowY);
                if ((x && (r.left<box.left+parent.clientLeft-1 ||
                    r.right>box.left+parent.clientLeft+parent.clientWidth+1)) ||
                    (y && (r.top<box.top+parent.clientTop-1 ||
                    r.bottom>box.top+parent.clientTop+parent.clientHeight+1))) clipped=true;
            }
            for (const x of [r.left+2,r.right-2]) {
                const target=document.elementFromPoint(x,r.top+r.height/2);
                if (!el.contains(target)) clipped=true;
            }
        }
        return {left:r.left,right:r.right,top:r.top,bottom:r.bottom,
            hit:el.contains(hit),pageWidth:document.documentElement.scrollWidth,
            overflow:(!select && el.scrollWidth>el.clientWidth+1) ||
                !!panel && panel.scrollWidth>panel.clientWidth+1,clipped};
    });
    assert(state.left>=-1 && state.right<=phone.width+1 && state.top>=-1 &&
        state.bottom<=phone.height+1 && state.hit && state.pageWidth<=phone.width+1 && !state.overflow && !state.clipped,
        `${control} clipped at ${phone.width}px: ${JSON.stringify(state)}`);
}

async function relink(page,files) {
    const button=q(page,'tape-relink-pick');
    await reachable(button);
    const [picker]=await Promise.all([page.waitForEvent('filechooser'),button.click()]);
    assert(picker.isMultiple());
    await picker.setFiles(files);
}

async function freshRelink(source,recipe,files) {
    const mobile=process.env.VIDEOBENCH_WEBKIT==='1';
    const context=await source.context().browser().newContext({viewport:phone,
        isMobile:mobile,hasTouch:mobile,serviceWorkers:'block'});
    try {
        const page=await context.newPage();
        const errors=[];
        page.on('pageerror',error=>errors.push(error.message));
        const url=source.url(), origin=new URL(url).origin;
        await page.route('**/*',route=>new URL(route.request().url()).origin===origin ?
            route.continue() : route.abort());
        page.setDefaultTimeout(6500);
        await page.goto(url);
        assert.equal(await page.evaluate(()=>innerWidth),phone.width);
        await manual(page);
        const [a,b1,b2]=files;
        await q(page,'a').setInputFiles(a);
        await q(page,'b').setInputFiles(b1);
        await q(page,'start-a').fill('0.375');
        await q(page,'start-b').fill('0.75');
        await q(page,'show-tapes').click();
        await q(page,'local-tapes').getByText('No tapes saved yet.',{exact:true}).waitFor();

        let confirmation;
        page.once('dialog',dialog=>{
            confirmation=dialog.message();
            return dialog.dismiss();
        });
        const selection=[b1,recipe,b2,a];
        await relink(page,selection);
        for (const id of ['tape-message','tape-relink-status']) {
            await reachable(q(page,id).filter({hasText:/^Recipe cancelled\. The current decks are unchanged\. Select the recipe and recordings again when ready\.$/}));
        }
        assert(confirmation?.startsWith('Replace the working decks with this recipe?'));
        assert(confirmation.includes(b1.name));
        assert.equal(await q(page,'name-a').textContent(),a.name);
        assert.equal(await q(page,'name-b').textContent(),b1.name);
        assert.equal(await q(page,'start-a').inputValue(),'0.375');
        assert.equal(await q(page,'start-b').inputValue(),'0.75');
        await reachable(q(page,'close-tapes'));

        page.once('dialog',dialog=>dialog.accept());
        await relink(page,selection);
        await q(page,'tape-window').waitFor({state:'hidden',timeout:15000});
        await reachable(q(page,'status').filter({hasText:'Other B takes are available in the tape controls.'}));
        assert.equal(await q(page,'name-a').textContent(),a.name);
        assert.equal(await q(page,'name-b').textContent(),b2.name);
        assert.equal(await q(page,'start-a').inputValue(),'0.125');
        assert.equal(await q(page,'start-b').inputValue(),'0.5');
        const picker=q(page,'tape-take-b');
        await reachable(picker);
        assert((await picker.locator('option:checked').textContent()).includes(b2.name));
        assert.equal(await q(page,'name-b').getAttribute('title'),b2.name);
        const prior=picker.locator('option').filter({hasText:b1.name});
        await picker.selectOption(await prior.getAttribute('value'));
        assert.equal(await q(page,'name-b').textContent(),b1.name);
        assert.equal(await q(page,'name-b').getAttribute('title'),b1.name);
        assert.deepEqual(errors,[]);
    } finally {
        await context.close();
    }
}

require('./local-player.cjs')(async(page,fixture)=>{
    const q=id=>page.locator('#'+id);
    const tab=process.env.VIDEOBENCH_WEBKIT==='1'?'Alt+Tab':'Tab';
    await manual(page);

    // A common unbroken prefix forces the shelf to wrap and the closed
    // pickers to retain the distinguishing source / encode labels up front.
    const prefix='Camera'.repeat(18);
    const names=[prefix+'Master.mp4',prefix+'Copy.mp4',prefix+'Alternate.mp4'];
    const files=['a.mp4','b.mp4','sound-b.mp4'].map((file,i)=>
        ({name:names[i],mimeType:'video/mp4',buffer:readFileSync(fixture(file))}));
    const clips=files.slice(0,2).map(file=>file.buffer.toString('base64'));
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

    await page.setViewportSize(phone);
    await q('b').setInputFiles(files[2]);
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
    for (const id of manualOptions) assert(!await q(id).isChecked(),id);
    console.log('PASS long source and encode names, keyboard navigation and shelf at 320, 390 and 1366 px');

    await page.setViewportSize(phone);
    await q('tape-take-a').selectOption('1');
    await q('tape-take-b').selectOption('3');
    await q('start-a').fill('0.125');
    await q('start-b').fill('0.5');
    await reachable(q('show-tapes'));
    await q('show-tapes').click();
    await q('tape-title').fill('Long portable tape');
    await reachable(q('save-tape'));
    await q('save-tape').click();
    const card=q('local-tapes').locator('article').filter({hasText:'Long portable tape'});
    const exportButton=card.getByRole('button',{name:'Save recipe',exact:true});
    await reachable(exportButton);
    const [download]=await Promise.all([page.waitForEvent('download'),exportButton.click()]);
    const recipe={name:download.suggestedFilename(),mimeType:'application/json',
        buffer:readFileSync(await download.path())};
    assert.equal(JSON.parse(recipe.buffer).members.length,3);
    await reachable(q('tape-message').filter({hasText:'Recipe saved without media.'}));
    await freshRelink(page,recipe,files);
    console.log('PASS 320px TapeDeck recipe actions and messages, cancelled replacement, and fresh-profile retry');
});
