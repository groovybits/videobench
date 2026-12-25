// Exercise the shelf, actual TS downloads, packet reader and both program paths.
const assert=require('node:assert/strict');
const {readFileSync}=require('node:fs');
require('./local-player.cjs')(async(p,fixture)=>{
    const q=id=>p.locator('#'+id);
    const shelf=kind=>require('./test-card.cjs').selectReel(p,kind);
    const video=q('ts-video-a');
    const ready=pid=>p.waitForFunction(pid=>document.querySelector('#name-a').title.endsWith('Video PID '+pid),pid);
    const scan=async n=>{
        const line=await q('report-mux-a').textContent();
        assert(line.includes(n===1?'Original · 1 program · 5 PIDs':'Original · 2 programs · 8 PIDs'),line);
        assert.match(line,/0 CC · 0 TEI · 0 CRC · 0 malformed/);
        console.log(line);
    };
    for (const kind of ['spts','mpts']) {
        await shelf(kind);
        const other=kind==='spts'?'mpts':'spts';
        assert(await q('demo-'+kind).isVisible());
        assert(await q('demo-'+other).isHidden() && await q('save-'+other).isHidden());
        const [download]=await Promise.all([p.waitForEvent('download'),q('save-'+kind).click()]);
        assert.equal(download.suggestedFilename(),'VideoBench-'+kind+'.ts');
        await download.saveAs(fixture(kind+'.ts'));
        const ts=readFileSync(fixture(kind+'.ts'));
        assert(ts.length>=188 && ts.length%188===0);
        for (let i=0;i<ts.length;i+=188) assert.equal(ts[i],0x47);
    }
    await shelf('spts');
    await q('demo-spts').click();
    await ready(256);
    assert.equal(await video.inputValue(),'101:256');
    await scan(1);
    await q('b').setInputFiles(fixture('spts.ts'));
    await q('name-b').filter({hasText:'spts.ts'}).waitFor({state:'attached'});
    await p.locator('#show-tapes:visible').first().click();
    assert(await q('demo-kind').isHidden(),'Reopening TapeDeck must return to the library');
    await shelf('mpts');
    await q('demo-mpts').click();
    await video.waitFor();
    await video.locator('option[value="202:512"]').waitFor({state:'attached'});
    assert.equal(await video.inputValue(),'');
    await scan(2);
    for(const track of ['202:512','101:256']) {
        await video.selectOption(track);
        await ready(track.split(':')[1]);
        await q('format-a').click();
        const info=await q('format-fields').textContent();
        assert(info.includes('P'+track.replace(':',' · PID ')), info);
        assert.match(info,/H\.264/);
        await q('format-close').click();
        assert.match(await q('name-b').textContent(),/spts\.ts/);
        assert(await q('compare').isEnabled());
    }
    await q('compare').click();
    await p.waitForFunction(()=>!document.querySelector('#show-tapes').disabled,null,{timeout:30000});
    await q('tab-report').click();
    assert.equal(await q('count').textContent(),'120',await q('status').textContent());
    for(const side of ['a','b']) {
        const details=await q('format-'+side).textContent();
        assert.match(details,/\d+×\d+.*fps.*H\.264/,details);
    }
    console.log('PASS all 120 pictures from program 101 match the single-program download');
    // A user's own copy, even with identical bytes, must not be overwritten.
    await q('a').setInputFiles(fixture('spts.ts'));
    await ready(256);
    await shelf('mpts');
    const [dialog]=await Promise.all([p.waitForEvent('dialog').then(async d=>{
        await d.dismiss(); return d;
    }),q('demo-mpts').click()]);
    assert.match(dialog.message(),/Replace deck A/);
    assert.equal(await video.inputValue(),'101:256');
    console.log('PASS both TS downloads, SPTS auto-selection, MPTS switching, deck B and manual A preserved');
},'empty');
