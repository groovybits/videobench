// A completed frame map is only a candidate until the job finishes. Hold the
// real loopback queue reply or the simulated Mac reply to exercise that window.
const assert = require('node:assert/strict');
const {readFileSync} = require('node:fs');
const run = require('./local-player.cjs');

run(async (p, fixture) => {
    const el=id=>p.locator('#'+id);
    const done=()=>p.waitForFunction(()=>!document.getElementById('show-tapes').disabled);
    const mode=value=>p.evaluate(value=>{window.captureTest.mode=value;},value);
    const snapshot=()=>p.evaluate(()=>{
        const get=id=>document.getElementById(id);
        const {ends,reads,measured}=window.captureTest;
        return {ends,reads,measured, visible:!get('results').hidden, exportable:!get('download').disabled,
            checked:[...get('variant').options].filter(o=>o.textContent.includes('✓')).map(o=>o.value)};
    });
    const select=async i=>{await el('variant').selectOption(String(i)); await done();};
    const csv=async()=>{
        const [download]=await Promise.all([p.waitForEvent('download'),el('download').click()]);
        return readFileSync(await download.path(),'utf8');
    };
    // Stop a real local browser decode after enough pictures for a partial
    // preview. It remains reviewable and explicitly flagged, never a saved run.
    await done();
    await p.evaluate(()=>{
        window.partialCompletions=0;
        document.addEventListener('benchmeasured',()=>window.partialCompletions++);
        const proto=HTMLVideoElement.prototype, next=proto.requestVideoFrameCallback;
        proto.requestVideoFrameCallback=function(callback) {
            return next.call(this,(now,frame)=>{
                callback(now,frame);
                if (frame.mediaTime >= .5) this.pause();
            });
        };
    });
    await el('a').setInputFiles(fixture('sound-a.mp4'));
    await el('b').setInputFiles(['sound-a.mp4','b.mp4'].map(fixture));
    await el('compare').click();
    await done();
    assert.match(await el('sampling-note').innerText(),/Partial preview/);
    const rows=(await csv()).trim().split(/\r?\n/);
    assert(rows.length>1 && rows.slice(1).every(row=>row.endsWith(',1,1')));
    assert.equal(await p.evaluate(()=>window.partialCompletions),0);
    await el('saved-results').click();
    assert(await el('keep-result').isDisabled());
    await el('saved-close').click();
    await select(1);
    await select(0);
    assert(await el('results').isHidden());
    assert.equal(await el('variant').locator('option').filter({hasText:'✓'}).count(),0);

    await p.addInitScript(() => {
        const state = window.captureTest = {mode:'', measured:0, ends:0, reads:0};
        document.addEventListener('benchmeasured', () => state.measured++);
        const hold = () => new Promise(resolve => { state.release = resolve; });
        const request = window.fetch;
        window.fetch = async (...args) => {
            const response = await request(...args);
            if (state.mode === 'queue' && String(args[0]) === '/_queue/release') await hold();
            return response;
        };
        // The bridge returns deterministic thumbnail batches. The real page
        // still selects files, matches in WASM, renders, caches and exports.
        const pictures = new Map();
        function samples(w,h) {
            const key=w+'x'+h;
            if (!pictures.has(key)) pictures.set(key,Array.from({length:8},(_,n) => {
                const rgba = new Uint8Array(w*h*4);
                for (let y=0; y<h; y++) for (let x=0; x<w; x++) {
                    const start=(y*w+x)*4;
                    const v = (Math.sin((1+(x>>4)+31*(y>>4))*(n+1))*100+125)|0;
                    rgba[start]=rgba[start+1]=rgba[start+2]=v;
                    rgba[start+3]=255;
                }
                let raw='';
                for(let i=0; i<rgba.length; i+=8192) raw+=String.fromCharCode(...rgba.subarray(i,i+8192));
                return {us:n*40000,pixels:btoa(raw)};
            }));
            return pictures.get(key);
        }
        let batch, pulled;
        window.webkit = {messageHandlers:{videoBenchCapture:{async postMessage(msg) {
            switch (msg.op) {
                case 'select': case 'current': case 'begin': return true;
                case 'inspect': return {width:320,height:180,durationUs:320000};
                case 'open':
                    if (msg.side==='a') state.reads++;
                    batch=samples(msg.width,msg.height);
                    pulled=false;
                    return true;
                case 'pull':
                    if (state.mode==='partial' && msg.side==='b') {
                        if (pulled) throw Error('Synthetic decoder failure');
                        pulled=true;
                        return {frames:batch.slice(0,4),done:false};
                    }
                    return {frames:batch,done:true};
                case 'end':
                    state.ends++;
                    if (state.mode==='end') await hold();
                    if (state.mode==='failure') throw Error('Synthetic finalization failure');
                    return true;
                default: throw Error('Unexpected capture operation '+msg.op);
            }
        }}}};
    });
    await p.reload();
    await done();
    await el('a').setInputFiles(fixture('sound-a.mp4'));
    await el('b').setInputFiles(['sound-b.mp4','b.mp4'].map(fixture));
    let jobs=0;
    for (const phase of ['queue','end','partial','failure']) {
        await mode(phase);
        await el('compare').click();
        jobs++;
        if (phase==='queue' || phase==='end') {
            await p.waitForFunction(()=>!!window.captureTest.release);
            const held=await snapshot();
            await el('stop').click();
            await p.evaluate(()=>{window.captureTest.release(); delete window.captureTest.release;});
            await done();
            assert(!held.visible && !held.exportable && !held.checked.length,phase+' published while pending');
            assert.match(await el('status').innerText(),/cancelled/i);
        } else {
            await done();
            assert.match(await el('status').innerText(),phase==='partial'?/No partial result/:/could not finish/i);
        }
        const expected={ends:jobs,reads:jobs,measured:0,visible:false,exportable:false,checked:[]};
        assert.deepEqual(await snapshot(),expected,phase);
        await select(1);
        await select(0);
        assert.deepEqual(await snapshot(),expected,phase+' recalled a cancelled result');
    }
    await mode('success');
    await el('compare').click();
    await done();
    assert.deepEqual(await snapshot(),{ends:++jobs,reads:jobs,measured:1,visible:true,exportable:true,checked:['0']});
    const before=await csv();
    assert.equal(before.trim().split(/\r?\n/).length,9);
    await select(1);
    await mode('partial');
    await el('compare').click();
    await done();
    assert.deepEqual(await snapshot(),{ends:jobs+1,reads:jobs,measured:1,visible:false,exportable:false,checked:['0']});
    await select(0);
    assert.equal(await csv(),before,'a failed second tape must leave the first tape intact');
    assert.equal((await snapshot()).measured,1);
    console.log('PASS queue and native cancellation, partial decode, finalization failure, fresh retry, cache and exact CSV recall.');
});
