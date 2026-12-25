// The trusted AVC fixture omits picture 16 from B. Only the optional browser
// model is mocked. The player decodes, matches and paints the real samples.
const assert=require('node:assert/strict');
const localPlayer=require('./local-player.cjs');

localPlayer(async (page,file)=>{
    const q=id=>page.locator('#'+id);
    const calls=()=>page.evaluate(()=>window.visionTest.calls);
    await page.addInitScript(()=>{
        const state=window.visionTest={calls:[],availability:'available'};
        Object.defineProperty(globalThis,'LanguageModel',{configurable:true,value:{
            async availability({expectedInputs}) {
                // The optional gap model is separate from startup text readiness.
                if (expectedInputs.length===1 && expectedInputs[0].type==='text') return 'unavailable';
                state.calls.push('availability');
                return state.availability;
            },
            async create() {
                state.calls.push('create');
                return {
                    async prompt(messages) {
                        const parts=messages.flatMap(message=>message.content);
                        const images=parts.filter(part=>part.type==='image' && part.value!=null);
                        state.calls.push({images:images.length});
                        // Simulate a model that can finish even after navigation.
                        return new Promise(resolve=>{state.finish=()=>resolve('motion');});
                    },
                    destroy() { state.calls.push('destroy'); }
                };
            }
        }});
    });
    await page.goto(page.url()+'#avc-preview');
    async function measure() {
        await page.reload();
        await q('avc-control').check();
        for (const side of ['a','b']) await q(side).setInputFiles(file(side+'.mp4'));
        await q('compare').click();
        await q('results').waitFor({timeout:30000});
        await q('jump').click();
        assert.match(await q('position').textContent(),/Unpaired A/);
        await q('tab-report').click();
        await q('gap-analyze').click();
        await q('gap-observed').filter({hasText:'A #16'}).waitFor();
        assert((await q('gap-check').innerText()).trim());
        const grid=page.locator('canvas#gap-grid, #gap-grid canvas');
        await grid.first().waitFor();
        assert(await grid.evaluateAll(canvases=>canvases.length>0 && canvases.every(c=>{
            const pixels=c.getContext('2d').getImageData(0,0,c.width,c.height).data;
            return pixels.some((value,i)=>i%4!==3 && value>0);
        })),'empty gap preview');
        assert.equal(await q('count').textContent(),'47');
        assert.deepEqual(await calls(),[],'measuring the gap invoked the optional model');
    }
    const session=['availability','create',{images:1}];
    async function ask() {
        await q('gap-model').click();
        await page.waitForFunction(()=>!!window.visionTest.finish);
        assert.deepEqual(await calls(),session);
    }
    async function finish() {
        await page.evaluate(()=>window.visionTest.finish());
        await page.waitForFunction(()=>window.visionTest.calls.includes('destroy'));
        assert.deepEqual(await calls(),[...session,'destroy']);
        assert.equal(await q('count').textContent(),'47');
    }
    await measure();
    const observed=await q('gap-observed').textContent();
    await ask();
    await finish();
    await q('gap-hint').filter({hasText:/motion/i}).waitFor();
    assert.equal(await q('gap-observed').textContent(),observed);

    await measure();
    await ask();
    await q('next').click();
    assert.match(await q('position').textContent(),/Pair 16 /);
    await finish();
    assert(await q('gap-hint').filter({hasText:/motion/i}).isHidden(),'late hint on a matched pair');
    assert(await q('gap-observed').filter({hasText:'A #16'}).isHidden(),'stale observation');

    await measure();
    await page.evaluate(()=>{window.visionTest.availability='unavailable';});
    await q('gap-model').click();
    await page.waitForFunction(()=>window.visionTest.calls.length>0);
    assert.deepEqual(await calls(),['availability']);
    assert.equal(await q('gap-observed').textContent(),observed);
    assert.equal(await q('count').textContent(),'47');
    console.log('PASS measured gap, explicit single-image model request, stale reply and unavailable model');
});
