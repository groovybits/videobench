// SPDX-License-Identifier: LGPL-2.1-or-later
// Generate an actual lossless 10-bit / 8-bit pair, then inspect the CLI's
// results in Tools. No original pictures or CLI paths are copied to the page.
const {execFileSync}=require('node:child_process');
const {readFileSync}=require('node:fs');
const assert=require('node:assert/strict');
require('./local-player.cjs')(async (page,file)=>{
    execFileSync('python3',['-IB','-c',`
from pathlib import Path
import sys, runpy, subprocess
p=runpy.run_path('tests/broadcast/precision_cli.py')
d=Path(sys.argv[1])
a=p['clip'](d/'left.nut',422,10)
b=p['clip'](d/'right.nut',422,8)
subprocess.run([p['LAB'],'--compare','--picture','reference','--range-a','limited','--range-b','limited',
                '--out',d/'trial',a,b],check=True,timeout=30)
`,file('.')],{timeout:40000});
    const text=readFileSync(file('trial/results.json'),'utf8');
    const {parsePictureReport}=await import('../../lab/videobench/quality.js');
    const actual=parsePictureReport(text);
    assert.equal(actual.count,8);
    assert.deepEqual(actual.decks[0].series[1].values,Array(8).fill(1));
    assert.equal(actual.motion.evaluated,0);
    const control=JSON.parse(text);
    control.picture_metrics.motion.trace='-D.T*g?-';
    const motion=parsePictureReport(JSON.stringify(control)).motion;
    assert.equal(motion.evaluated,4);
    assert.deepEqual(motion.series.map(r=>r.values),[
        [null,1,0,0,1,null,null,null],[null,0,0,1,1,null,null,null]]);
    for (const change of [r=>r.alignment.pairs[1][0]=0,r=>r.picture_metrics.motion.trace='TT',
        r=>r.scan.a.working.source_precision.timeline.blockiness.affected_tiles[0]=100,
        r=>r.scan.a.working.source_precision.timeline.planes.y.precision='<inject>',
        r=>r.scan.b.working.depth=12,r=>r.scan.b.pictures[0].source=8]) {
        const bad=JSON.parse(text);
        change(bad);
        assert.throws(()=>parsePictureReport(JSON.stringify(bad)));
    }
    await page.goto(new URL('tools.html#measurements-panel',page.url()).href);
    const panel=page.locator('#measurements-panel'),input=panel.locator('input[type=file]');
    const report=panel.locator('.q-report');
    await input.setInputFiles(file('trial/results.json'));
    await panel.getByText(/Report loaded locally/).waitFor();
    assert.match(await report.innerText(),/Source diagnostics · 8 matched pairs/);
    assert.match(await report.innerText(),/75\.00% change in an 8-bit round trip/);
    assert.match(await report.innerText(),/8\/8 flagged/);
    assert.match(await report.innerText(),/Motion · 0\/8 pairs evaluated/);
    assert.equal(await report.locator('.q-graph').count(),5);
    await report.locator('.q-scrub').last().press('End');
    assert.match(await report.innerText(),/Source A #7 \/ B #7 · Endpoint/);
    for (const width of [320,390,768,1440]) {
        await page.setViewportSize({width,height:800});
        assert(await page.evaluate(()=>document.body.scrollWidth<=innerWidth+1),'Overflow at '+width);
    }
    await input.setInputFiles({name:'results.json',mimeType:'application/json',buffer:Buffer.from('{}')});
    await panel.getByText(/Could not read/).waitFor();
    assert.equal(await report.innerText(),'');
    console.log('PASS generated source precision, seam and motion plots, invalid data, narrow views and stale report clearing.');
},'empty');
