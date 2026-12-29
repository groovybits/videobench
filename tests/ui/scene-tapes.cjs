// SPDX-License-Identifier: LGPL-2.1-or-later
// Browse the tape shelf, then inspect one bundled master at a time on A.
const assert=require('node:assert/strict');
const {readFileSync,writeFileSync}=require('node:fs');
const {join}=require('node:path');
const engine=process.env.VIDEOBENCH_WEBKIT==='1'?'webkit':'chrome';
const shots=process.env.SCENE_TAPE_SHOTS;
const groups={all:34,scenes:5,picture:14,audio:4,timing:8,ts:3};
require('./local-player.cjs')(async(page,file)=>{
    const q=id=>page.locator('#'+id);
    const origin=new URL(page.url()).origin;
    const denied=[],workers=[];
    await page.route(/^https?:\/\//i,route=>{
        const request=route.request();
        const url=new URL(request.url());
        // The local harness reserves the reader with an empty loopback queue request.
        const queue=request.method()==='POST' && !request.postData() && ['/_queue/join','/_queue/poll','/_queue/release'].includes(url.pathname);
        if(url.origin===origin && (request.method()==='GET' || queue)) return route.continue();
        denied.push(request.url());
        return route.abort();
    });
    page.on('worker',worker=>workers.push(worker.url().split('/').pop()));
    async function configure(preview) {
        await q('options-open').click();
        for(const id of ['auto-audio','auto-ai','auto-mux','auto-vmaf']) await q(id).uncheck();
        await q('auto-preview').setChecked(preview);
        await q('options-close').click();
    }
    await page.setViewportSize({width:320,height:760});
    await configure(false);
    await q('show-signals').click();
    await page.waitForFunction(()=>document.querySelectorAll('#signal-grid canvas[data-ready]').length===34);
    const tiles=page.locator('#signal-grid button:visible');
    const filters=page.locator('#signal-filters button');
    assert.deepEqual(await filters.evaluateAll(buttons=>buttons.map(b=>b.value)),Object.keys(groups));
    for(const width of [320,390]){
        await page.setViewportSize({width,height:width===320?760:844});
        const seen=[];
        for(const [group,count] of Object.entries(groups)){
            await q('signal-filters').locator('[value='+group+']').click();
            assert.equal(await page.locator('#signal-filters [aria-pressed=true]').getAttribute('value'),group);
            assert.equal(await tiles.count(),count,group);
            assert.equal(await page.locator('#signal-grid button:visible[aria-pressed=true]').count(),1);
            const items=await tiles.evaluateAll(buttons=>buttons.map(b=>b.value));
            if(group==='all'){
                const unique=await tiles.evaluateAll(buttons=>new Set(buttons.map(b=>b.querySelector('canvas').toDataURL())).size);
                assert.equal(unique,34);
                assert.equal(new Set(items).size,34);
            } else seen.push(...items);
            if(group==='scenes') assert.deepEqual(items,['hardcuts','cutburst','dissolve','dipblack','spotlight']);
            const overflow=await q('tape-window').evaluate(d=>{
                const controls=d.querySelectorAll('#signal-filters button,#signal-grid button:not([hidden])');
                return [d,...controls].filter(el=>{
                    const r=el.getBoundingClientRect();
                    return r.left < -1 || r.right>innerWidth+1 || el.scrollWidth>el.clientWidth+1;
                }).map(el=>el.id || el.value);
            });
            assert.deepEqual(overflow,[],engine+' '+width+'px '+group);
            if(group==='scenes' && width===320 && shots){
                await q('signal-filters').evaluate(el=>el.scrollIntoView({block:'start'}));
                await page.screenshot({path:join(shots,engine+'-320-shelf.png')});
            }
        }
        assert.equal(new Set(seen).size,34);
        console.log('PASS',engine,width,'px',groups,'34 distinct thumbnails, no horizontal overflow');
    }
    const modules=()=>page.evaluate(()=>performance.getEntriesByType('resource')
        .map(e=>new URL(e.name).pathname.split('/').pop()).filter(f=>/^demo-.*\.js$/.test(f)));
    assert.deepEqual(await modules(),[]);
    await q('close-tapes').click();
    await q('tab-report').click();
    for(const [kind,seconds] of [['hardcuts',[0,1,3]],['cutburst',[0,1,2,3]]]){
        const source=readFileSync(join(__dirname,'../../lab/videobench/demo-'+kind+'-master.js'),'utf8');
        const match=/^export default '([A-Za-z0-9+/=]+)';\s*$/.exec(source);
        assert(match,'Invalid bundled master '+kind);
        const path=file(kind+'-master.mp4');
        writeFileSync(path,Buffer.from(match[1],'base64'),{flag:'wx'});
        await q('a').setInputFiles(path);
        await q('tab-report').click();
        await q('inspect-a').click();
        await q('stop').waitFor({state:'hidden',timeout:35000});
        console.log(engine,kind,'inspection',await q('status').textContent(),denied,workers);
        assert(await q('results').isVisible(),await q('status').textContent());
        assert(await q('eject-b').isDisabled());
        assert.match(await q('sampling-note').textContent(),/Independent inspection/);
        await q('tab-picture').click();
        await q('graphs-open').click();
        const choices=await q('graphs-scenes').locator('option').allTextContents();
        console.log(engine,kind,choices);
        assert.deepEqual(choices.slice(1),seconds.map((s,i)=>'Scene '+(i+1)+' · '+s.toFixed(6)+' s'));
        if(!await q('graphs-range').evaluate(el=>el.open)) await q('graphs-range').locator('summary').click();
        for(let i=1;i<=seconds.length;i++){
            await q('graphs-scenes').selectOption({index:i});
            await page.waitForFunction(label=>document.getElementById('graphs-position').getAttribute('aria-valuetext')?.includes(label),
                'A preview scene '+i+' of '+seconds.length);
        }
        await q('graphs-close').click();
        await q('clear').click();
        await q('results').waitFor({state:'hidden'});
    }
    for(const [button,suffix] of [['demo-encode','-master'],['demo-copy','']]){
        await page.reload();
        await configure(false);
        await q('show-signals').click();
        await q('signal-filters').locator('[value=scenes]').click();
        await q('signal-grid').locator('[value=hardcuts]').click();
        assert.equal(await q('demo-kind').inputValue(),'hardcuts');
        await q(button).click();
        await q('encoder-view').waitFor();
        const name='VideoBench-hardcuts'+suffix+'.mp4';
        assert((await q('encoder-source').textContent()).includes(name));
        assert.equal(await q('name-a').textContent(),name);
        assert(await q('eject-b').isDisabled());
        assert.deepEqual(await modules(),['demo-hardcuts'+suffix+'.js']);
        console.log('PASS',engine,button,name,'in A only');
        await q('encoder-close').click();
    }
    assert.deepEqual(denied,[]);
    assert.deepEqual(workers.filter(w=>/(^|\/)(quality-)?worker\.js/.test(w)),[]);
    console.log('PASS',engine,'single-deck scene choices, encoder source selection and local requests only');
},'empty');
