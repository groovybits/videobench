// SPDX-License-Identifier: LGPL-2.1-or-later
// A single generated packet stream. No pictures, model installation or remote requests.
'use strict';
const assert=require('node:assert/strict');
require('./local-player.cjs')(async page=>{
    const q=id=>page.locator('#'+id);
    await page.addInitScript(()=>{
        window.sent=[];
        Object.defineProperty(window,'webkit',{configurable:true,value:{messageHandlers:{
            videoBenchNotes:{postMessage:async request=>{
                if (request.op==='modelAvailability') return 'available';
                if (request.op!=='answerReport') throw Error();
                window.sent.push(request.op);
                return /counted a mux error|\b1 mux error\b/.test(request.evidence)?
                    'Inspect the affected PIDs.':/partial packet|trailing byte/.test(request.evidence)?
                    'Inspect the recording boundary for a partial packet.':'Check the transport clock spacing.';
            }}
        }}});
    });
    const scan=async(side,n,tail,error=false)=>{
        const buffer=Buffer.alloc(188*n+tail,255);
        for(let i=0;i<n;i++) buffer.set([0x47,0x1f,0xff,0x10],188*i);
        if(tail) buffer[188*n]=0x47;
        if(error) buffer[188*61+1]|=128;
        await q('ts-scan-'+side).setInputFiles({name:'example.ts',mimeType:'video/mp2t',buffer});
        await q('report-mux-'+side).filter({hasText:n+' packets'}).waitFor({state:'attached'});
        await q('tab-gsi').click();
        await q('gi-review').waitFor();
    };
    const ask=async(question='')=>{
        await q('gsi-question').fill(question);
        await q('gi-read').click();
        await page.locator('#gi-read:enabled').waitFor();
        await q('gi-advice').waitFor();
        console.log('Answer',await q('gi-from').innerText(),await q('gi-advice').innerText());
    };
    const draft=async()=>{
        await q('gi-plan-toggle').click();
        await q('gi-plan').waitFor();
        const selected=await q('gi-pick').evaluate(el=>el.selectedOptions[0]?.textContent);
        const measured=await q('gi-measured').innerText();
        console.log('Draft',selected,measured,await q('gi-question').innerText());
        assert.ok((await q('gi-notes').locator('li').allTextContents()).includes(measured));
        assert(await q('gi-rates').isHidden());
        assert(await q('encoder-view').isHidden());
        assert(await q('gi-plan').evaluate(el=>el.scrollWidth<=el.clientWidth+1));
        return {selected,measured};
    };
    for(const [width,side,mode] of [[390,'b','standard'],[1200,'a','local']]){
        await page.setViewportSize({width,height:850});
        await page.reload();
        await scan(side,137,1);
        // Finish the default Apple summary before exercising explicit answers.
        await q('gi-written').filter({hasText:'Inspect the recording boundary'}).waitFor({state:'attached'});
        const automatic=await page.evaluate(()=>window.sent.length);
        assert.equal(automatic,1);
        await q('gi-auto-write').uncheck();
        await q('gi-model').selectOption(mode);
        console.log(width,side,mode);
        await ask();
        const partial=await draft();
        assert.equal(partial.selected,'Deck '+side.toUpperCase()+' · Incomplete packet');
        assert.match(partial.measured,/1 extra byte\./);
        assert.match(partial.measured,/25756/);
        assert.match(await q('gi-method').innerText(),/byte offset/);
        const checks=()=>page.locator('#options-view input[type=checkbox]').evaluateAll(inputs=>inputs.map(c=>c.checked));
        const before=await checks();
        await q('gi-settings').click();
        await q('options-view').waitFor();
        assert.match(await q('setup-proposal').textContent(),/TS on/);
        assert.doesNotMatch(await q('setup-request').inputValue(),/example|137|25756/);
        await q('options-close').click();
        assert.deepEqual(await checks(),before);
        assert.equal(await q('gi-measured').innerText(),partial.measured);
        await q('gi-pick').selectOption({label:'Deck '+side.toUpperCase()+' · Transport clock'});
        assert.match(await q('gi-measured').innerText(),/No mux errors counted/);
        const sent=await page.evaluate(()=>window.sent.length);
        assert.equal(sent-automatic,mode==='local'?1:0);
        await ask('What is the VMAF score?');
        assert.match(await q('gi-advice').innerText(),/No VMAF/);
        assert(await q('gi-plan-toggle').isHidden());
        assert.equal(await page.evaluate(()=>window.sent.length),sent);
        await q('reading-choice').selectOption('transport.'+side);
        await ask('What was the VMAF score?');
        assert.match(await q('gi-advice').innerText(),/picture quality|VMAF/i);
        assert(await q('gi-plan-toggle').isHidden());
        assert.equal(await page.evaluate(()=>window.sent.length),sent);
        await ask('Where did the recording end?');
        await q('gi-plan-toggle').click();
        assert.equal(await q('gi-measured').innerText(),partial.measured);
        assert.equal(await q('gi-pick').locator('option').count(),1);
        await q('gi-notes').locator('button').click();
        await q('ts-finding').waitFor();
        assert.equal(await q('ts-meter').getAttribute('data-side'),side);
        assert.match(await q('ts-finding').innerText(),/byte 25756/);
        await q('tab-gsi').click();
        await q('reading-choice').selectOption('');
        await scan(side,193,37,true);
        assert(await q('gi-plan').isHidden());
        assert.equal(await q('gi-measured').textContent(),'');
        await ask('What should I check in this transport stream?');
        const error=await draft();
        assert.equal(error.selected,'Deck '+side.toUpperCase()+' · Packet errors');
        assert.match(error.measured,/193 packets\. 1 mux error\./);
        await scan(side,211,0);
        assert(await q('gi-plan').isHidden());
        await ask();
        const clear=await draft();
        assert.match(clear.measured,/211 packets\. No mux errors/);
        assert.equal(await q('gi-pick').locator('option').count(),1);
        assert(!/incomplete packet/i.test(await q('gi-question').innerText()));
    }
    console.log('PASS measured and offline writer modes, proposed checks, missing measurement, new scans and draft selection.');
},'empty');
