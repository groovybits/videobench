// Generated inputs only. Exercise the real player, WASM matcher and CSV writer
// with a simulated Mac reader. Native pixel and parity checks run separately.
const assert = require('node:assert/strict');
const {readFileSync} = require('node:fs');
const run = require('./local-player.cjs');

// A loopback bind failure can otherwise leave no active handle before startup.
process.exitCode=1;
run(async (p,fixture) => {
    const el = id => p.locator('#'+id);
    const done = () => p.waitForFunction(() => !document.getElementById('show-tapes').disabled);
    const cadence = async () => {
        if (!await el('bay-cadence').isVisible()) await el('tab-cadence').click();
    };
    const compare = async () => {
        await el('compare').click();
        await done();
    };
    const csv = async () => {
        await el('tab-report').click();
        assert(await el('download').isEnabled(), await el('status').textContent());
        const [file] = await Promise.all([p.waitForEvent('download'),el('download').click()]);
        const [header,...lines] = readFileSync(await file.path(),'utf8').trim().split(/\r?\n/);
        const keys = header.split(',');
        return lines.map(line => {
            const fields = line.split(',');
            assert.equal(fields.length,keys.length);
            return Object.fromEntries(keys.map((key,i)=>[key,fields[i]]));
        });
    };
    await done();
    await cadence();
    for (const side of ['a','b']) assert(await el('scan-'+side).isHidden());

    await p.addInitScript(() => {
        const state = window.scanTest = {mode:'normal', opens:[], unexpected:[]};
        // A nonzero source origin distinguishes original PTS from display time.
        let batch;
        function prepare({width,height,scan}) {
            const active = scan && scan!=='off' && state.mode!=='progressive';
            const twice = active && scan.endsWith('-field');
            const step = twice ? 20000 : 40000;
            const frame = document.createElement('canvas');
            frame.width=width;
            frame.height=height;
            const ctx=frame.getContext('2d',{willReadFrequently:true});
            batch=Array.from({length:240000/step},(_,i)=>{
                for (let y=0;y<height;y+=16) for (let x=0;x<width;x+=16) {
                    const value = Math.round(125+100*Math.sin((1+x/16+31*y/16)*(i+1)));
                    ctx.fillStyle='rgb('+value+','+value+','+value+')';
                    ctx.fillRect(x,y,16,16);
                }
                const bytes=ctx.getImageData(0,0,width,height).data;
                let raw='';
                for(let j=0;j<bytes.length;j+=8192) raw+=String.fromCharCode(...bytes.subarray(j,j+8192));
                const picture={us:i*step,pixels:btoa(raw)};
                if (scan) {
                    const sourceIndex=twice ? i>>1 : i;
                    const field=['top','bottom'][Number(scan.startsWith('bff')) ^ (twice ? i%2 : 0)];
                    Object.assign(picture,{sourceIndex,field:active ? field : undefined,sourcePts:90000+3600*sourceIndex});
                }
                return picture;
            });
        }
        window.webkit={messageHandlers:{videoBenchCapture:{async postMessage(m) {
            if(m.op==='modelAvailability' && Object.keys(m).length===1)return 'unsupported';
            if(m.op==='loadRatings' && Object.keys(m).length===2 && /^[a-f0-9]{64}$/.test(m.sha256)) return null;
            switch(m.op) {
                case 'select': case 'begin': case 'end': case 'current': return true;
                case 'inspect': return {width:320,height:180,durationUs:240000};
                case 'vmaf':
                    state.quality=m;
                    throw Error('Native picture settings received.');
                case 'scanOpen':
                    state.opens.push([m.side,m.scan]);
                    if (state.mode==='mixed') throw Error('Separate mixed scan intervals.');
                    if (m.picture) {
                        (state.pictures ??= []).push([m.side,m.picture]);
                        const target=m.picture.target.length ? m.picture.target : [640,360];
                        prepare({...m,width:160,height:90});
                        return {active:false,timeBase:'1/90000',override:false,
                            picture:{preview:[160,90],target,summary:target.join('×')+' · '+m.picture.range}};
                    }
                    prepare(m);
                    return {active:state.mode!=='progressive' && m.scan!=='off',timeBase:'1/90000',override:m.side==='b'};
                case 'open':
                    state.opens.push([m.side,'off']);
                    prepare(m);
                    return true;
                case 'pull': return {frames:batch,done:true};
                default: state.unexpected.push(m.op); throw Error('Unexpected native operation '+m.op);
            }
        }}}};
    });
    await p.reload();
    await done();
    const mode = value => p.evaluate(value=>{
        window.scanTest.mode=value;
        window.scanTest.opens=[];
    },value);
    const opens = () => p.evaluate(()=>window.scanTest.opens);
    // The equality shortcut must not collapse opposite settings on identical bytes.
    for (const side of ['a','b']) await el(side).setInputFiles(fixture('a.mp4'));
    await cadence();
    for (const side of ['a','b']) {
        const picker=el('scan-'+side);
        assert.equal(await picker.inputValue(),'off');
        assert.deepEqual(await picker.evaluate(s=>Array.from(s.options,o=>o.value).sort()),
            ['bff-field','bff-frame','off','tff-field','tff-frame']);
    }
    for (const width of [390,1280]) {
        await p.setViewportSize({width,height:844});
        for (const side of ['a','b']) {
            const box = await el('scan-'+side).boundingBox();
            assert(box && box.width>0 && box.x>=0 && box.x+box.width<=width+1,'Clipped deck '+side+' at '+width);
        }
    }
    await el('scan-a').selectOption('tff-field');
    await el('scan-b').selectOption('bff-field');
    await compare();
    assert.deepEqual(await opens(),[['a','tff-field'],['b','bff-field']]);
    await cadence();
    for (const side of ['a','b']) assert.match(await el('scan-readout-'+side).innerText(),/PTS/);
    // Never reuse a cached original-file VMAF report for derived fields.
    await el('tab-vmaf').click();
    await el('vmaf-inspect').click();
    assert(await el('vmaf-run').isDisabled());
    assert.match(await el('vmaf-state').textContent(),/progressive originals/i);
    await el('vmaf-close').click();
    const first=await csv();
    assert.equal(first.length,12);
    for (const [i,row] of first.entries()) {
        for (const side of ['a','b']) {
            assert.equal(row[side+'_scan'],side==='a' ? 'tff-field' : 'bff-field');
            assert.equal(row[side+'_time_us'],String(20000*i));
            assert.equal(row[side+'_source_index'],String(i>>1));
            assert.equal(row[side+'_source_pts'],String(90000+3600*(i>>1)));
            assert.equal(row[side+'_time_base'],'1/90000');
            assert.equal(row[side+'_field'],['top','bottom'][i%2 ^ Number(side==='b')]);
        }
    }
    // Changing A must invalidate the original cached reference as well as the report.
    await cadence();
    await el('scan-a').selectOption('bff-frame');
    assert(await el('download').isDisabled());
    assert.equal(await el('count').textContent(),'');
    await el('scan-b').selectOption('tff-frame');
    await mode('normal');
    await compare();
    assert.deepEqual(await opens(),[['a','bff-frame'],['b','tff-frame']]);
    const single=await csv();
    assert.equal(single.length,6);
    assert(single.every((row,i)=>row.a_field==='bottom' && row.b_field==='top' && +row.a_time_us===40000*i));

    await cadence();
    await el('scan-b').selectOption('off');
    assert(await el('download').isDisabled());
    await el('scan-a').selectOption('tff-field');
    await mode('mixed');
    await compare();
    assert.match(await el('status').textContent(),/mixed scan intervals/i);
    assert(await el('download').isDisabled());
    assert.deepEqual(await opens(),[['a','tff-field']],'Do not fall back to ordinary capture after rejection');
    await mode('progressive');
    await compare();
    assert.deepEqual(await opens(),[['a','tff-field'],['b','off']]);
    const progressive=await csv();
    assert.equal(progressive.length,6);
    assert(progressive.every(row=>!row.a_field && !row.b_field),'Bypass must not fabricate a field');
    assert(progressive.every((row,i)=>+row.b_source_pts===90000+3600*i && row.b_time_base==='1/90000'));
    await cadence();
    await el('scan-a').selectOption('off');
    await mode('normal');
    await compare();
    const plain=await csv();
    assert.equal(plain.length,6);
    assert(!('a_field' in plain[0]) && !('b_field' in plain[0]),'Off preserves the original CSV');
    await cadence();
    await el('scan-a').selectOption('tff-frame');
    await el('a').setInputFiles(fixture('b.mp4'));
    assert.equal(await el('scan-a').inputValue(),'off');
    // Each B slot must recall its own mode and derived pictures on return.
    await el('b').setInputFiles([fixture('a.mp4'),fixture('b.mp4')]);
    await cadence();
    await el('scan-b').selectOption('tff-frame');
    await compare();
    const parked=await csv();
    await el('variant').selectOption('1');
    await done();
    assert.equal(await el('scan-b').inputValue(),'off');
    await el('variant').selectOption('0');
    await done();
    assert.equal(await el('scan-b').inputValue(),'tff-frame');
    assert.deepEqual(await csv(),parked);
    // A keeps its reference target across B variants. A changed declaration
    // must invalidate the cached reference even with byte-identical inputs.
    await el('a').setInputFiles(fixture('a.mp4'));
    await el('b').setInputFiles([fixture('a.mp4'),fixture('b.mp4')]);
    await mode('progressive');
    await cadence();
    await el('picture-settings').locator('summary').click();
    await el('picture-on').check();
    await el('range-a').selectOption('limited');
    await el('range-b').selectOption('full');
    await el('crop-b').fill('0,4,0,4');
    await el('picture-kernel').selectOption('lanczos');
    for (const width of [390,1280]) {
        await p.setViewportSize({width,height:844});
        assert(await el('picture-options').evaluate(n=>n.clientWidth>0 && n.scrollWidth<=n.clientWidth+1));
    }
    await compare();
    assert.deepEqual(await p.evaluate(()=>window.scanTest.pictures),[
        ['a',{range:'limited',crop:[0,0,0,0],target:[],kernel:'lanczos'}],
        ['b',{range:'full',crop:[0,4,0,4],target:[640,360],kernel:'lanczos'}]]);
    await cadence();
    assert.match(await el('scan-readout-b').innerText(),/640×360 · full/);
    await el('tab-vmaf').click();
    await el('vmaf-inspect').click();
    await el('vmaf-run').click();
    await p.locator('#vmaf-feedback[data-state=error]').waitFor();
    assert.match(await el('vmaf-profile').textContent(),/Size & luma/);
    assert.match(await el('vmaf-state').textContent(),/Native picture settings received/);
    const request=await p.evaluate(()=>window.scanTest.quality);
    assert.deepEqual(request.picture,[
        {range:'limited',crop:[0,0,0,0],target:[],kernel:'lanczos'},
        {range:'full',crop:[0,4,0,4],target:[],kernel:'lanczos'}]);
    await el('vmaf-close').click();
    const fitted=await csv();
    assert.equal(fitted.length,6);
    assert(fitted.every(r=>r.a_picture==='640×360 · limited' && r.b_picture==='640×360 · full'));
    await el('variant').selectOption('1');
    await done();
    assert.equal(await el('range-b').inputValue(),'auto');
    await el('variant').selectOption('0');
    await done();
    assert.equal(await el('crop-b').inputValue(),'0,4,0,4');
    assert.equal(await el('range-b').inputValue(),'full');
    assert.deepEqual(await csv(),fitted);
    await cadence();
    await el('range-a').selectOption('full');
    assert(await el('download').isDisabled());
    await mode('progressive');
    await compare();
    assert.deepEqual(await opens(),[['a','off'],['b','off']]);
    await cadence();
    await el('picture-target').selectOption('custom');
    await el('picture-width').fill('960');
    await el('picture-height').fill('540');
    await compare();
    await cadence();
    assert.match(await el('scan-readout-b').innerText(),/960×540/);
    await el('deck-more').locator('summary').click(); await el('clear').click();
    assert(!await el('picture-on').isChecked());
    assert.deepEqual(await p.evaluate(()=>window.scanTest.unexpected),[]);
    process.exitCode=0;
    console.log('PASS independent Mac scan choices, original field PTS in CSV, cache invalidation, mixed rejection and progressive bypass.');
});
