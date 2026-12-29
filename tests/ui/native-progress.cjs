// Exercise the shared player's Mac message contract in Chromium with generated clips.
// The bridge replies are controlled here. No native encoder or file grants are involved.
const assert = require('node:assert/strict');
const {readFileSync} = require('node:fs');

require('./local-player.cjs')(async (page,file)=>{
    await page.addInitScript(()=>{
        const bridge=window.testBridge={jobs:[],selections:[],cancels:0,unexpected:[]};
        window.webkit={messageHandlers:{videoBenchCapture:{postMessage(message) {
            if(message.op==='modelAvailability' && Object.keys(message).length===1)return Promise.resolve('unsupported');
            const {op,requestId}=message;
            if(op==='deliveryCapabilities') return Promise.resolve({encoders:['libx264'],pixelFormats:{libx264:['yuv420p']}});
            if(op==='openLiveInput') {
                window.lastTuner=message.side;
                return Promise.resolve(true);
            }
            if(op==='select') {
                bridge.selections.push(message);
                return Promise.resolve(message.token!=='expired');
            }
            if(op==='encode') return new Promise(finish=>{
                bridge.jobs.push({requestId,from:message.from,to:message.to,count:message.settings.variants.length,finish});
            });
            if(op==='encodeProgress') {
                const job=bridge.jobs.find(j=>j.requestId===requestId);
                if(job && !job.reply)return new Promise(resolve=>{job.reply=resolve;});
            }
            if(op==='cancelEncode') {
                bridge.cancels++;
                // Leave the in-flight progress request pending until the replacement starts.
                bridge.jobs.at(-1).finish({files:[]});
                return Promise.resolve(true);
            }
            bridge.unexpected.push(message);
            return Promise.reject(Error('Unexpected native operation '+op));
        }}}};
    });
    await page.reload();
    const q=id=>page.locator('#'+id);
    // This bridge stub only serves recorder operations.
    await q('options-open').click();
    await q('auto-preview').uncheck();
    await q('options-close').click();
    await q('encoder-run').waitFor({state:'attached'});
    for(const side of ['a','b']) {
        const tuner=q('tuner-'+side);
        await tuner.click();
        assert.equal(await page.evaluate(()=>window.lastTuner),side);
        await page.evaluate(side=>window.dispatchEvent(new CustomEvent('studio-tuner',{
            detail:{side,running:true,bitrate:4500000,packets:162}
        })),side);
        assert.match(await tuner.getAttribute('title'),/4.50 Mb\/s · 162 packets/);
    }
    assert(await q('tuner-a').evaluate(button=>button.classList.contains('on-air')));
    for(const side of ['a','b']) {
        for(const id of [side,'ts-'+side]) {
            const picker=await q(id).evaluate(input=>{
                // Prevent opening a real picker while exercising the capture-phase listener.
                input.addEventListener('click',e=>e.preventDefault(),{once:true});
                input.click();
                return {types:input.accept.split(','),marker:window.groovyDeckPicker};
            });
            assert(picker.types.includes('.ts') && picker.types.includes('video/mp2t'),id);
            assert.equal(picker.marker,id===side?side:'',id);
        }
    }
    await q('a').setInputFiles(file('a.mp4'));
    assert.equal(await q('name-a').textContent(),'a.mp4');
    for(const side of ['a','b']) {
        await q('pick-'+side).evaluate(zone=>{
            const dataTransfer=new DataTransfer();
            dataTransfer.items.add(new File(['fixture'],'recording.TS',{type:'video/mp2t'}));
            zone.dispatchEvent(new DragEvent('drop',{dataTransfer,bubbles:true,cancelable:true}));
        });
        assert.match(await q('status').textContent(),/Choose one \.ts recording up to 256 MiB/);
        assert.equal(await q('name-a').textContent(),'a.mp4');
    }
    assert.deepEqual(await page.evaluate(()=>testBridge.selections.filter(s=>s.name).map(s=>s.name)),['a.mp4']);

    const pending=index=>page.waitForFunction(i=>!!testBridge.jobs[i]?.reply,index);
    const reply=async(index,frame)=>{
        await pending(index);
        await page.evaluate(({index,frame})=>{
            const job=testBridge.jobs[index], respond=job.reply;
            delete job.reply;
            respond({stage:'encoding',variant:1,variants:1,frame,
                elapsedUs:Math.round(frame*2e6/48),durationUs:2e6});
        },{index,frame});
    };
    const bar=q('encode-meter');
    await q('encoder-open').click();
    assert(await q('encoder-plan').isHidden());
    assert.match(await q('encoder-editor').locator('.direct-title').innerText(),/This Mac · H.264.*Max GOP 48/);
    assert.match(await q('encoder-help').locator('summary').innerText(),/Codec, color, timing and variants/);
    await q('encoder-run').click();
    await pending(0);
    assert(await bar.isVisible());
    assert.equal(await bar.getAttribute('value'),null);
    await reply(0,12);
    assert.equal(await bar.getAttribute('value'),'25');
    assert.match(await q('encoder-status').textContent(),/Encoding video/);
    await pending(0);
    await q('encoder-stop').click();
    await q('encoder-run').waitFor();
    assert(await bar.isHidden());
    assert.match(await q('encoder-status').textContent(),/cancelled/i);
    assert.equal(await page.evaluate(()=>testBridge.cancels),1);

    await q('encoder-run').click();
    await pending(1);
    assert.equal(await bar.getAttribute('value'),null);
    const jobs=await page.evaluate(()=>testBridge.jobs.map(({requestId,count})=>({requestId,count})));
    assert.equal(jobs.length,2);
    assert(jobs.every(j=>Number.isSafeInteger(j.requestId) && j.count===1));
    assert.notEqual(jobs[0].requestId,jobs[1].requestId);
    await reply(1,24);
    assert.equal(await bar.getAttribute('value'),'50');
    await reply(0,45);
    assert.equal(await bar.getAttribute('value'),'50','cancelled run overwrote the retry');
    assert.match(await q('encoder-progress').textContent(),/Frame 24/);
    await reply(1,48);
    assert.equal(await bar.getAttribute('value'),'99','a duration estimate cannot complete the copy');
    const bytes=readFileSync(file('b.mp4'));
    const output={name:'b.mp4',size:bytes.length,modified:1,base64:bytes.toString('base64'),
        receipt:require('./encode-receipt.cjs')()};
    // The single-input helper uses A in its persisted receipt, including for B sources.
    output.receipt.rows.find(row=>row.option==='Timing').requested='A 0 s to end, source clock';
    await page.evaluate(output=>testBridge.jobs[1].finish({token:'second',files:[output]}),output);
    await q('encoder-stop').waitFor({state:'hidden'});
    assert.equal(await q('name-b').textContent(),'b.mp4');
    const check=q('encoder-view').locator('.encoder-check[open]');
    assert.match(await check.innerText(),/Check timing/);
    const requestedTiming=()=>check.locator('.check-warning dd').first().textContent();
    assert.equal(await requestedTiming(),'RequestedA 0 s to end, source clock');
    assert.match(await check.locator('.check-warning').innerText(),/Source timestamps differ/);
    assert.equal(await check.locator('dt').count(),9);
    assert.match(await check.innerText(),/Captions/);
    assert.equal(await bar.getAttribute('value'),'100');
    assert.equal(await bar.getAttribute('aria-valuetext'),'100% · Ready in deck B');
    const selected=()=>page.evaluate(()=>testBridge.selections.filter(s=>s.source==='encode'));
    assert.deepEqual(await selected(),[{op:'select',source:'encode',side:'b',token:'second',
        name:'b.mp4',size:bytes.length,modified:1}]);
    await q('encoder-close').click();
    await q('encoder-open').click();
    const start=q('encoder-help').getByLabel('Start (s)',{exact:true});
    const length=q('encoder-help').getByLabel('Length (s)',{exact:true});
    assert(await start.isVisible(),'Mac timing controls should already be open');
    await start.fill('1');
    await length.fill('1');
    await q('encoder-to').selectOption('a');
    assert.equal(await start.inputValue(),'1','Changing only the destination keeps the trim');
    await q('encoder-from').selectOption('b');
    assert.equal(await start.inputValue(),'0','Do not inherit the old source trim');
    assert.equal(await length.inputValue(),'');
    assert(await q('delivery-mode').isHidden());
    const send=async(index,token)=>{
        await q('encoder-run').click();
        await pending(index);
        assert.deepEqual(await page.evaluate(i=>{
            const {from,to}=testBridge.jobs[i];
            return [from,to];
        },index),['b','a']);
        await page.evaluate(({index,token,output})=>testBridge.jobs[index].finish({token,files:[output]}),
            {index,token,output:{...output,name:'from-b.mp4'}});
        await q('encoder-stop').waitFor({state:'hidden'});
        assert.equal(await q('name-b').textContent(),'b.mp4');
    };
    await send(2,'expired');
    assert.match(await q('encoder-status').textContent(),/Both decks are unchanged/);
    assert.equal(await q('name-a').textContent(),'a.mp4');
    await send(3,'fresh');
    assert.equal(await requestedTiming(),'RequestedB 0 s to end, source clock');
    assert.equal(await q('name-a').textContent(),'from-b.mp4');
    assert.equal(await bar.getAttribute('aria-valuetext'),'100% · Ready in deck A');
    assert.deepEqual((await selected()).map(s=>[s.side,s.token]),[['b','second'],['a','expired'],['a','fresh']]);
    // Even after explicit replacement approval a receipt-shaped reply is
    // insufficient. The decoder must open a picture before a native commit.
    await q('encoder-close').click();
    await q('encoder-open').click();
    await q('encoder-to').selectOption('a');
    const cancels=await page.evaluate(()=>testBridge.cancels);
    page.once('dialog',dialog=>dialog.accept());
    await q('encoder-run').click();
    await pending(4);
    await page.evaluate(bad=>testBridge.jobs[4].finish({token:'damaged',files:[bad]}),
        {...output,name:'damaged.mp4',base64:Buffer.alloc(bytes.length).toString('base64')});
    await q('encoder-stop').waitFor({state:'hidden',timeout:20000});
    assert.match(await q('encoder-status').textContent(),/A is unchanged/);
    assert.equal(await q('name-a').textContent(),'from-b.mp4');
    assert.equal(await q('name-b').textContent(),'b.mp4');
    assert.equal((await selected()).length,3,'Rejected bytes must never commit');
    assert.equal(await page.evaluate(()=>testBridge.cancels),cancels+1);
    assert(await q('record-handoff').isHidden());
    assert.deepEqual(await page.evaluate(()=>testBridge.unexpected),[]);
    console.log('PASS source-only trim reset and undecodable A → A preserve both original decks');
    console.log('PASS Mac B → A · withheld selection, expired grant and successful retry');
    console.log('PASS Mac bridge contract · TS pickers and drops · cancel, retry and stale progress · deck B');
});
