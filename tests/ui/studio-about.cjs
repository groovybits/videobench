// Empty bench only. Open the local product information with the keyboard and by touch.
const assert=require('node:assert/strict');
require('./browser.cjs')(async ({p})=>{
    const about=p.getByRole('button',{name:'About Perception Studio and VideoBench'});
    const dialog=p.getByRole('dialog',{name:'About Perception Studio'});
    const close=dialog.getByRole('button',{name:'Close'});
    const version=p.locator('#player-version');
    const touch=process.env.VIDEOBENCH_WEBKIT==='1';
    const focused=id=>p.waitForFunction(id=>document.activeElement.id===id,id);
    for (const [width,height] of [[320,568],[390,844],[844,390],[1440,900]]) {
        await p.setViewportSize({width,height});
        const button=await about.boundingBox();
        const name=await p.locator('header .bench-name').boundingBox();
        assert(button.x>=name.x+name.width-1 && button.x-name.x-name.width<14);
        assert(button.width>=44 && button.height>=44);
        assert(await p.locator('header').evaluate(h=>h.scrollWidth<=h.clientWidth+1));
        assert(await p.locator('header .tools-link').isVisible() && await version.isVisible());
        await about.focus();
        await p.keyboard.press('Enter');
        await focused('studio-close');
        assert.equal(await dialog.locator('#studio-version').innerText(),await version.innerText());
        assert(await dialog.evaluate(d=>d.scrollWidth<=d.clientWidth+1));
        assert.deepEqual(await dialog.locator('img').evaluate(async img=>{
            await img.decode();
            return [img.naturalWidth,img.naturalHeight];
        }),[1600,900]);
        await p.keyboard.press('Escape');
        await focused('studio-about');
        if (touch) { await about.tap(); await close.tap(); }
        else { await about.click(); await close.click(); }
        await dialog.waitFor({state:'hidden'});
        await focused('studio-about');
    }
    console.log('Studio About artwork, version, layout and controls passed.');
},{reels:true});
