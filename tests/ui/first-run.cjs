// Follow the illustrated Quick test card walkthrough from a fresh browser.
const assert=require('node:assert/strict');
const {readFileSync}=require('node:fs');
const {join}=require('node:path');
require('./local-player.cjs')(async page=>{
    const q=id=>page.locator('#'+id);
    const key=name=>page.keyboard.press(name);
    const focused=selector=>page.evaluate(s=>document.activeElement.matches(s),selector);
    const tab=process.env.VIDEOBENCH_WEBKIT==='1'?'Alt+Tab':'Tab';
    async function tabTo(selector,back=false) {
        for (let i=0;i<75;i++) {
            if (await focused(selector)) return;
            await key(back?'Shift+'+tab:tab);
        }
        assert.fail('Could not tab to '+selector);
    }
    async function capture(name) {
        if (!process.env.GUIDE_SHOTS) return;
        await page.evaluate(()=>window.scrollTo(0,0));
        await page.screenshot({path:join(process.env.GUIDE_SHOTS,name+'.png')});
    }
    await page.setViewportSize({width:1440,height:964});
    await page.locator('#show-signals:enabled').waitFor();
    await tabTo('#show-signals');
    await key('Enter');
    await tabTo('#signal-grid button[value=compressed]');
    await key('ArrowDown');
    assert(await focused('#signal-grid button[value=card]'));
    assert.equal(await q('demo-kind').inputValue(),'compressed');
    await key('Enter');
    assert.equal(await q('demo-kind').inputValue(),'card');
    assert(await focused('#demo-run'));
    await key('Enter');
    await page.locator('#graphs-open:enabled').waitFor();
    assert.equal(await q('position').innerText(),'Pair 10 / 23');
    assert.equal(await q('clock-a').innerText(),'A 11 · 1.250 s');
    assert.equal(await q('clock-b').innerText(),'B 10 · 1.125 s');
    await tabTo('#tab-report');
    for(let i=0;i<3;i++) await key('ArrowRight');
    assert(await focused('#tab-scopes'));
    assert(await q('bay-scopes').isVisible());
    await capture('quick-card');

    await key('Shift+'+tab);
    assert(await focused('#graphs-open'));
    await key('Enter');
    await q('graphs-view').waitFor();
    await tabTo('#graphs-position');
    await key('ArrowLeft');
    assert.match(await q('graphs-clock').innerText(),/A 1\.125000 s\s+B —/);
    await key('ArrowRight');
    assert.match(await q('graphs-clock').innerText(),/A 1\.250000 s\s+B 1\.125000 s/);
    if (process.env.GUIDE_SHOTS) {
        await q('graphs-metric').selectOption('A · Audio · Mono · Waveform');
        await q('graphs-second').selectOption('A · Peak regional activity');
        await capture('graphs');
    }
    await key('Escape');
    await q('graphs-view').waitFor({state:'hidden'});
    assert(await focused('#graphs-open'));
    await key(tab);
    await key('Home');
    assert(await focused('#tab-report'));
    await tabTo('#show-gaps',true);
    await key('Space');
    await key(tab);
    await key('ArrowLeft');
    assert.equal(await q('gap-badge').innerText(),'Unpaired · A only');

    // Visible unpaired pictures must not become extra rows in the matched CSV.
    await tabTo('#download');
    const [csv]=await Promise.all([page.waitForEvent('download'),key('Enter')]);
    assert.equal(csv.suggestedFilename(),'videobench-pairs.csv');
    const lines=readFileSync(await csv.path(),'utf8').trim().split(/\r?\n/);
    assert.match(lines.shift(),/^a_sample,b_sample,a_time_us,b_time_us,b_minus_a_us,/);
    assert.equal(lines.length,23);
    for(const [i,line] of lines.entries()) {
        const b=i+1,a=b+(b>=10?1:0);
        assert.deepEqual(line.split(',').slice(0,5).map(Number),[a,b,(a-1)*125000,(b-1)*125000,(b-a)*125000]);
    }
    console.log('First run passed: keyboard navigation, Scopes, Graphs, unpaired A and all 23 CSV rows.');
},'empty');
