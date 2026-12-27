// The native file chooser opens during the tap. Its cancellation must preserve both decks.
const assert=require('node:assert/strict');
require('./local-player.cjs')(async(page,file)=>{
    await page.setViewportSize({width:390,height:844});
    for (const side of ['a','b']) {
        const [picker]=await Promise.all([
            page.waitForEvent('filechooser'),page.locator('label.select-file[for="'+side+'"]').click()
        ]);
        assert.equal(await picker.element().getAttribute('id'),side);
        const feedback=page.locator('#action-receipt');
        assert.match(await feedback.textContent(),new RegExp('deck '+side.toUpperCase()));
        await picker.element().dispatchEvent('cancel');
        assert.equal(await feedback.isVisible(),false);
        assert.equal(await page.locator('#'+side).evaluate(el=>el.files.length),0);
    }
    await page.locator('#options-open').click();
    await page.locator('#auto-preview').uncheck();
    await page.locator('#options-close').click();
    const [picker]=await Promise.all([
        page.waitForEvent('filechooser'),page.locator('label.select-file[for="a"]').click()
    ]);
    await picker.setFiles(file('a.mp4'));
    await page.waitForFunction(()=>document.getElementById('name-a').textContent.includes('a.mp4'));
    assert.doesNotMatch(await page.locator('#action-receipt:visible').allTextContents().then(v=>v.join('')),/Opening file picker/);
},'video');
