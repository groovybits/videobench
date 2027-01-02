// The test card skips one picture on B. The first match after it shows
// 1.250 s on A and 1.125 s on B. Equal x fractions cannot address both.
const assert=require('node:assert/strict');
const run=require('./browser.cjs');

run(async ({p,click,text,done})=>{
    await require('./test-card.cjs')(p);
    await done();
    const graphs=tab=>p.locator('#'+tab+'-panel .trace canvas');
    const times=tab=>graphs(tab).evaluateAll(nodes=>nodes.map(c=>
        c.hasAttribute('data-time-us')?Number(c.dataset.timeUs):null));
    async function seek(graph,us) {
        await graph.evaluate(c=>new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve))));
        const position=await graph.evaluate((c,time)=>{
            const {left,right,startUs,endUs}=c.dataset;
            const ratio=(time-startUs)/(endUs-startUs);
            return {x:c.clientWidth*(Number(left)+(right-left)*ratio),y:c.clientHeight/2};
        },us);
        if (process.env.VIDEOBENCH_WEBKIT==='1') await graph.tap({position});
        else await graph.click({position});
    }
    await click('tab-audio');
    assert.deepEqual(await times('audio'),[1250000,1250000,1125000,1125000]);
    const b=graphs('audio').nth(2);
    assert.equal(await b.getAttribute('data-side'),'1');
    await seek(b,1500000);
    assert.equal(await text('position'),'Pair 13 / 23');
    assert.deepEqual(await times('audio'),[1625000,1625000,1500000,1500000]);
    await b.press('ArrowRight');
    await click('tab-streams');
    assert.deepEqual(await times('streams'),[1750000,1625000]);
    await graphs('streams').first().press('Home');
    assert.equal(await text('position'),'Pair 1 / 23');

    // Unpaired pictures have no offset and no corresponding B marker.
    await p.locator('#show-gaps').check();
    await click('tab-audio');
    await seek(graphs('audio').first(),1125000);
    assert.equal(await text('position'),'Unpaired A');
    assert.deepEqual(await times('audio'),[1125000,1125000,null,null]);
    // Step on the same review timeline immediately after the graph jump.
    const review=p.locator('#review-timeline');
    assert.equal(await review.inputValue(),'10');
    for (const [control,step,position,clocks] of [
        ['next','11','Pair 10 / 23',[1250000,1250000,1125000,1125000]],
        ['prev','10','Unpaired A',[1125000,1125000,null,null]],
        ['prev','9','Pair 9 / 23',[1000000,1000000,1000000,1000000]],
        ['next','10','Unpaired A',[1125000,1125000,null,null]],
    ]) {
        await click(control);
        assert.equal(await review.inputValue(),step);
        assert.equal(await text('position'),position);
        assert.deepEqual(await times('audio'),clocks);
    }
    await click('tab-sync');
    assert.deepEqual(await times('sync'),[1125000,1125000]);
    await graphs('sync').first().press('ArrowRight');
    assert.equal(await text('position'),'Pair 10 / 23');
    // The drift window centers and the video samples lie on different grids.
    await seek(graphs('sync').nth(1),2000000);
    assert.deepEqual(await times('sync'),[2000000,2000000]);
    await click('tab-audio');
    assert.deepEqual(await times('audio'),[2000000,2000000,1875000,1875000]);
    assert.equal(await text('count'),'23');
    console.log('PASS · compact graphs follow deck timestamps, keyboard seeks, gap samples and tab changes');
},{reels:true});
