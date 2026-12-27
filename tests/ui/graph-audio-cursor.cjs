// SPDX-License-Identifier: LGPL-2.1-or-later
// Real graph dialog, synthetic audio bins and independent preview clocks only.
const assert=require('node:assert/strict');
const {readFileSync}=require('node:fs');
const {join}=require('node:path');
const {chromium,webkit}=require('playwright');
const file=name=>readFileSync(join(__dirname,'../../lab/videobench',name),'utf8');

async function check(browser,width) {
    const page=await browser.newPage({offline:true,viewport:{width,height:900}});
    const errors=[];
    page.on('pageerror',e=>errors.push(e.message));
    const dialog=file('index.html').match(/<dialog id="graphs-view"[\s\S]*?<\/dialog>/)[0];
    await page.setContent(`<!doctype html><meta charset="utf-8"><style>${file('console.css')}</style>
        <div class="selector"><button id="tab-audio" aria-selected="true">Audio</button></div>
        <button id="graphs-open">Graphs</button>${dialog}`);
    // Only the graph controls are mounted. Omit unrelated instruments and their imports.
    const source=file('console.js').replace(/^import .+;$/gm,'').replace(/^export \{readout\};$/m,'');
    await page.addScriptTag({content:"'use strict';\n"+source.replace(/^export /gm,'')});
    await page.evaluate(()=>{
        const ticks=()=>[0,40000,80000,120000,160000].map(timeUs=>({timeUs}));
        const data=()=>({sequences:[ticks(),ticks()],pairs:[]});
        let result=data();
        window.seeks=[];
        window.viewer=mountGraphViewer({
            read:()=>result,stop(){},
            traces:()=>[0,1].flatMap(side=>['Waveform','RMS'].map(kind=>({
                side,name:'Audio · Mono · '+kind,
                points:Array.from({length:18},(_,i)=>({timeUs:5000+i*10000,value:i/32,
                    min:kind==='Waveform'?-i/32:undefined}))
            }))).concat({side:0,name:'Sample intervals',points:ticks().slice(1,3).map((p,i)=>({...p,value:i}))}),
            seekTime(side,t){
                seeks.push([side,t]);
                if(t>160000)return false;
                const tick=40000*Math.round(t/40000);
                viewer.track(side?null:tick,side?tick:null,false);
                return true;
            }
        });
        window.replaceSource=()=>{viewer.clear();result=data();viewer.track(0,null,false);};
        viewer.track(0,null,false);
    });
    const metric=page.locator('#graphs-metric'), slider=page.locator('#graphs-position');
    const choose=(side,kind='RMS')=>metric.selectOption(side+' · Audio · Mono · '+kind);
    const reading=()=>slider.getAttribute('aria-valuetext');
    const open=()=>page.click('#graphs-open');
    await open();
    const times=[];
    for (const i of [5,9,13,17]) {
        await choose('A','Waveform');
        await slider.fill(String(i));
        await choose('A');
        const expected=await reading();
        assert.ok(expected.startsWith(((5+10*i)/1000).toFixed(6)+' s'),expected);
        await choose('B');
        assert.match(await reading(),/^— · No reading/);
        await choose('A');
        times.push([expected,await reading()]);
    }
    console.log(width,'A before and after viewing B',times);
    assert.deepEqual(await page.evaluate(()=>seeks),[55000,95000,135000,175000].map(t=>[0,t]));
    assert.deepEqual(times.map(t=>t[1]),times.map(t=>t[0]));
    await choose('B');
    await slider.fill('9');
    await choose('A');
    assert.match(await reading(),/^— · No reading/);
    await choose('B');
    assert.match(await reading(),/^0\.095000 s/);
    await choose('A');
    await page.click('#graphs-close');
    await page.waitForFunction(()=>!document.querySelector('#graphs-plots canvas'));
    await page.evaluate(()=>viewer.track(null,40000,false));
    await open();
    await choose('B');
    assert.match(await reading(),/^Nearest · 0\.035000 s/);
    await choose('A');
    await slider.fill('13');
    await choose('B');
    await page.evaluate(()=>replaceSource());
    await page.waitForFunction(()=>!document.querySelector('#graphs-plots canvas'));
    await open();
    await choose('A');
    assert.match(await reading(),/^0\.000000 s · No reading/);
    await slider.fill('6');
    await page.click('#graphs-in');
    await metric.selectOption('A · Sample intervals');
    assert.match(await reading(),/^Nearest · 0\.080000 s/);
    await choose('A');
    assert.match(await reading(),/^0\.065000 s/);
    assert.deepEqual(errors,[]);
    console.log(width,'PASS independent deck selection, player seek, source replacement and short chart');
    await page.close();
}
(async()=>{
    const safari=process.env.VIDEOBENCH_WEBKIT==='1';
    const browser=await (safari?webkit:chromium).launch(safari?{}:{
        executablePath:process.env.CHROME_PATH,
        args:['--disable-background-networking','--host-resolver-rules=MAP * ~NOTFOUND']
    });
    try {
        console.log(browser.browserType().name(),browser.version());
        for (const width of [1200,390]) await check(browser,width);
    } finally {await browser.close();}
})().catch(error=>{console.error(error);process.exitCode=1;});
