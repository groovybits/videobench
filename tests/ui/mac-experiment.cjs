// Replay the native folder handoff with real fixture files. Stop at the
// encoder boundary so the test observes approval without creating copies.
const assert=require('node:assert/strict');
const {createHash}=require('node:crypto');
const {readFileSync}=require('node:fs');
const localPlayer=require('./local-player.cjs');

localPlayer(async (page,file)=>{
    const q=id=>page.locator('#'+id);
    const sides=['a','b'], rates=[720,2450];
    const files=sides.map(side=>({name:side.toUpperCase()+'.mp4',mimeType:'video/mp4',
        buffer:readFileSync(file(side+'.mp4'))}));
    const decks=files.map(({buffer},i)=>({side:sides[i],label:i?'Candidate.mp4':'Original.mp4',
        ext:'mp4',bytes:buffer.length,sha256:createHash('sha256').update(buffer).digest('hex')}));
    const settings={sides,startMs:[1000,750],lengthMs:1000,
        preview:{timesUs:[[1000000,1041667,1083333,1125000],[750000,791667,833333]],
            pairs:[[0,0],[2,1],[3,2]],skipped:[false,false],partial:[false,false],
            truncated:[true,true],seek:false},
        experiment:{rates,pairIndex:1,mse:23.01,distance:2}};
    const json=JSON.stringify({format:'groovy-tape/1',settings,decks});
    await page.addInitScript(()=>{
        window.requests=[];
        window.webkit={messageHandlers:{videoBenchCapture:{async postMessage(message) {
            if(message.op==='modelAvailability' && Object.keys(message).length===1)return 'unsupported';
            window.requests.push(message);
            if (message.op==='select') return true;
            if (message.op==='openLocalTape') return true;
            if (message.op==='encode') throw Error('Stopped at mock encoder');
            throw Error('Unexpected native operation '+message.op);
        }}}};
    });
    const operations=()=>page.evaluate(()=>window.requests.filter(m=>m.op!=='select'));
    // The app owns a native folder chooser and video file grants. Keep
    // ordinary browser uploads out of the native File menu handoff.
    await page.reload();
    await q('show-tapes').click();
    assert(await q('library-open').isHidden());
    assert.match(await q('mac-tapes').innerText(),/File → Recent Local Tapes/);
    assert(await q('mac-save-pair').isHidden(),'No two-encode tape is loaded');
    await q('mac-open-tape').click();
    await q('tape-window').waitFor({state:'hidden'});
    assert.deepEqual(await operations(),[{op:'openLocalTape'}]);
    async function reopen() {
        await page.reload();
        await q('native-tape-input').waitFor({state:'attached'});
        assert(await page.evaluate(text=>window.groovyTape.prepare(text),json));
        await q('native-tape-input').setInputFiles(files);
        await q('gi-trial').waitFor();
        assert.equal(await q('name-a').textContent(),'Original.mp4');
        assert.equal(await q('name-b').textContent(),'Candidate.mp4');
        assert.deepEqual(await operations(),[]);
    }
    await reopen();
    assert.equal(await q('gi-finding').textContent(),'Saved preview evidence');
    assert.equal(await q('gi-observation').textContent(),
        'Pair 2 · A 1.083333 s · B 0.791667 s · Hash distance 2/64 · Preview RGB MSE 23.01');
    assert.match(await q('gi-coverage').textContent(),/3 pairs · A 1 of 4 unpaired · B 0 of 3 unpaired/);
    assert(await q('gi-inspect').isHidden());
    assert(await q('download').isDisabled());
    assert.deepEqual(await Promise.all(['gi-low','gi-high'].map(id=>q(id).inputValue())),rates.map(String));
    assert(await q('encoder-view').isHidden());
    await q('gi-edit').click();
    assert.match(await q('encoder-view').innerText(),/720 \/ 2450 kb\/s · A from 1 s for 1 s/);
    assert.deepEqual(await operations(),[], 'review sent a native request before approval');
    await page.getByRole('button',{name:'Record both → Replace B',exact:true}).click();
    await q('encoder-status').filter({hasText:'Stopped at mock encoder'}).waitFor();
    const jobs=await operations();
    assert.equal(jobs.length,1);
    const {requestId}=jobs[0];
    assert(Number.isSafeInteger(requestId) && requestId>0);
    assert.deepEqual(jobs[0],{op:'encode',from:'a',to:'b',requestId,settings:{
        schema:'videobench.sweep.v1',start_seconds:1,seconds:1,
        variants:rates.map(bitrate_kbps=>({codec:'libx264',pixel_format:'yuv420p',preset:'fast',bitrate_kbps}))}});
    await q('encoder-close').click();
    assert.equal(await q('name-b').textContent(),'Candidate.mp4');
    for (const side of sides) {
        if (side==='b') await reopen();
        await q(side).setInputFiles(file('long.mp4'));
        assert.equal(await q('name-'+side).textContent(),'long.mp4');
        assert(await q('gi-trial').evaluate(section=>section.hidden),'stale evidence after changing '+side);
        assert.deepEqual(await operations(),side==='a'?jobs:[]);
    }
    console.log('PASS Mac tape evidence, two rates, explicit excerpt approval and reset on either deck');
});
