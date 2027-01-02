// SPDX-License-Identifier: LGPL-2.1-or-later
const assert=require('node:assert/strict');
const {readFileSync}=require('node:fs');

require('./local-player.cjs')(async(page,fixture)=>{
    await page.addInitScript(()=>{
        const bridge=window.intervalBridge={requests:[],pending:[]};
        window.webkit={messageHandlers:{videoBenchCapture:{async postMessage(request) {
            if (request.op==='modelAvailability') return 'unsupported';
            if (request.op!=='select') return false;
            bridge.requests.push(request);
            if (request.source==='liveInterval') {
                return new Promise(resolve=>bridge.pending.push({request,resolve}));
            }
            return true;
        }}}};
    });
    await page.reload();
    const q=id=>page.locator('#'+id);
    const name=side=>q('name-'+side).textContent();
    const interval=(name,source)=>({
        name,mimeType:'video/mp4',buffer:readFileSync(fixture(source+'.mp4'))
    });
    const prior=interval('Prior interval.mp4','a');
    const next=interval('New interval.mp4','b');
    const cancelled=interval('Cancelled interval.mp4','b');
    const request=async(index,file)=>{
        await q('live-interval-b').setInputFiles(file);
        await page.waitForFunction(i=>!!intervalBridge.pending[i],index);
        assert(await q('b').isDisabled());
        assert.equal(await q('live-interval-b').inputValue(),'');
        const sent=await page.evaluate(i=>intervalBridge.pending[i].request,index);
        assert.equal(sent.side,'b');
        assert.equal(sent.name,file.name);
        assert.equal(sent.size,file.buffer.length);
        assert(Number.isSafeInteger(sent.modified));
        return sent;
    };
    const reply=(index,value)=>page.evaluate(({index,value})=>{
        intervalBridge.pending[index].resolve(value);
    },{index,value});
    const unlocked=()=>page.waitForFunction(()=>!document.getElementById('b').disabled);
    const tuner=updates=>page.evaluate(updates=>{
        for (const detail of updates) window.dispatchEvent(new CustomEvent('studio-tuner',{detail}));
    },updates);
    const live=(side,packets,bitrate)=>({side,running:true,packets,bitrate});
    const selectRequests=()=>page.evaluate(()=>intervalBridge.requests.filter(request=>request.name));

    const empty=await name('b');
    const abandoned=await request(0,cancelled);
    assert.deepEqual(abandoned.prior,[]);
    // Interrupt the web handoff through the production page lifecycle while
    // the native reply is in flight, then deliver its stale success.
    await page.evaluate(()=>{
        window.dispatchEvent(new PageTransitionEvent('pagehide',{persisted:true}));
        window.dispatchEvent(new PageTransitionEvent('pageshow',{persisted:true}));
    });
    await reply(0,true);
    await unlocked();
    assert.equal(await name('b'),empty);
    assert.equal(await q('variant').locator('option').count(),0);

    await q('a').setInputFiles(fixture('a.mp4'));
    const opened=await request(1,prior);
    assert.deepEqual(opened.prior,[]);
    assert.equal(opened.active,0);
    await tuner([live('a',24,1000000),live('b',0,0)]);
    await reply(1,true);
    await q('name-b').filter({hasText:prior.name}).waitFor({state:'attached'});
    await unlocked();
    assert.equal(await q('tuner-b').locator('span').textContent(),'Waiting');
    assert.equal(await q('variant').locator('option').count(),0);

    await q('start-b').fill('0.5');
    const refused=await request(2,cancelled);
    assert.deepEqual(refused.prior,[{name:opened.name,size:opened.size,modified:opened.modified}]);
    await reply(2,false);
    await q('status').filter({hasText:'Could not open the encoded interval'}).waitFor({state:'attached'});
    assert.equal(await name('b'),prior.name);
    assert.equal(await q('start-b').inputValue(),'0.5');
    assert.equal(await q('variant').locator('option').count(),0);

    const appended=await request(3,next);
    assert.deepEqual(appended.prior,refused.prior);
    assert.equal(appended.active,0);
    await tuner([live('a',90,2250000),live('b',162,4500000)]);
    assert.equal(await name('b'),prior.name);
    await reply(3,{recall:'interval-recall'});
    await q('name-b').filter({hasText:next.name}).waitFor({state:'attached'});
    assert.equal(await q('variant').inputValue(),'1');
    assert.equal(await q('variant').locator('option').count(),2);
    assert.equal(await q('start-b').inputValue(),'0');
    assert.equal(await q('tuner-a').getAttribute('title'),'Live · 2.25 Mb/s · 90 packets · Deck A');
    assert.equal(await q('tuner-b').getAttribute('title'),'Live · 4.50 Mb/s · 162 packets · Deck B');

    await q('variant').selectOption('0');
    await q('name-b').filter({hasText:prior.name}).waitFor({state:'attached'});
    assert.equal(await q('variant').inputValue(),'0');
    assert.equal(await q('start-b').inputValue(),'0.5');
    assert.equal(await name('a'),'a.mp4');
    const sent=await selectRequests();
    assert.deepEqual(sent.map(request=>request.source || 'picker'),
        ['liveInterval','picker','liveInterval','liveInterval','liveInterval','quickRecall']);
    assert.deepEqual(sent.at(-1),{op:'select',side:'b',slot:0,...refused.prior[0],
        previousSlot:1,source:'quickRecall',token:'interval-recall'});
    console.log('PASS live interval stale reply, empty and occupied B, recall, and concurrent tuner status');
},'video');
