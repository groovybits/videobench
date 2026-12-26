// B omits A frame 15 and closes the timestamp gap. The preview counts
// pictures from one. The VMAF plots use zero-based full-file indices.
const assert=require('node:assert/strict');
require('./local-player.cjs')(async(page,fixture)=>{
    const q=id=>page.locator('#'+id);
    await page.goto(page.url()+'#avc-preview');
    await page.reload();
    await q('avc-control').check();
    await q('options-open').click();
    await q('auto-preview').uncheck();
    await q('auto-audio').uncheck();
    await q('auto-vmaf').check();
    await q('options-close').click();
    for(const side of ['a','b']) await q(side).setInputFiles(fixture(side+'.mp4'));
    await q('tab-vmaf').click();
    await q('vmaf-inspect').click();
    await page.locator('#vmaf-options summary').click();
    await q('vmaf-assume').check();
    await q('vmaf-close').click();
    await q('tab-report').click();
    await q('compare').click();
    await page.locator('#vmaf-strip:is([data-state=success],[data-state=error])').waitFor({timeout:55000});
    assert.equal(await q('vmaf-strip').getAttribute('data-state'),'success',await q('vmaf-state').textContent());
    assert.equal(await q('count').textContent(),'47');
    const review=q('review-timeline'), overview=q('vmaf-overview').locator('canvas');
    const clock=q('vmaf-overview').locator('.vm-clock'), detail=q('vmaf-readings').locator('.vm-trace');
    const clickFrame=async(canvas,a)=>{
        const {width,height}=await canvas.boundingBox();
        await canvas.click({position:{x:width*(a+.5)/48,y:height/2}});
    };
    const preview=async(a,b)=>{
        assert.equal(await review.inputValue(),String(a+1));
        assert.equal(await q('timeline').inputValue(),String(b+1));
        for(const [side,index] of [['a',a],['b',b]])
            assert((await q('clock-'+side).textContent()).includes((index/24).toFixed(3)+' s'));
    };
    const matched=async(a,b)=>{
        await preview(a,b);
        assert.equal(await overview.getAttribute('aria-valuenow'),String(a));
        assert.match(await clock.textContent(),new RegExp('^Preview .*A '+a+' / B '+b+' · NEG [0-9]+[.][0-9]{2}$'));
    };
    // The hidden tab must pick up the last seek, including the missing frame.
    await review.fill('12');
    await q('tab-vmaf').click();
    await matched(11,11);
    await review.fill('16');
    assert.match(await clock.textContent(),/gap .*No score/);
    assert.equal(await overview.getAttribute('aria-valuenow'),'15');
    await q('tab-report').click();
    await review.fill('25');
    await q('tab-vmaf').click();
    await matched(24,23);

    // Clicking a blank column never seeks or displays a neighboring score.
    await clickFrame(overview,15);
    assert.match(await clock.textContent(),/No score/);
    await preview(24,23);
    await clickFrame(overview,14);
    await matched(14,14);
    await overview.press('ArrowRight');
    await matched(16,15);
    await q('vmaf-inspect').click();
    await detail.waitFor();
    const cells=()=>q('vmaf-readings').locator('.vm-readout b').allTextContents();
    assert.deepEqual((await cells()).slice(0,3),['15','16','15']);
    await clickFrame(detail,28);
    await preview(28,27);
    assert.deepEqual((await cells()).slice(0,3),['27','28','27']);
    await detail.press('ArrowLeft');
    await preview(27,26);
    assert.deepEqual((await cells()).slice(0,3),['26','27','26']);
    await q('vmaf-close').click();
    await matched(27,26);
    await q('graphs-open').click();
    const plot=q('graphs-plots').locator('canvas').first();
    assert.equal(await q('graphs-metric').inputValue(),'A · VMAF NEG');
    await q('graphs-second').selectOption({label:'B · Mean luma'});
    assert.equal(await q('graphs-plots').locator('canvas').count(),2);
    assert.match(await q('graphs-clock').textContent(),/A 1.125000 s.*B 1.083333 s/);
    await q('graphs-in').click();
    assert.match(await q('graphs-fit').textContent(),/2×/);
    await plot.press('ArrowRight');
    await preview(28,27);
    await q('graphs-position').evaluate(e=>{e.value=15;e.dispatchEvent(new Event('input'));});
    assert.match(await plot.getAttribute('aria-valuetext'),/No matching score/);
    assert.equal(await review.inputValue(),'16');
    await q('graphs-next').click();
    await preview(16,15);
    await q('graphs-fit').click();
    await plot.click({position:{x:(await plot.boundingBox()).width/2,y:50}});
    assert(Number(await q('graphs-position').inputValue())>16);
    assert(await q('graphs-view').evaluate(el=>el.scrollWidth<=el.clientWidth+1));
    await page.waitForFunction(()=>document.querySelectorAll('.gx-plot canvas').length===2);
    assert(await q('graphs-plots').evaluate(el=>el.clientHeight<=window.innerHeight * .8));
    if(process.env.GRAPH_SHOT)await page.screenshot({path:process.env.GRAPH_SHOT});
    const position=await review.inputValue();
    await q('graphs-close').click();
    await q('tab-picture').click();
    await q('tab-vmaf').click();
    assert.equal(await review.inputValue(),position);
    console.log('PASS graph pair, zoom, scrubbing, keyboard, missing score and tab return.');
    console.log('PASS VMAF follows preview seeks across tabs, preserves a gap and seeks both decks from both plots.');
},'video');
