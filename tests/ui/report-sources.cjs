// Mobile-size browser model with a deterministic response and real local scoring.
const assert=require('node:assert/strict');
require('./local-player.cjs')(async(page,fixture)=>{
    await page.setViewportSize({width:390,height:844});
    const q=id=>page.locator('#'+id);
    await page.addInitScript(()=>{
        window.questions=[];
        Object.defineProperty(globalThis,'LanguageModel',{configurable:true,value:{
            async availability(){return 'available';},
            async create(){return {
                async prompt(text){
                    window.questions.push(text);
                    return 'Check the matched pictures before interpreting the score.';
                },
                destroy(){}
            };}
        }});
    });
    await page.reload();
    for(const side of ['a','b']) await q(side).setInputFiles(fixture('sound-'+side+'.mp4'));
    await q('tab-vmaf').click();
    await q('vmaf-inspect').click();
    await page.locator('#vmaf-options summary').click();
    await q('vmaf-assume').check();
    await q('vmaf-close').click();
    await q('compare').click();
    await q('offer-add').waitFor();
    await q('tab-report').click();
    await q('report-sound').filter({hasText:/Audio measured · A \+ B/}).waitFor({timeout:55000});
    await page.locator('#bay-report #offer-add').click();
    await page.locator('#vmaf-strip[data-state="success"]').waitFor({timeout:30000});
    assert(await q('vmaf-view').isHidden());
    await q('tab-gsi').click();
    await q('gi-model').selectOption('local');
    await q('gi-read').click();
    const links=q('gi-references').locator('.gi-sources');
    await q('gi-reference-label').click();
    await links.waitFor();
    assert(await links.evaluate(el=>el.scrollWidth<=el.clientWidth+1));
    assert.match(await links.textContent(),/Audio · A \+ B/);
    const check=async(label,target)=>{
        await links.getByRole('button',{name:label}).click();
        await q(target).waitFor();
        assert.equal(await page.evaluate(()=>document.activeElement.id),target);
        await q('tab-gsi').click();
    };
    await check(/^Preview · /,'report-name');
    await check(/^VMAF · 47 pairs/,'vmaf-overview');
    await check(/^Audio/,'audio-panel');
    if (!await q('gap-info').evaluate(e=>e.hidden)) {
        await check(/ gap/,'gap-label');
        assert(await q('gap-info').evaluate(el=>el.open));
    }
    assert.equal(await page.evaluate(()=>window.questions.length),1);
    await page.locator('#prompt-settings > summary').click();
    await q('gi-auto-write').check();
    await q('tab-report').click();
    await q('gi-written').filter({hasText:'Check the matched pictures'}).waitFor();
    await q('gi-overview').locator('.gi-sources').getByRole('button',{name:/^VMAF · 47 pairs/}).click();
    assert(await q('vmaf-overview').isVisible());
    assert.equal(await links.count(),1,'repainting the same score must preserve the conversation');
    assert.equal(await q('gi-overview').locator('.gi-sources').count(),1,'preserve the auto summary');
    assert.equal(await page.evaluate(()=>window.questions.length),2);
    await q('deck-more').locator('summary').click(); await q('clear').click();
    assert.equal(await page.locator('.gi-sources').count(),0);
    console.log('PASS mobile answer and automatic summary link to preview, VMAF and audio without extra prompts.');
});
