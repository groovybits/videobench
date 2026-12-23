// Pass the output directory of transport/prove_captions.py --save.
const assert=require('node:assert/strict');
const {join}=require('node:path');
const {readFileSync}=require('node:fs');
const {execFileSync}=require('node:child_process');
const run=require('./local-player.cjs');

// Compare each canvas with every FFmpeg reference picture. Allow colour
// conversion rounding but require the nearest image to be the selected ID.
function decoded(path) {
    const pixels=execFileSync('ffmpeg',['-nostdin','-loglevel','error','-i',path,
        '-an','-pix_fmt','rgb24','-f','rawvideo','-'],{maxBuffer:3*1024*1024});
    const length=192*112*3;
    assert.equal(pixels.length,30*length);
    return Array.from({length:30},(_,i)=>pixels.subarray(i*length,(i+1)*length));
}
async function checkCanvas(screen,frames,id) {
    const canvas=screen.locator('canvas');
    await canvas.waitFor({state:'visible'});
    const sample=await canvas.evaluate(c=>{
        const pixels=c.getContext('2d').getImageData(0,0,c.width,c.height).data;
        return Array.from({length:pixels.length/4},(_,i)=>pixels[i*4+1]);
    });
    assert.equal(sample.length,192*112);
    const errors=frames.map(f=>sample.reduce((n,x,i)=>n+Math.abs(f[3*i+1]-x),0)/sample.length);
    assert.equal(errors.indexOf(Math.min(...errors)),id);
    assert(errors[id]<6,'Unexpected AVC pixels '+errors[id]);
}

run(async page=>{
    const get=id=>page.locator('#ts-'+id);
    const next=()=>get('cc-next').click();
    const line=async(side,row)=> (await get('cc-'+side).locator('.ts-caption-row').nth(row).textContent()).trim();
    const status=()=>get('cc-status').innerText();
    const service=n=>get('cc-service').selectOption(String(n));
    const picture=async n=>assert.equal(await get('position').inputValue(),String(n));
    await page.locator('#tab-streams').click();
    await get('open').click();
    for (const [width,codec] of [[320,'avc'],[390,'hevc'],[1280,'avc']]) {
        await page.setViewportSize({width,height:width===320?568:844});
        const report=join(process.argv[2],codec+'.json');
        await get('file').setInputFiles(report);
        await get('captions').locator('summary').click();
        assert.equal(await get('cc-service').inputValue(),'1');
        assert(await get('cc-prev').isDisabled());
        await next();
        await picture(6);
        assert.equal(await line('a',0),'LABS');
        assert.equal(await line('b',0),'');
        await service(3);
        await picture(6);
        assert.equal(await line('a',1),'EVEN');
        assert.equal(await line('b',1),'OVER');
        assert.match(await status(),/Text/);
        assert.equal(await get('cc-a').locator('.ts-cc-color-1').innerText(),'EVEN');
        await service(1);
        await next();
        await picture(8);
        assert.match(await status(),/Timing.*\+66\.667 ms \(6000 ticks\)/);
        assert.equal(await line('b',0),'LABS');
        await next();
        await picture(10);
        assert.match(await status(),/Both screens blank/);
        assert(await get('cc-next').isDisabled());
        await service(2);
        await next();
        await picture(16);
        assert.equal(await line('a',14),'HI');
        await next();
        await picture(17);
        await next();
        await picture(19);
        for (const side of ['a','b']) {
            assert.equal(await line(side,13),'HI');
            assert.equal(await line(side,14),'OK');
        }
        await service(4);
        await get('cc-prev').click();
        await picture(18);
        assert.equal(await get('cc-a').locator('.ts-cc-color-7.ts-cc-underline').innerText(),'ROLL');
        assert.equal(await line('b',2),'');
        assert.match(await page.locator('.ts-caption-errors').last().innerText(),/Parity errors 1/);
        assert(await get('captions').evaluate(root=>{
            const rows=root.querySelectorAll('.ts-caption-row');
            return rows.length===30 && [...rows].every(r=>r.textContent.length===32 && r.scrollWidth<=r.clientWidth+1)
                && [root,root.closest('dialog')].every(el=>el.scrollWidth<=el.clientWidth+1);
        }), 'caption layout at '+width);
        if (process.env.BENCH_SHOTS) {
            await get('captions').evaluate(el=>el.scrollIntoView({block:'start'}));
            await page.screenshot({path:join(process.env.BENCH_SHOTS,width+'-cc.png')});
        }
        assert(await get('cc-overlay').isDisabled());
        const sources=['a','b'].map(s=>join(process.argv[2],codec+'-'+s+'.ts'));
        await get('a').setInputFiles(sources[0]);
        await get('b').setInputFiles(sources[1]);
        await get('status').filter({hasText:'Both recordings match'}).waitFor();
        await picture(0);
        await get('cc-overlay').click();
        await next();
        await picture(6);
        if (codec==='avc') {
            const frames=sources.map(decoded);
            await checkCanvas(get('cc-a'),frames[0],6);
            await checkCanvas(get('cc-b'),frames[1],6);
            if (process.env.BENCH_SHOTS) {
                await get('captions').evaluate(el=>el.scrollIntoView({block:'start'}));
                await page.screenshot({path:join(process.env.BENCH_SHOTS,width+'-overlay.png')});
            }
            const box=()=>get('cc-a').locator('..').evaluate(el=>el.offsetHeight);
            const height=await box();
            await next();
            await picture(8);
            assert.equal(await box(),height);
            await checkCanvas(get('cc-a'),frames[0],8);
            await checkCanvas(get('cc-b'),frames[1],8);
            assert.equal(await box(),height);
            await get('cc-prev').click();
            await get('cc-overlay').click();
            assert.equal(await get('captions').locator('canvas').count(),0);
            await get('cc-overlay').click();
        } else {
            await page.locator('.ts-picture-note').first().filter({hasText:'unavailable'}).waitFor();
            assert.equal(await line('a',0),'LABS');
        }
        await get('verify').locator('summary').click();
        await get('unverify').click();
        assert(await get('cc-overlay').isDisabled());
        assert.equal(await get('captions').locator('canvas').count(),0);
        const ordinary=JSON.parse(readFileSync(report));
        for (const deck of ordinary.decks) delete deck.captions;
        await get('file').setInputFiles({name:'ordinary.json',mimeType:'application/json',buffer:Buffer.from(JSON.stringify(ordinary))});
        await get('captions').waitFor({state:'hidden'});
        await get('selector').waitFor({state:'visible'});
        assert.equal(await get('cc-a').count(),0);
        console.log('PASS',width,codec,'CC1–4, timing, style, clear, navigation, overlay, reset and report replacement');
    }
    await get('close').click();
});
