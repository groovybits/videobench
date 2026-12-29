// Native menus with long program descriptions must fit without losing keyboard focus outlines.
const assert=require('node:assert/strict');
const {execFileSync}=require('node:child_process');
require('./local-player.cjs')(async(page,fixture)=>{
    const q=id=>page.locator('#'+id);
    const mux=fixture('two.ts'), single=fixture('one.ts');
    const ffmpeg=(...args)=>execFileSync('ffmpeg',['-nostdin','-v','error','-n',...args]);
    ffmpeg('-f','lavfi','-i','testsrc2=size=320x192:rate=24:duration=1',
        '-f','lavfi','-i','color=blue:size=320x192:rate=24:duration=1',
        '-map','0:v','-map','1:v','-an','-c:v','libx264','-threads:v','2','-bf','0','-g','12',
        '-streamid','0:7101','-streamid','1:7201','-program','program_num=65531:st=0','-program','program_num=65532:st=1',mux);
    ffmpeg('-i',mux,'-map','0:p:65531','-c','copy','-mpegts_service_id','65531','-streamid','0:7101',single);
    await page.setViewportSize({width:320,height:844});
    await q('options-open').click();
    await q('auto-preview').uncheck();
    if(await q('auto-vmaf').isChecked()) await q('auto-vmaf').uncheck();
    // Program selection otherwise enables automatic scoring even if the checkbox starts unchecked.
    await q('auto-vmaf').dispatchEvent('change');
    for(const id of ['auto-audio','auto-ai']) await q(id).uncheck();
    await q('options-close').click();

    const one='65531:7101', two='65532:7201', sides=['a','b'];
    async function check(side,value){
        const select=q('ts-video-'+side);
        assert.equal(await select.inputValue(),value);
        await page.keyboard.press('Tab');
        await select.focus();
        await select.scrollIntoViewIfNeeded();
        const info=await select.evaluate(el=>{
            const style=getComputedStyle(el), r=el.getBoundingClientRect(), box=el.parentElement.getBoundingClientRect();
            return {id:el.id,value:el.value,width:innerWidth,scroll:document.documentElement.scrollWidth,
                focus:el===document.activeElement&&el.matches(':focus-visible'),
                hit:document.elementFromPoint(r.x+r.width/2,r.y+r.height/2)===el,
                gap:Math.min(r.left-box.left,box.right-r.right,r.top-box.top,box.bottom-r.bottom),
                outline:parseFloat(style.outlineWidth)+parseFloat(style.outlineOffset),
                clipped:getComputedStyle(el.parentElement).overflowX!=='visible'};
        });
        const context=JSON.stringify(info);
        assert.equal(info.scroll,info.width,context);
        assert(info.focus && info.hit && info.outline>0,context);
        if(info.clipped) assert(info.gap>=info.outline,context);
    }
    for(const side of sides){
        await q(side).setInputFiles(mux);
        await q('ts-video-'+side).waitFor();
        await check(side,'');
    }
    async function choose(side,value){
        const [program,pid]=value.split(':');
        await q('ts-video-'+side).selectOption(value);
        await page.waitForFunction(([side,title])=>document.getElementById('name-'+side).title===title,
            [side,'Program '+program+' · Video PID '+pid]);
        await check(side,value);
    }
    await choose('a',one);
    await choose('b',two);
    await check('a',one);
    await page.setViewportSize({width:1400,height:980});
    await choose('a',two);
    await check('b',two);
    await choose('b',one);
    await check('a',two);
    for(const side of sides) await q(side).setInputFiles(single);
    await page.waitForFunction(()=>['a','b'].every(side=>document.getElementById('ts-video-'+side).options.length===1 &&
        document.getElementById('name-'+side).title==='Program 65531 · Video PID 7101'));
    for(const side of sides) await check(side,one);
    await page.setViewportSize({width:320,height:844});
    for(const side of sides) await check(side,one);
    console.log('PASS Transport program menus fit both decks with keyboard focus at phone and desktop widths.');
},'empty');
