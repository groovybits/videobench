// Exercise the same two public MP4s and the gallery entry point on a narrow screen.
// Pass the gallery root produced by build.py. The harness intercepts all requests.
const assert=require('node:assert/strict');
require('./check.cjs')(async ({p,base,requests})=>{
    const el=id=>p.locator('#'+id);
    await p.setViewportSize({width:390,height:844});
    await p.goto(base+'bench.html#tape-alpine');
    const row=el('tape-window').locator('article.selected');
    await row.getByText('Load both',{exact:true}).click();
    await el('tape-window').waitFor({state:'hidden'});
    await el('tab-vmaf').click();
    await el('vmaf-inspect').click();
    assert(!requests.includes('/lab/videobench/engine/vmaf.wasm'));
    assert(!await el('vmaf-assume').isChecked());
    await el('vmaf-run').click();
    await p.locator('#vmaf-feedback:is([data-state=success],[data-state=error])').waitFor({timeout:180000});
    assert(await el('vmaf-readings').isVisible(),await el('vmaf-state').innerText());
    assert.match(await el('vmaf-state').innerText(),/Both file digests match/);
    const readings=el('vmaf-readings');
    assert.match(await readings.innerText(),/640×360 · bicubic.*assumed/);
    const coverage=await readings.locator('.vm-coverage').innerText();
    const rows=[...coverage.matchAll(/(\d+)\/192 scored/g)];
    assert.equal(rows.length,2);
    assert.equal(rows[0][1],rows[1][1]);
    assert(Number(rows[0][1])>64);
    assert(requests.includes('/lab/videobench/engine/vmaf.wasm'));
    console.log('PASS gallery scaled VMAF',coverage,await readings.locator('.vm-models').innerText());
}).catch(e=>{console.error(e);process.exitCode=1});
