// Test the actual signal picker and transport report, including the time
// between a seek and the verified canvas arriving on each deck.
const assert=require('node:assert/strict');
require('./local-player.cjs')(async page=>{
    const q=id=>page.locator('#'+id);
    // Check the report in isolation, including closing it between samples.
    await q('options-open').click();
    await q('auto-vmaf').check();
    await q('auto-vmaf').uncheck();
    await q('options-close').click();
    for (const demo of ['demo-run','demo-damaged']) {
        await q('show-signals').click();
        await page.locator('#signal-grid button[value=captions]').click();
        await q(demo).click();
        await q('ts-cc-status').waitFor();
        const overlay=q('ts-cc-overlay');
        const pictures=await overlay.isEnabled();
        const seek=async index=>q('ts-position').evaluate((input,i)=>{
            input.value=i;
            input.dispatchEvent(new Event('input'));
        },index);
        for (const width of [1400,390,320]) {
            await page.setViewportSize({width,height:width===320?568:844});
            // Wait until the viewport and its container queries have settled.
            await page.evaluate(()=>new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve))));
            await q('ts-view').evaluate(el=>el.scrollTop=0);
            const layout=()=>page.evaluate(()=>{
                const report=document.querySelector('#ts-view');
                const panel=document.querySelector('#ts-captions');
                const nodes=[report,panel,...panel.querySelectorAll(
                    '#ts-cc-status,article,.ts-caption-holder,.ts-caption-info,.ts-caption-errors'),
                    document.querySelector('#ts-position')];
                for (const node of nodes) {
                    if (node.scrollWidth>node.clientWidth+1) throw Error('Overflow in '+(node.id||node.className));
                }
                for (const node of panel.querySelectorAll('.ts-caption-screen:not([hidden])')) {
                    const frame=node.getBoundingClientRect();
                    const grid=node.querySelector('.ts-caption-grid').getBoundingClientRect();
                    if (!grid.width || !grid.height || grid.top<frame.top-1 || grid.bottom>frame.bottom+1)
                        throw Error('Caption grid outside '+node.id);
                }
                return nodes.flatMap(el=>{
                    const rect=el.getBoundingClientRect();
                    return [rect.top,rect.height];
                });
            });
            const reference=await layout();
            const stable=async label=>{
                const now=await layout();
                for (const [i,value] of now.entries()) {
                    assert(Math.abs(value-reference[i])<=1,
                        [demo,width,label,'geometry',i,reference[i],'to',value].join(' '));
                }
            };
            if (demo==='demo-run') {
                for (const service of ['1','d1']) {
                    await q('ts-cc-service').selectOption(service);
                    for (const i of [0,30,45,66,81]) {
                        await seek(i);
                        await stable(service+' at '+i);
                        if (service==='d1' || pictures) assert.equal(await q('ts-cc-a-text').isVisible(),i===30||i===45);
                        if (i!==45 || !pictures) continue;
                        const grid=q('ts-cc-a').locator('.ts-caption-grid');
                        const before=await grid.boundingBox();
                        for (const key of ['a','b']) await q('ts-cc-'+key).locator('canvas').waitFor();
                        const after=await grid.boundingBox();
                        assert(Math.abs(before.y-after.y)<=1 && Math.abs(before.height-after.height)<=1,
                            'The caption moved when its source picture arrived');
                        await stable('decoded');
                        assert.equal(await q('ts-cc-a-text').innerText(),'FIRST FLASH');
                        await overlay.evaluate(button=>button.click());
                        await stable('off');
                        assert.equal(await q('ts-cc-a-text').isVisible(),service==='d1');
                        await overlay.evaluate(button=>button.click());
                        await stable('on');
                    }
                }
            } else {
                for (const i of [0,6,8,10,12]) {
                    await seek(i);
                    await stable('damaged at '+i);
                    if (i===6) assert.match(await q('ts-cc-status').innerText(),/Sequence gap/);
                    if (i===12) assert.equal(await q('ts-cc-b-text').innerText(),'SAFE');
                }
            }
            console.log('PASS',demo,width,'stable caption decks, status and transport controls');
        }
        await q('ts-close').click();
    }
},'empty');
