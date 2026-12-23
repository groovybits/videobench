// Run from the repository root. An optional argument names an existing screenshot directory.
// The original recordings below are generated locally. No external media is needed.
const run=require('./local-player.cjs');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const {join}=require('node:path');
const [images]=process.argv.slice(2);
run(async (page,fixture)=>{
    const directory=fixture('transport');
    fs.mkdirSync(directory);
    require('node:child_process').execFileSync('python3',['-IB','-c',
        'from pathlib import Path; import sys, runpy; runpy.run_path("transport/prove_mpts.py")["generate"](Path(sys.argv[1]))',directory]);
    const a=join(directory,'a.ts'), b=join(directory,'b.ts');
    const data=fs.readFileSync(a);
    const q=id=>page.locator('#'+id);
    const show=()=>q('ts-readings').waitFor({state:'visible'});
    const map=q('ts-pid-map'), row=id=>map.locator('[data-pid="'+id+'"]');
    await q('a').waitFor({state:'attached'});
    assert.match(await q('a').getAttribute('accept'),/\.ts/);
    await q('a').setInputFiles(a);
    await show();
    assert.equal(await q('tab-ts').getAttribute('aria-selected'),'true');
    assert.match(await q('ts-meter-note').innerText(),/A · MPTS · 2 programs/);
    assert.equal(await q('ts-stream').inputValue(),'256');
    assert.equal(await q('ts-faults').innerText(),'0');
    assert.match(await map.innerText(),/Program 101 → PMT 4096 → PCR 256/);
    assert.match(await map.innerText(),/Plain TS has no network arrival times .*IAT/);
    assert.match(await row(0).innerText(),/PAT/);
    assert.match(await row(4096).innerText(),/PMT/);
    assert.match(await row(256).innerText(),/Video · MPEG-2 \+ PCR/);
    assert.match(await row(257).innerText(),/Audio · MPEG-1 audio/);
    assert.match(await row(257).innerText(),/packets · 0 CC · 0 TEI · [\d.]+ kb\/s/);
    await row(257).click();
    assert.equal(await q('ts-stream').inputValue(),'257');
    assert.equal(await row(257).getAttribute('aria-pressed'),'true');
    assert.match(await q('ts-share').innerText(),/PID 257/);
    assert.equal(await q('ts-packets').innerText(),(data.length/188).toLocaleString('en-US'));
    assert.equal(await q('ts-selector').isVisible(),false);
    assert.equal(await q('compare').isDisabled(),true);
    assert.equal(await q('watch').isVisible(),false);
    await q('ts-program').selectOption('202');
    assert.equal(await q('ts-stream').inputValue(),'258');
    assert.match(await q('ts-spacing').innerText(),/ms max/);
    assert.match(await map.innerText(),/Program 202 → PMT 4097 → PCR 258/);
    assert.equal(await row(257).count(),0);
    await q('ts-stream').selectOption('259');
    assert.match(await q('ts-share').innerText(),/PID 259/);
    assert.equal(await row(259).getAttribute('aria-pressed'),'true');
    await q('ts-scan-b').setInputFiles(b);
    await show();
    assert.match(await q('ts-meter-note').innerText(),/B · MPTS · 2 programs/);
    assert.equal(await q('ts-stream').inputValue(),'600');
    assert.match(await map.innerText(),/Program 101 → PMT 4096 → PCR 600/);
    await q('ts-side-a').click();
    assert.equal(await row(259).getAttribute('aria-pressed'),'true');
    assert.equal(await q('ts-stream').inputValue(),'259');
    assert.equal(await q('ts-program').inputValue(),'202');
    await q('ts-program').selectOption('101');
    for(const width of [1280,390,320]){
        await page.setViewportSize({width,height:820});
        assert(await q('bay-ts').evaluate(el=>document.documentElement.scrollWidth<=innerWidth+1 &&
            el.clientWidth>=el.scrollWidth-1 && el.clientHeight>=el.scrollHeight-1));
        for (const id of ['traffic','clock-chart']) {
            assert(await q('ts-'+id).evaluate(c=>c.width>0 && c.offsetWidth>120 &&
                c.getContext('2d').getImageData(0,0,c.width,c.height).data.some((x,i)=>i%4===1 && x>180)));
        }
        if(images)await q('bay-ts').screenshot({path:images+'/transport-'+width+'.png'});
    }
    await q('eject-a').click();
    assert.equal(await q('ts-stream').inputValue(),'600');
    await q('clear').click();
    assert(!await q('ts-readings').isVisible());
    const damaged=Buffer.concat([data,data.subarray(0,27)]);
    damaged[188*12+1]|=128;
    await q('b').setInputFiles({name:'partial.ts',mimeType:'video/mp2t',buffer:damaged});
    await show();
    assert.match(await q('ts-errors').innerText(),/1 transport.*27 bytes excluded/);
    const pid=damaged.readUInt16BE(188*12+1)&8191;
    await q('ts-stream').selectOption(String(pid));
    assert.match(await row(pid).innerText(),/1 TEI/);
    await q('ts-scan-b').setInputFiles({name:'headers.ts',mimeType:'video/mp2t',buffer:data.subarray(0,188*4)});
    await show();
    assert.match(await map.innerText(),/Rates need three consecutive PCR/);
    assert.equal(await row(256).isDisabled(),true);
    assert.match(await row(256).innerText(),/No packets observed/);
    await q('a').setInputFiles({name:'invalid.ts',mimeType:'video/mp2t',buffer:Buffer.alloc(188*3)});
    await q('ts-meter-note').filter({hasText:/sync|packet|transport/i}).waitFor();
    assert(!await q('ts-readings').isVisible());
    await q('clear').click();
    await page.addInitScript(bytes=>{
        window.webkit={messageHandlers:{videoBenchCapture:{postMessage:async m=>{
            if(m.op==='select')return true;
            if(m.op==='transportChunk'){
                const raw=atob(bytes);
                if(m.offset && m.grant!=='demo')throw Error('Incorrect grant');
                return {size:raw.length,program:202,pid:258,grant:'demo',
                    data:btoa(raw.slice(m.offset,m.offset+32768))};
            }
            throw Error('Unexpected native request');
        }}}};
    },data.toString('base64'));
    await page.reload();
    await q('a').setInputFiles({name:'sample (TS copy 1 · P202).mp4',mimeType:'video/mp4',buffer:Buffer.alloc(32)});
    await show();
    assert.match(await q('ts-meter-note').innerText(),/Original TS/);
    assert.equal(await q('ts-program').inputValue(),'202');
    assert.equal(await q('ts-stream').inputValue(),'258');
    assert.match(await map.innerText(),/Program 202 → PMT 4097 → PCR 258/);
    console.log('PASS direct TS graphing, PID map and rates, A/B service switches, meter traces and PCR, incomplete captures, Mac original selection.');
});
