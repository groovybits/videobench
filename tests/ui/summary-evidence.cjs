// SPDX-License-Identifier: LGPL-2.1-or-later
// Local packet scans only. Writer text never supplies a navigation target.
const assert=require('node:assert/strict');
require('./local-player.cjs')(async page=>{
    await page.setViewportSize({width:360,height:740});
    await page.addInitScript(()=>{
        window.prompts=[];
        Object.defineProperty(window,'LanguageModel',{configurable:true,value:{
            async availability(){return 'available';},
            async create(){return {prompt:text=>new Promise(reply=>prompts.push({text,reply})),destroy(){}};}
        }});
    });
    await page.reload();
    const q=id=>page.locator('#'+id);
    const links=q('gi-overview').locator('.gi-sources button');
    const answers=()=>page.evaluate(()=>prompts.length);
    await q('options-open').click();
    await q('auto-ai').uncheck();
    await q('auto-preview').uncheck();
    await q('options-close').click();
    async function scan(side,errorAt,tail=0) {
        const buffer=Buffer.alloc(960*188+tail,255);
        for (let n=0;n*188<buffer.length;n++)
            buffer.set([0x47,1,0,16+((n+(n>=errorAt?2:0))&15)],n*188);
        await q('ts-scan-'+side).setInputFiles({name:'sample.ts',mimeType:'video/mp2t',buffer});
        await q('report-mux-'+side).filter({hasText:/960 packets/}).waitFor({state:'attached'});
        await q('tab-report').click();
    }
    const inspect=async(index,side,pattern)=>{
        const button=links.nth(index);
        assert.equal(await button.getAttribute('aria-controls'),'bay-ts');
        await button.press('Enter');
        assert.equal(await page.evaluate(()=>document.activeElement.id),'ts-finding');
        assert.equal(await q('ts-meter').getAttribute('data-side'),side);
        assert.match(await q('ts-finding').innerText(),pattern);
        await q('tab-report').click();
    };
    await scan('a',Infinity);
    assert.deepEqual(await links.allTextContents(),['TS A · 960 packets']);
    await links.first().click();
    assert.equal(await page.evaluate(()=>document.activeElement.id),'ts-meter-note');
    assert(await q('ts-finding').isHidden());
    await q('tab-gsi').click();
    await q('gi-model').selectOption('standard');
    await scan('a',45);
    await scan('b',Infinity,37);
    const labels=['Deck A · Inspect peak section','Deck B · Inspect recording end'];
    assert.deepEqual(await links.allTextContents(),labels);
    assert(await q('gi-overview').evaluate(el=>el.scrollWidth<=el.clientWidth+1));
    await inspect(0,'a',/packet 45 .*byte 8460/);
    await inspect(1,'b',/Partial packet 960 .*byte 180480/);
    assert.equal(await answers(),0);
    await q('tab-gsi').click();
    await q('gi-model').selectOption('local');
    await q('tab-report').click();
    await q('report-writer').click();
    await page.waitForFunction(()=>prompts.length===1);
    await page.evaluate(()=>prompts[0].reply('Inspect the end of the recording.'));
    await q('gi-written').filter({hasText:'Inspect the end'}).waitFor();
    assert.deepEqual(await links.allTextContents(),labels);
    await inspect(1,'b',/Partial packet 960 .*byte 180480/);
    assert.equal(await answers(),1);
    await q('tab-gsi').click();
    await q('gi-model').selectOption('standard');
    await q('tab-report').click();
    assert(await q('gi-written').isHidden());
    assert.deepEqual(await links.allTextContents(),labels);
    const old=await links.first().elementHandle();
    await scan('a',65);
    assert(!await old.evaluate(el=>el.isConnected));
    await old.evaluate(el=>el.click());
    assert(await q('bay-report').isVisible());
    await inspect(0,'a',/packet 65 .*byte 12220/);
    await q('deck-more').locator('summary').click();
    await q('clear').click();
    assert.equal(await links.count(),0);
    assert.equal(await answers(),1);
    console.log('PASS measured and written summary use the same packet evidence, replacement and clear invalidate old links');
},'empty');
