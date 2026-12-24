// The fixture removes picture 16 from b.mp4. Reversing the decks moves the
// same unpaired picture to B without changing the 47 genuine matches.
const assert=require('node:assert/strict');
const localPlayer=require('./local-player.cjs');

localPlayer(async (page,file)=>{
    const q=id=>page.locator('#'+id);
    const review=q('review-timeline'), pairs=q('timeline'), toggle=q('show-gaps');
    async function match(pair,step) {
        assert.equal(await review.inputValue(),String(step));
        assert.equal(await pairs.inputValue(),String(pair));
        assert.match(await q('position').textContent(),new RegExp('Pair '+pair+' / 47'));
        assert(await q('mode-delta').isEnabled());
    }
    async function gap(side) {
        assert.equal(await review.inputValue(),'16');
        assert.match(await q('position').textContent(),/Unpaired/);
        const details=await q('details').textContent();
        assert.match(details,/unpaired/i);
        assert.match(details,new RegExp('\\b'+side+'\\b'));
        assert.equal(await q('count').textContent(),'47');
        assert(await q('mode-delta').isDisabled());
        assert(await q('image').isVisible());
        assert(await q('image').evaluate(c=>{
            const pixels=c.getContext('2d').getImageData(0,0,c.width,c.height).data;
            return pixels.some((v,i)=>i%4!==3 && v>0);
        }),'empty monitor on unpaired '+side);
    }
    await page.goto(page.url()+'#avc-preview');
    for (const side of ['A','B']) {
        await page.reload();
        await q('avc-control').check();
        await q('a').setInputFiles(file(side==='A'?'a.mp4':'b.mp4'));
        await q('b').setInputFiles(file(side==='A'?'b.mp4':'a.mp4'));
        await q('compare').click();
        await q('results').waitFor({timeout:30000});
        assert(await toggle.isChecked());
        assert(await review.isVisible());
        assert.equal(await review.getAttribute('max'),'48');
        assert.equal(await q('count').textContent(),'47');
        await q('jump').click();
        await gap(side);
        const retained=async()=>Promise.all(['count','quality','unpaired-a','unpaired-b','gaps'].map(id=>q(id).textContent()));
        const original=await retained();
        const originalClock=await q('clock-'+side.toLowerCase()).textContent();
        assert.equal(await q('gap-mode').textContent(),'Gaps · 1 shown');
        await toggle.uncheck();
        assert.equal(await q('gap-mode').textContent(),'Gaps · 1 hidden');
        assert.equal(await q('gap-label').textContent(),'1 unpaired range hidden in playback · '+
            (side==='A'?'A 1 · B 0':'A 0 · B 1'));
        assert.equal(await pairs.inputValue(),'16');
        assert.deepEqual(await retained(),original);
        await toggle.check();
        await gap(side);
        assert.equal(await q('clock-'+side.toLowerCase()).textContent(),originalClock);
        assert.deepEqual(await retained(),original);
        await toggle.uncheck();
        await q('next').click();
        await toggle.check();
        await match(17,18);
        await q('jump').click();
        await gap(side);
        await q('next').click();
        await match(16,17);
        await q('prev').click();
        await gap(side);
        await q('prev').click();
        await match(15,15);

        // Fast frames can pass between Playwright polls. Advance the actual
        // presentation callback one frame at a time from the prior anchor.
        const views=await page.evaluate(()=>{
            const el=id=>document.getElementById(id);
            const frames=[], raf=window.requestAnimationFrame,cancel=window.cancelAnimationFrame;
            const start=performance.now();
            let tick;
            try {
                window.requestAnimationFrame=fn=>{tick=fn;return 1};
                window.cancelAnimationFrame=()=>{};
                el('play').click();
                for(const ms of [51,92]) {
                    tick(start+ms);
                    frames.push([el('position').textContent,el('gap-badge').hidden,el('timeline').value]);
                }
            } finally {
                if(el('play').getAttribute('aria-pressed')==='true')el('play').click();
                window.requestAnimationFrame=raf;window.cancelAnimationFrame=cancel;
            }
            return frames;
        });
        assert.deepEqual(views,[['Unpaired '+side,false,'0'],['Pair 16 / 47',true,'16']]);
        // Click the actual column on the deck containing the unmatched image.
        await q('tab-cadence').click();
        const rail=page.locator('.cd-rail').nth(side==='A'?0:1);
        const {width,height}=await rail.boundingBox();
        await rail.click({position:{x:width*15.5/48,y:height/2}});
        await gap(side);
        assert.equal(await page.locator('.cd-focus figcaption').textContent(),'Unpaired · '+side+' #16');
        assert(await page.locator('.cd-focus canvas').evaluate(tile=>{
            const monitor=document.getElementById('image');
            const pixels=c=>c.getContext('2d').getImageData(0,0,c.width,c.height).data;
            const shown=pixels(monitor);
            return tile.width===monitor.width && tile.height===monitor.height &&
                pixels(tile).every((v,i)=>v===shown[i]);
        }),'monitor does not show the full unpaired Cadence picture on '+side);
        await page.locator('.cd-after').click();
        await match(16,17);
        await q('tab-report').click();
        await toggle.uncheck();
        assert(await review.isHidden());
        assert(await pairs.isVisible());
        assert.equal(await pairs.getAttribute('max'),'47');
        assert.equal(await pairs.inputValue(),'16');
        assert.equal(await q('count').textContent(),'47');
    }
    console.log('PASS unpaired A and B, monitor pixels, adjacent matches, Cadence and pairs-only timeline');
});
