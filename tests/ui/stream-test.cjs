// Run with the local transport-iat binary (no outside interfaces or user files).
const assert=require('node:assert/strict');
const {join}=require('node:path');
const {readFileSync}=require('node:fs');
const run=require('./local-player.cjs');
const receiver=process.env.TEST_SIGNAL_RECEIVER;
const kind=process.env.VIDEOBENCH_WEBKIT==='1'?'spts':'mpts';
const mode=kind==='spts'?'udp':'rtp-multicast';
run(async (p,fixture)=>{
    const q=id=>p.locator('#'+id);
    await require('./test-card.cjs').selectReel(p,kind);
    await q('feed-test').locator('summary').first().click();
    await q('feed-format').selectOption(mode);
    assert.equal(await q('feed-run').isVisible(),!!receiver);
    assert(await q('feed-note').isVisible());
    assert(await p.evaluate(()=>document.querySelector('#tape-window').scrollWidth<=document.querySelector('#tape-window').clientWidth+2));
    if(!receiver) {
        const pending=p.waitForEvent('download');
        await q('feed-save').click();
        const script=await pending;
        assert.equal(script.suggestedFilename(),'VideoBench-'+kind+'-'+mode+'.py');
        const content=readFileSync(await script.path(),'utf8');
        assert(content.includes('multi, rtp = '+(kind==='spts'?'False, False':'True, True')));
        const source=readFileSync(join(__dirname,'../../lab/videobench/demo-'+kind+'.js'),'utf8');
        assert(content.includes(source.split("'")[1]));
        console.log('PASS standalone sender includes only the selected '+kind+' example, '+mode);
        return;
    }
    const req=p.waitForRequest(r=>new URL(r.url()).pathname==='/api/test-signal');
    await q('feed-run').click();
    assert.deepEqual((await req).postDataJSON(),{signal:kind,mode:mode.split('-')[0],multicast:mode.includes('multicast')});
    assert(await q('feed-progress').isVisible());
    assert(await q('feed-run').isDisabled());
    await p.waitForFunction(()=>!document.querySelector('#tape-window').open ||
        document.querySelector('#feed-result').textContent,null,{timeout:18000});
    assert(await q('tape-window').isHidden(),await q('feed-result').textContent());
    await p.waitForFunction(()=>document.querySelector('#ts-arrival-binding').textContent.includes('verified'),null,{timeout:9500});
    assert(await q('ts-arrival-report').isVisible());
    assert.match(await q('ts-arrival-binding').innerText(),/Deck A/);
    assert.match(await q('ts-arrival-metrics').innerText(),/Mean .* ms/);
    assert.match(await q('ts-arrival-status').innerText(),kind==='spts'?/323/:/608/);
    console.log('PASS local '+kind+' '+mode+' · verified timing linked to captured file on A');
},'',receiver);
