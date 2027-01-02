// SPDX-License-Identifier: LGPL-2.1-or-later
// Exercise only the advanced form and its browser database. No files, server or encoder.
'use strict';
const assert=require('node:assert/strict');
const fs=require('node:fs');
const path=require('node:path');
const {chromium,webkit}=require('playwright');
const read=file=>fs.readFileSync(path.join(__dirname,'../../lab/videobench',file),'utf8');
const bench=read('bench.js'), store=read('result-store.js');
function section(start,end,from=0) {
    const a=bench.indexOf(start,from), b=bench.indexOf(end,a);
    assert(a>=0 && b>a,start);
    return bench.slice(a,b);
}
const source=[
    section('function validSize(', 'function samePixels('),
    section('function deliveryArgs(', '// END DELIVERY ARGS'),
    section('function deliveryQuickCopy(', '// The Mac saves the delivery'),
    section('function deliveryToBReason(', 'function unpack('),
    section('function mountBroadcastEncoder(', '// Settings export is separate'),
    section("const node=(tag,cls='',text='')=>","const source=button('');",bench.indexOf('function mountEncoderEditor('))
].join('\n');
const samples=[
    {name:'Field HLS',preset:2,values:{size:'custom',width:'1152',height:'648',bitrate:'5310',segment:'3',
        gop:'72',audioRate:'160',audioIndex:'1',color:'bt2020-pq',trimStart:'1.125'}},
    {name:'Studio TS',preset:15,values:{size:'1280x720',bitrate:'6340',gop:'48',audioRate:'224',audioIndex:'2',color:'bt709',
        service:'17',videoPid:'741',audioPid:'742',pmtPid:'751'}}
];
async function test() {
    const engine=process.env.VIDEOBENCH_WEBKIT?webkit:chromium;
    const base='https://presets.invalid/', unexpected=[], errors=[];
    // Only the generated directory is ever reopened or removed.
    const profile=fs.mkdtempSync(path.join(require('node:os').tmpdir(),'vb-presets-'));
    let context;
    async function launch() {
        // WebKit blocks even intercepted navigation in simulated outage mode.
        // Fulfill only the two in-memory assets and abort every other request.
        context=await engine.launchPersistentContext(profile,{
            ...(engine===webkit?{}:{executablePath:process.env.CHROME_PATH,
                args:['--disable-background-networking','--disable-component-update','--host-resolver-rules=MAP * ~NOTFOUND']}),
            offline:engine!==webkit,serviceWorkers:'block',acceptDownloads:false
        });
        context.setDefaultTimeout(5000);
        await context.route('**/*',route=>{
            const url=route.request().url();
            if (url===base) return route.fulfill({contentType:'text/html',
                headers:{'Content-Security-Policy':"default-src 'none'; script-src 'self' 'unsafe-inline'; style-src 'unsafe-inline'; base-uri 'none'; form-action 'none'"},body:
                '<!doctype html><main id="encoder-view"><details id="delivery-options" open><summary>Advanced</summary><section id="delivery-panel"></section></details><div id="out"></div></main>'});
            if (url===base+'result-store.js') return route.fulfill({contentType:'application/javascript',body:store});
            unexpected.push(url);
            return route.abort();
        });
    }
    try {
        await launch();
        console.log(engine.name(),context.browser()?.version());
        async function mount(width) {
            const page=await context.newPage();
            await page.setViewportSize({width,height:844});
            page.on('pageerror',e=>errors.push(e.message));
            await page.goto(base);
            await page.addStyleTag({content:read('console.css')});
            await page.evaluate(async()=>{ window.deliveryPresetStorage=(await import('./result-store.js')).deliveryPresetStorage; });
            await page.addScriptTag({content:source+`
                const unloadingPlayer=false;
                const files={},savedB=null,localFiles={},desktop=null,fromURL={},recordings={},deviceTakes=new WeakSet();
                const isTransportPreview=()=>false,deckFormat={video:()=>null},q=id=>document.getElementById(id);
                window.jobs=0;
                const form=mountBroadcastEncoder({node,button,field,select,number,container:q('delivery-panel'),output:q('out'),
                    getSource:()=>false,done:node('p'),guideTarget:node('p'),showPlan:()=>{},checkPlan:()=>null,
                    run:()=>{window.jobs++;throw Error('Unexpected job')},refresh:()=>form.sync()});
                window.edit=({preset,values})=>{
                    const menu=q('delivery-preset');
                    if(preset!==undefined){menu.selectedIndex=preset;menu.dispatchEvent(new Event('change'))}
                    for(const [k,v] of Object.entries(values)) {
                        const input=q('out-'+k);
                        input.value=v; input.dispatchEvent(new Event('input',{bubbles:true}));
                        if(input.value!==v) throw Error(k+' lost');
                    }
                };
                window.state=()=>({preset:q('delivery-preset').selectedIndex,command:q('delivery-command').value,
                    fields:[...document.querySelectorAll('.delivery-fields input,.delivery-fields select')]
                        .filter(el=>!el.closest('details').hidden && !el.parentElement.hidden).map(el=>[el.id,el.value])});
            `});
            assert.deepEqual(errors,[]);
            const panel=page.locator('#delivery-presets'), status=panel.getByRole('status');
            const button=name=>panel.getByRole('button',{name,exact:true});
            const label=panel.getByLabel('New preset name'), saved=panel.getByLabel('Saved presets');
            const wait=re=>status.filter({hasText:re}).waitFor();
            await panel.locator('summary').click();
            await wait(/No saved presets|Choose a preset/);
            assert(await panel.evaluate(el=>el.scrollWidth<=el.clientWidth+1),'Preset controls overflow');
            console.log('PASS',width,'px, local controls fit');
            return {page,button,label,saved,wait};
        }
        const first=await mount(1200), expected=[];
        await first.page.locator('#delivery-external > summary').click();
        const placement=first.page.locator('#out-keyPlacement');
        const command=first.page.locator('#delivery-command');
        await first.page.evaluate(()=>edit({preset:12,values:{gop:'25'}}));
        await first.page.locator('#delivery-external-coding > summary').click();
        assert.equal(await placement.inputValue(),'target');
        assert.doesNotMatch(await command.inputValue(),/force_key_frames/);
        await placement.selectOption('force');
        const interval=await command.inputValue();
        assert(interval.includes("-force_key_frames:v 'expr:gte(n,n_forced*25)'"));
        const note=first.page.locator('#delivery-key-help');
        assert.match(await note.innerText(),/every 25 frames from frame 0.*GOPs may remain open/);
        await first.page.locator('#out-gop').fill('24');
        assert.match(await note.innerText(),/every 24 frames/);
        assert((await command.inputValue()).includes('expr:gte(n,n_forced*24)'));
        await first.page.locator('#out-gop').fill('25');
        await first.label.fill('Interval');
        await first.button('Save preset').click();
        await first.wait(/Saved .*Interval/);
        await first.page.evaluate(()=>edit({values:{codec:'h264'}}));
        assert(await placement.isHidden());
        assert.doesNotMatch(await command.inputValue(),/force_key_frames/);
        await first.saved.selectOption('Interval');
        await first.button('Load preset').click();
        await first.wait(/Loaded .*Interval/);
        assert.equal(await placement.inputValue(),'force');
        assert.equal(await command.inputValue(),interval);
        first.page.once('dialog',d=>d.accept());
        await first.button('Remove preset').click();
        await first.wait(/Removed/);
        await first.page.evaluate(()=>edit({preset:12,values:{}}));
        assert.equal(await placement.inputValue(),'target');
        console.log('PASS MPEG-2 TS forced key interval, save, recall and preset reset');
        for (const sample of samples) {
            await first.page.evaluate(x=>edit(x),sample);
            if (sample.preset===15) await first.page.locator('#delivery-ts-review').check();
            expected.push(await first.page.evaluate(()=>state()));
            await first.label.fill(sample.name);
            await first.button('Save preset').click();
            await first.wait(new RegExp('Saved .*'+sample.name));
        }
        await first.page.evaluate(()=>{
            const cmd=document.getElementById('delivery-command');
            cmd.value='expert command must stay private';
            cmd.dispatchEvent(new Event('input'));
        });
        assert(await first.button('Save preset').isDisabled());
        await first.page.evaluate(()=>edit({values:{bitrate:'6430'}}));
        await first.label.fill(samples[0].name);
        await first.button('Save preset').click();
        await first.wait(/already saved/);
        await first.label.fill('https://fixture.invalid/test.mov');
        await first.button('Save preset').click();
        await first.wait(/Start with a letter/);
        await first.page.evaluate(()=>edit({values:{audioPid:'741'}}));
        assert(await first.button('Save preset').isDisabled());
        assert.equal(await first.page.locator('#delivery-command').inputValue(),'');
        assert.equal(await first.page.evaluate(()=>jobs),0);
        // A failed write must not evict either previously committed plan.
        await first.page.evaluate(()=>{
            edit({values:{audioPid:'742'}});
            const original=IDBObjectStore.prototype.add;
            IDBObjectStore.prototype.add=function(...args) {
                if(this.transaction.db.name==='ensomnia-delivery-presets') throw new DOMException('Full','QuotaExceededError');
                return original.apply(this,args);
            };
        });
        await first.label.fill('Temporary');
        await first.button('Save preset').click();
        await first.wait(/Check browser storage/);
        console.log('PASS simulated quota error reported');
        await context.close();
        await launch();
        console.log('Reopened the temporary profile after browser restart');
        console.log('PASS two saves on an empty deck, duplicate name and location rejected, invalid PID cannot save');
        const {page,button,saved,wait}=await mount(390);
        await page.locator('#delivery-remember').uncheck();
        assert.equal(await saved.locator('option').count(),2);
        for (const i of [1,0]) {
            const {name}=samples[i];
            await saved.selectOption(name);
            await button('Load preset').click();
            await wait(new RegExp('Loaded .*'+name));
            assert.deepEqual(await page.evaluate(()=>state()),expected[i]);
            const plan=await page.evaluate(name=>deliveryPresetStorage('load',name),name);
            assert.deepEqual(Object.keys(plan).sort(),['preset','reviewTS','values','version']);
            assert.equal(plan.reviewTS,i===1);
            // Presets store the track number. A language label belongs to a particular file.
            const {audioIndex,color}=samples[i].values;
            assert.equal(plan.values.audioIndex,audioIndex);
            assert.equal(plan.values.color,color);
            const command=await page.locator('#delivery-command').inputValue();
            assert(command.includes('-map 0:a:'+audioIndex+' '),command);
            const transfer=color==='bt2020-pq'?'smpte2084':'bt709';
            assert(command.includes('color_trc='+transfer+':'),command);
            assert.equal(await page.locator('#delivery-remember').isChecked(),false);
            assert.doesNotMatch(JSON.stringify(plan),/ffmpeg|\.mov|https:|file:|blob:|path|filename/i);
            console.log('PASS',name,Object.keys(plan.values).length,'settings and command reopened exactly');
        }
        // An edit made after the load request must win the race.
        await saved.selectOption('Studio TS');
        const delayLoad=()=>page.evaluate(()=>{
            const original=deliveryPresetStorage;
            window.deliveryPresetStorage=(...args)=>new Promise(resolve=>{
                window.finishRead=()=>{window.deliveryPresetStorage=original; resolve(original(...args));};
            });
        });
        await delayLoad();
        await button('Load preset').click();
        await page.evaluate(()=>{edit({values:{bitrate:'6850'}}); finishRead();});
        await wait(/editor changed/);
        assert.equal(await page.locator('#out-bitrate').inputValue(),'6850');
        console.log('PASS a newer edit takes priority over a pending load');
        const baseline=await page.evaluate(()=>state());
        // A quick profile can close Advanced while My presets stays open.
        await delayLoad();
        await button('Load preset').click();
        await page.evaluate(()=>{document.getElementById('delivery-options').open=false; finishRead();});
        await page.waitForFunction(()=>!document.querySelector('#delivery-presets select').disabled);
        await page.evaluate(()=>{document.getElementById('delivery-options').open=true;});
        await wait(/editor changed/);
        assert.deepEqual(await page.evaluate(()=>state()),baseline);
        console.log('PASS closing Advanced cancels a pending preset load');
        const validTS=await page.evaluate(()=>deliveryPresetStorage('load','Studio TS'));
        for (const corruption of ['wrongVersion','missingField','duplicatePid','invalidTrack','invalidColor','extraField','missingRecord']) {
            await page.evaluate(async corruption=>{
                const key='Studio TS', data=await deliveryPresetStorage('load','Studio TS');
                if (corruption==='wrongVersion') data.version=42;
                if (corruption==='missingField') delete data.values.gop;
                if (corruption==='duplicatePid') data.values.audioPid=data.values.videoPid;
                if (corruption==='invalidTrack') data.values.audioIndex='256';
                if (corruption==='invalidColor') data.values.color='unsupported';
                if (corruption==='extraField') data.values.unknown='1';
                const db=await new Promise((ok,fail)=>{
                    const req=indexedDB.open('ensomnia-delivery-presets');
                    req.onsuccess=()=>ok(req.result); req.onerror=()=>fail(req.error);
                });
                const write=value=>new Promise((ok,fail)=>{
                    const tx=db.transaction('results','readwrite'), store=tx.objectStore('results');
                    if (value) store.put(value,key); else store.delete(key);
                    tx.oncomplete=()=>ok(); tx.onabort=()=>fail(tx.error);
                });
                await write(corruption==='missingRecord'?null:data);
                db.close();
            },corruption);
            await saved.selectOption('Studio TS');
            await button('Load preset').click();
            await wait(/unavailable or incompatible/);
            assert.deepEqual(await page.evaluate(()=>state()),baseline);
            await page.evaluate(async plan=>{
                await deliveryPresetStorage('remove','Studio TS');
                await deliveryPresetStorage('save','Studio TS',plan);
            },validTS);
            console.log('PASS rejected',corruption,'without changing current plan');
        }
        await saved.selectOption('Field HLS');
        page.once('dialog',d=>d.accept());
        await button('Remove preset').click();
        await wait(/Removed/);
        assert.equal(await saved.locator('option').count(),1);
        assert.equal(await saved.inputValue(),'Studio TS');
        assert.deepEqual(await page.evaluate(()=>deliveryPresetStorage('list')),['Studio TS']);
        assert.deepEqual(await page.evaluate(()=>deliveryPresetStorage('load','Studio TS')),validTS);
        assert.deepEqual(await page.evaluate(()=>state()),baseline);
        assert.equal(await page.evaluate(()=>jobs),0);
        const limited=await page.evaluate(async plan=>{
            for(let i=0;i<31;i++) await deliveryPresetStorage('save','Generated '+i,plan);
            let full=false;
            try { await deliveryPresetStorage('save','One more',plan); }
            catch(err) {full=err instanceof RangeError;}
            const names=await deliveryPresetStorage('list');
            return {full,count:names.length,intact:names.includes('Studio TS')};
        },validTS);
        assert.deepEqual(limited,{full:true,count:32,intact:true});
        console.log('PASS 32-item limit without eviction');
        assert.deepEqual(errors,[]);
        assert.deepEqual(unexpected,[]);
        console.log('PASS removal, zero jobs and zero unexpected requests');
    } finally {
        await context?.close();
        fs.rmSync(profile,{recursive:true,force:true});
    }
}
test().catch(err=>{console.error(err);process.exitCode=1;});
