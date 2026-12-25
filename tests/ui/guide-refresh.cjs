// The same files can gain measurements without gaining a new conversation.
const assert=require('node:assert/strict');
require('./local-player.cjs')(async(page,file)=>{
    await page.addInitScript(()=>{
        window.questions=[];
        Object.defineProperty(window,'LanguageModel',{configurable:true,value:{
            async availability(){return 'available';},
            async create(){return {
                prompt(text){return new Promise(resolve=>questions.push({text,resolve}));},
                destroy(){}
            };}
        }});
    });
    await page.reload();
    const q=id=>page.locator('#'+id);
    const ask=async (question,n)=>{
        await q('gsi-question').fill(question);
        await q('gi-read').click();
        await page.waitForFunction(n=>questions.length===n,n);
    };
    const answer=async (n,text)=>{
        await page.evaluate(([n,text])=>questions[n-1].resolve(text),[n,text]);
        await q('gi-advice').filter({hasText:text}).waitFor();
    };
    const preview=async()=>{
        await q('compare').click();
        await page.waitForFunction(()=>!document.getElementById('results').hidden,null,{timeout:20000});
    };
    await q('options-open').click();
    await q('auto-preview').uncheck();
    await q('auto-audio').uncheck();
    await q('options-close').click();
    for (const side of ['a','b']) await q(side).setInputFiles(file(side+'.mp4'));
    await preview();
    await q('tab-gsi').click();
    await q('gi-model').selectOption('local');
    await ask('What should I check?',1);
    await answer(1,'Review both pictures around each gap.');
    await ask('Explain this comparison.',2);
    const advice='Inspect the matched pictures at the start.';
    await answer(2,advice);
    const draft='How do I read the timeline?';
    await q('gsi-question').fill(draft);
    await q('deck-more').locator('summary').click();
    await q('repeat-compare').click();
    await page.waitForFunction(()=>!document.getElementById('results').hidden,null,{timeout:20000});
    assert.equal(await q('gi-model').inputValue(),'local');
    assert.equal(await q('gsi-question').inputValue(),draft);
    assert.equal(await q('gi-advice').innerText(),advice);
    assert.equal(await q('gi-history').locator('article').count(),1);
    assert.equal(await page.evaluate(()=>questions.length),2,'never resubmit on refresh');
    await q('span').evaluate(el=>{el.value='.5';el.dispatchEvent(new Event('input'));});
    await preview();
    assert.equal(await q('gsi-question').inputValue(),draft);
    assert.equal(await q('gi-advice').innerText(),advice);
    assert(await q('gi-updated').isVisible(),'mark answers based on earlier measurements');
    await ask(draft,3);
    await q('span').evaluate(el=>{el.value='.7';el.dispatchEvent(new Event('input'));});
    await preview();
    await answer(3,'Use the time under each deck.');
    assert(await q('gi-updated').isVisible());
    assert(await q('gi-evidence').isHidden(),'discard links to an earlier run');
    await ask('What changed?',4);
    await q('b').setInputFiles(file('b.mp4'));
    await preview();
    assert.equal(await q('gi-model').inputValue(),'local');
    assert.equal(await q('gsi-question').inputValue(),'');
    assert.equal(await q('gi-advice').textContent(),'');
    assert.equal(await q('gi-history').locator('article').count(),0);
    await ask('Explain these results.',5);
    await page.evaluate(()=>questions[3].resolve('Discard this late reply.'));
    await answer(5,'This is the fresh reply.');
    assert.doesNotMatch(await q('gi-turns').textContent(),/Discard|timeline|matched pictures/);
    console.log('PASS draft, model, chat and earlier answers retained on reanalysis, same-name replacement and late reply isolated.');
},'video');
