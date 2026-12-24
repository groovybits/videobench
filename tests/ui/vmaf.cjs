// Run with the three local files from the CLI check. No sample leaves loopback.
const run = require('./local-player.cjs');
const {readFileSync}=require('node:fs');
const assert=require('node:assert/strict');
const {resolve}=require('node:path');
const [ref,enc,json]=process.argv.slice(2).map(n=>resolve(n));
assert(ref && enc && json,'Pass reference.mp4 encode.mp4 quality.json');
const report=JSON.parse(readFileSync(json));
const {pairs}=report.alignment;

run(async p=>{
    const el=name=>p.locator('#vmaf-'+name);
    const open=()=>el('open').click();
    const close=()=>el('close').click();
    const upload=async file=>{
        if (!await el('choose').isVisible()) await el('help').locator('summary').click();
        const chooser=p.waitForEvent('filechooser');
        await el('choose').click();
        await (await chooser).setFiles(file);
    };
    const message=async word=>p.waitForFunction(word=>document.querySelector('#vmaf-state').textContent.includes(word),word,{timeout:6000});
    await open();
    assert(await el('run').isVisible() && await el('run').isDisabled());
    await upload(json);
    await message('Report only');
    await close();
    await p.locator('#a').setInputFiles(ref);
    await p.locator('#b').setInputFiles([enc,ref]);
    await open();
    assert(await el('readings').isHidden());
    await upload(json);
    await message('Both file digests match');
    const position=p.locator('.vm-position');
    const captures=[];
    for (const width of [1193,390,320]) {
        await p.setViewportSize({width,height:810});
        const bounds=()=>p.evaluate(()=>Array.from(document.querySelectorAll('.vm-readout b,.vm-trace')).map(node=>{
            const {x,y,width,height}=node.getBoundingClientRect();
            return [x,y,width,height];
        }));
        assert(await el('view').evaluate(d=>d.scrollWidth<=d.clientWidth+1));
        const initial=await bounds();
        await position.evaluate(n=>{n.value=n.max;n.dispatchEvent(new Event('input'));});
        assert.deepEqual(await bounds(),initial);
        const values=await p.locator('.vm-readout b').allTextContents();
        assert.deepEqual(values.slice(0,3).map(Number),[pairs.length-1,...pairs.at(-1).slice(0,2)]);
        assert.equal(values[3],report.frames.at(-1).metrics.neg.toFixed(2));
        await position.evaluate(n=>{n.value=0;n.dispatchEvent(new Event('input'));});
        if(process.env.VMAF_VIEW_DIR)await p.screenshot({path:resolve(process.env.VMAF_VIEW_DIR,'results-'+width+'.png')});
        captures.push(width);
    }
    await p.locator('.vm-models button').nth(1).click();
    await p.locator('.vm-actions select').selectOption({label:'CAMBI · added'});
    await p.getByRole('button',{name:'Worst pair'}).click();
    const scores=report.frames.map(r=>r.metrics.cambi_full_reference);
    assert.equal(Number(await position.inputValue()),scores.indexOf(Math.max(...scores)));
    for (const ext of ['csv','json']) {
        const [d]=await Promise.all([p.waitForEvent('download'),el(ext).click()]);
        const content=readFileSync(await d.path(),'utf8');
        if(ext==='csv')assert.equal(content.trim().split('\n').length,pairs.length+1);
        else assert.deepEqual(JSON.parse(content),report);
    }
    await close();
    await p.locator('#variant').selectOption('1');
    await open();
    await upload(json);
    await message('does not match deck B');
    assert(await el('readings').isHidden());
    await close();
    await p.locator('#variant').selectOption('0');
    await open();
    assert(await el('readings').isVisible());
    await close();
    // The native host is tested separately in desktop/macos. Replay the
    // bridge contract with the real report, including one late reply.
    await p.addInitScript(json=>{
        const calls=[];
        let release;
        const handler={async postMessage(value) {
            if(value.op==='modelAvailability' && Object.keys(value).length===1)return 'unsupported';
            calls.push(value);
            if(value.op==='select')return true;
            if(value.op==='vmaf')return new Promise(resolve=>{release=()=>resolve({json});});
            if(value.op==='cancelVmaf')return true;
            throw new Error('Unexpected operation');
        }};
        window.webkit={messageHandlers:{videoBenchCapture:handler}};
        window.testVmaf={calls,respond:()=>release()};
    },JSON.stringify(report));
    await p.reload();
    await p.locator('#a').setInputFiles(ref);
    await p.locator('#b').setInputFiles(enc);
    await open();
    const launch=async count=>{
        await el('run').click();
        await p.waitForFunction(n=>window.testVmaf.calls.filter(c=>c.op==='vmaf').length===n,count);
    };
    await launch(1);
    await el('stop').click();
    await p.evaluate(()=>window.testVmaf.respond());
    await message('Cancelled');
    assert(await el('readings').isHidden());
    await launch(2);
    await p.evaluate(()=>window.testVmaf.respond());
    await message('Both file digests match');
    assert(await el('readings').isVisible());
    assert.deepEqual(await p.evaluate(()=>window.testVmaf.calls.filter(c=>c.op!=='select')),
        [{op:'vmaf'},{op:'cancelVmaf'},{op:'vmaf'}]);
    await close();
    console.log('PASS desktop handler contract, late cancellation and retry');
    console.log('PASS report-only, SHA-256 deck binding, wrong encode, recall, metric, worst point, CSV, JSON, stable positions',captures);
});
