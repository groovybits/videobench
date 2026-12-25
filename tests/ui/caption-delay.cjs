// Use the flash.json report generated in transport/CAPTIONS.md.
const assert=require('node:assert/strict');
const {join}=require('node:path');
const run=require('./local-player.cjs');

run(async page=>{
    const get=id=>page.locator('#ts-'+id);
    await page.locator('#tab-streams').click();
    await get('open').click();
    await get('file').setInputFiles(join(process.argv[2],'flash.json'));
    await get('captions').locator('summary').click();
    for (const service of ['1','d1']) {
        await get('position').evaluate(input=>input.value='0');
        await get('position').dispatchEvent('input');
        await get('cc-service').selectOption(service);
        for (const [frame,words] of [[30,'FIRST FLASH'],[120,'NEXT FLASH'],[180,'LAST FLASH']]) {
            for (const [offset,left,right] of [[0,true,false],[15,true,true],[36,false,true],[51,false,false]]) {
                await get('cc-next').click();
                assert.equal(await get('position').inputValue(),String(frame+offset),service);
                for (const [side,visible] of [['a',left],['b',right]]) {
                    const grid=get('cc-'+side).locator('.ts-caption-grid');
                    assert.equal((await grid.textContent()).trim(),visible?words:'',service+' '+side+' '+(frame+offset));
                }
                if (left && right) assert.match(await get('cc-status').innerText(),/\+500 ms \(45000 ticks\)/);
            }
        }
    }
    await get('close').click();
    console.log('PASS CC1 and 708 S1, three onsets and clears per deck, +500 ms');
},'empty');
