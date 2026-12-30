// Exercise a static web-only catalog without contacting the public player.
const assert = require('node:assert/strict');
const {readFileSync} = require('node:fs');
const {createHash} = require('node:crypto');
const {join} = require('node:path');

require('./local-player.cjs')(async page=>{
    const q=id=>page.locator('#'+id);
    const player=page.url(), origin=new URL(player).origin;
    await q('show-signals').click();
    const builtins=await q('demo-kind').locator('option').count();
    const moduleText=readFileSync(join(__dirname,'../../lab/videobench/demo-spts.js'),'utf8');
    const data=Buffer.from(moduleText.match(/^export default '([A-Za-z0-9+/=]+)'/)[1],'base64');
    const sha256=createHash('sha256').update(data).digest('hex');
    const control={id:'extra-ts',group:'ts',title:'One test program',format:'MPEG-TS',
        hint:'Read program 101.',recipe:'Inspect the recording.',source:'Generated sample',
        media:[{sha256,bytes:data.length}]};
    const invalid={...control,id:'broken',media:[{sha256:'../unlisted',bytes:data.length}]};
    const items=[control,invalid,{...control,id:'spts'},{...control,id:'wrong-ts',
        media:[{sha256:'0'.repeat(64),bytes:data.length}]}];
    const requests=[];
    await page.route(origin+'/lab/videobench/test-tapes/**',route=>{
        requests.push(route.request().url().split('/').pop());
        return route.fulfill({body:moduleText,contentType:'text/javascript'});
    });
    await page.route(player,async route=>{
        const response=await route.fetch();
        const body=(await response.text()).replace('</head>',
            '<script type="application/json" id="test-tapes-data">'+JSON.stringify(items)+'</script></head>');
        await route.fulfill({response,body});
    });
    await page.reload();
    await q('show-signals').click();
    assert.equal(await q('demo-kind').locator('option').count(),builtins+2);
    await q('demo-kind').selectOption(control.id);
    assert.equal(await q('demo-hint').textContent(),control.hint);
    assert.match(await q('demo-overview').textContent(),/MiB/);
    assert(await q('feed-test').isHidden());
    assert.deepEqual(requests,[]);
    const [download]=await Promise.all([page.waitForEvent('download'),q('save-spts').click()]);
    assert.deepEqual(readFileSync(await download.path()),data);
    await q('demo-ts-b').click();
    await page.waitForFunction(()=>document.getElementById('report-mux-b').textContent.includes('1 program'));
    const original=await q('report-mux-b').textContent();
    assert.deepEqual(requests,[sha256+'.js']);
    await q('show-signals').click();
    await q('demo-kind').selectOption('wrong-ts');
    await q('demo-run').click();
    await page.waitForFunction(()=>document.getElementById('broadcast-status').textContent.includes('verify'));
    assert.equal(await q('report-mux-b').textContent(),original);
    assert.equal(await q('name-a').textContent(),'Add original');
    assert.equal(requests.length,2);
    console.log('Web catalog loaded on request, saved exact bytes and rejected a substituted tape.');
},'empty');
