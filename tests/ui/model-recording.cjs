// Keep the same measured evidence during failure, cancellation and retry.
// Only the two marked rank requests are intercepted. Other calls use the bundled model.
const assert=require('node:assert/strict');
const {execFileSync}=require('node:child_process');

require('./local-player.cjs')(async p=>{
    const downloads=[];
    p.on('request',r=>{
        if (/\/engine\/gsi(?:-v1\.bin|\.wasm)$/.test(r.url())) downloads.push(r.url());
    });
    p.setDefaultTimeout(12000);
    await p.addInitScript(()=>{
        const send=Worker.prototype.postMessage;
        Worker.prototype.postMessage=function(...args){
            if (args[0]?.action==='rank' && window.hold) {
                const mode=window.hold;
                window.hold=null;
                if(mode==='fail')this.dispatchEvent(new ErrorEvent('error',{cancelable:true}));
                return;
            }
            return send.apply(this,args);
        };
    });
    await p.reload();
    const q=id=>p.locator('#'+id);
    for(const side of ['a','b']) {
        let buffer=execFileSync('ffmpeg',['-nostdin','-v','error','-f','lavfi','-i','testsrc2=size=320x180:rate=24:duration=1',
            '-an','-c:v','libx264','-threads','1','-crf',side==='a'?'13':'21','-colorspace','bt709','-color_primaries','bt709',
            '-color_trc','bt709','-color_range','tv','-mpegts_service_id','101','-streamid','0:256','-f','mpegts','pipe:1']);
        if (side==='b')buffer=Buffer.concat([buffer,buffer.subarray(0,37)]);
        await q(side).setInputFiles({name:side+'.ts',mimeType:'video/mp2t',buffer});
        await p.waitForFunction(side=>document.getElementById('ts-video-'+side).value==='101:256',side);
    }
    await q('compare').click();
    await p.locator('#show-tapes:enabled').waitFor({state:'attached'});

    assert.equal(await q('count').textContent(),'24');
    await q('tab-gsi').click();
    if (!await q('gi-review').evaluate(e=>e.open))await p.locator('#gi-review summary').click();
    const review=async(pattern,mode)=>{
        if(mode)await p.evaluate(mode=>{window.hold=mode;},mode);
        await q('gi-read').click();
        if(mode==='cancel') {
            await p.waitForFunction(()=>window.hold===null);
            await q('gi-cancel').click();
        }
        await p.locator('#gi-read:enabled').waitFor();

        assert.match(await q('gi-status').textContent(),pattern);
        await q('gi-plan-toggle').click();
        const rows=await q('gi-notes').locator('li').allTextContents();
        const index=rows.findIndex(s=>s.startsWith('Deck B ends with 37 extra bytes.'));
        assert.notEqual(index,-1);
        await q('gi-pick').selectOption(String(index));
        assert.equal(await q('gi-measured').textContent(),rows[index]);
        assert.match(await q('gi-question').textContent(),/incomplete packet/);
        assert(await q('gi-rates').isHidden());
        assert(await q('encoder-view').isHidden());
        return {rows:rows.sort(),observation:await q('gi-observation').textContent(),coverage:await q('gi-coverage').textContent()};
    };
    const baseline=await review(/Based on the available measurements/);

    assert.equal(baseline.rows.length,4);
    assert.match(baseline.coverage,/24 pairs · A 0 of 24 unpaired · B 0 of 24 unpaired/);
    assert.deepEqual(downloads,[]);
    const install=async()=>{
        await q('model-open').click();
        await q('gsi-install').click();
        await q('gsi-download').filter({hasText:'Saved in this browser'}).waitFor({state:'attached'});
        assert.equal(await q('gi-model').inputValue(),'standard');
        await q('gsi-install').click();
        assert.equal(await q('gi-model').inputValue(),'tinybert');
        await q('options-close').click();
    };
    await install();
    assert.deepEqual(await review(/Review canceled/,'cancel'),baseline);
    const success=/First check selected by TinyBERT · (WebAssembly|WebGPU)/;
    assert.deepEqual(await review(success),baseline);
    assert.equal(downloads.length,2);
    assert.deepEqual(await review(/TinyBERT could not prioritize/,'fail'),baseline);
    assert.equal(await q('gi-model').inputValue(),'standard');
    assert.deepEqual(await review(/Based on the available measurements/),baseline);
    await install();
    assert.deepEqual(await review(success),baseline);
    console.log('PASS measured report, cancel, worker failure, fallback and real model recovery with unchanged evidence.');
},'empty');
