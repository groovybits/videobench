// SPDX-License-Identifier: LGPL-2.1-or-later
// Offline graph dialog with scalar samples only. No player or media files.
const assert=require('node:assert/strict');
const {readFileSync}=require('node:fs');
const {join}=require('node:path');
const {chromium}=require('playwright');

async function check(browser,width) {
    const file=name=>readFileSync(join(__dirname,'../../lab/videobench',name),'utf8');
    const dialog=file('index.html').match(/<dialog id="graphs-view"[\s\S]*?<\/dialog>/)[0];
    const page=await browser.newPage({offline:true,viewport:{width,height:900}});
    const errors=[];
    page.on('pageerror',e=>errors.push(e.message));
    await page.route('**/*',route=>{
        const path=new URL(route.request().url()).pathname.slice(1);
        if (!path) return route.fulfill({contentType:'text/html',body:`<!doctype html>
            <meta charset="utf-8"><meta name="viewport" content="width=device-width">
            <style>${file('console.css')}</style>
            <div class="selector"><button id="tab-audio" aria-selected="true">Audio</button>
            <button id="tab-streams">Streams</button></div>
            <button id="graphs-open">Graphs</button>${dialog}`});
        // The graph dialog never needs a decoder or the preview engine.
        if (path==='preview.js') return route.fulfill({contentType:'text/javascript',
            body:'export function previewSeries(){throw Error("Unexpected preview")}'});
        if (['console.js','audio-meter.js','sync.js','cadence.js'].includes(path))
            return route.fulfill({contentType:'text/javascript',body:file(path)});
        return route.abort();
    });
    await page.goto('https://graphs.invalid/');
    await page.evaluate(async()=>{
        const {mountGraphViewer}=await import('./console.js');
        for (const tab of document.querySelectorAll('.selector button'))
            tab.onclick=()=>document.querySelectorAll('.selector button').forEach(t=>t.setAttribute('aria-selected',t===tab));
        const times=[0,40000,80000], bins=Array.from({length:10},(_,i)=>5000+i*10000);
        const points=ts=>ts.map((timeUs,i)=>({timeUs,value:i}));
        const result={sequences:[points(times),[]],pairs:[]};
        window.seeks=[];
        window.viewer=mountGraphViewer({read:()=>result,stop(){},
            traces:()=>['Audio · Mono · Waveform','Audio · Mono · RMS','Sample intervals'].map((name,i)=>
                ({side:0,name,points:points(i===2?times.slice(1):bins)})),
            seekTime(side,t){
                seeks.push([side,t]);
                if (t>times.at(-1)) return false;
                viewer.track(Math.round(t/40000)*40000,null,false);
                return true;
            }});
        viewer.track(0,null,false);
    });
    const el=id=>page.locator('#graphs-'+id);
    const open=()=>el('open').click();
    async function close(){
        await el('close').click();
        await page.waitForFunction(()=>!document.querySelector('#graphs-plots canvas'));
    }
    async function reading(label,index,time) {
        const position=await el('position').inputValue(),text=await el('position').getAttribute('aria-valuetext');
        console.log(width,label,position,text);
        assert.equal(position,String(index),label);
        assert.ok(text.startsWith(time),text);
        assert.equal(await el('plots').locator('canvas').getAttribute('aria-valuenow'),position);
    }
    await open();
    await el('position').fill('6');
    await el('in').click();
    await reading('zoom',6,'0.065000 s');
    assert.match(await el('clock').textContent(),/A 0.080000 s/);
    await el('metric').selectOption('A · Audio · Mono · RMS');
    await reading('RMS',6,'0.065000 s');
    assert.match(await el('help').textContent(),/nearest available preview/);
    await close();
    await page.click('#tab-streams');
    await open();
    await reading('streams',1,'Nearest · 0.080000 s');
    await close();
    await page.click('#tab-audio');
    await open();
    await reading('back to audio',6,'0.065000 s');
    await el('fit').click();
    await reading('fit',6,'0.065000 s');
    assert.deepEqual(await page.evaluate(()=>seeks),[[0,65000]]);
    await el('plots').locator('canvas').press('End');
    await el('metric').selectOption('A · Audio · Mono · RMS');
    await reading('outside preview',9,'0.095000 s');
    assert.match(await el('help').textContent(),/Outside the preview/);
    await close();
    await open();
    await reading('reopen outside',9,'0.095000 s');
    await close();
    await page.evaluate(()=>viewer.track(40000,null,false));
    await open();
    await reading('player moved',3,'Nearest · 0.035000 s');
    await el('position').fill('6');
    await close();
    await page.evaluate(()=>{viewer.clear();viewer.track(0,null,false);});
    await open();
    await reading('reset',0,'0.000000 s · No reading');
    assert.deepEqual(errors,[]);
    await page.close();
}
(async()=>{
    const browser=await chromium.launch({executablePath:process.env.CHROME_PATH,
        args:['--disable-background-networking','--host-resolver-rules=MAP * ~NOTFOUND']});
    try {
        console.log('Chromium',browser.version());
        for (const width of [1200,390]) await check(browser,width);
    } finally { await browser.close(); }
})().catch(error=>{console.error(error);process.exitCode=1;});
