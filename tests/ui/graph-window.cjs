// SPDX-License-Identifier: LGPL-2.1-or-later
// Scalar chart fixture. No media, scoring, server or player.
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
            <style>${file('bench.css').split('body:before')[0]}${file('console.css')}</style>
            <div class="selector"><button id="tab-vmaf" aria-selected="true">Quality</button>
            <button id="tab-audio">Audio</button><button id="tab-streams">Streams</button></div>
            <button id="graphs-open">Graphs</button><div id="rates"></div>${dialog}`});
        if (path==='preview.js') return route.fulfill({contentType:'text/javascript',
            body:'export function previewSeries(){throw Error("Unexpected preview")}'});
        if (path==='console.js') return route.fulfill({contentType:'text/javascript',body:file(path)+'\nexport {streamRates};'});
        if (['audio-meter.js','sync.js','cadence.js'].includes(path))
            return route.fulfill({contentType:'text/javascript',body:file(path)});
        return route.abort();
    });
    await page.goto('https://window.invalid/');
    await page.evaluate(async()=>{
        const {mountGraphViewer,streamRates}=await import('./console.js');
        for (const tab of document.querySelectorAll('.selector button'))
            tab.onclick=()=>document.querySelectorAll('.selector button').forEach(t=>t.setAttribute('aria-selected',t===tab));
        const t=2500000, result={sequences:[[{timeUs:t}],[]],pairs:[],metadata:[{bytes:1250000,duration:5}]};
        streamRates(document.getElementById('rates'),result,{},new AbortController().signal);
        const points=(n,step,f)=>Array.from({length:n},(_,i)=>({timeUs:i*step,value:f(i)}));
        const viewer=mountGraphViewer({read:()=>result,stop(){},seekTime(){throw Error('Unexpected seek');},
            traces:()=>[
                {name:'VMAF NEG',unit:'points',quality:true,side:0,points:points(21,250000,i=>i>=8 && i<=12?null:80+i)},
                {name:'Audio · Mono · RMS',unit:'dBFS',side:0,points:points(41,125000,i=>-40+i/2)},
                {name:'Sample intervals',unit:'ms',side:0,points:[0,1,4,5].map(t=>({timeUs:t*1e6,value:40}))}
            ]});
        viewer.track(t,null,false);
        // Record the vertical tick labels drawn by the production canvas.
        const fillText=CanvasRenderingContext2D.prototype.fillText;
        window.ticks=[];
        CanvasRenderingContext2D.prototype.fillText=function(text,...args){
            if (this.canvas.closest('#graphs-plots') && /^[-.0-9]+$/.test(text)) ticks.push(text);
            return fillText.call(this,text,...args);
        };
    });
    const el=id=>page.locator('#graphs-'+id);
    async function open(tab){
        if (await el('view').isVisible()) {
            await el('close').click();
            await page.waitForFunction(()=>!document.querySelector('#graphs-plots canvas'));
        }
        await page.click('#tab-'+tab);
        await el('open').click();
        assert.match(await el('clock').textContent(),/A 2.500000 s/);
    }
    async function stats(){
        const text=await page.locator('.gx-stats').innerText();
        console.log(width,await el('metric').inputValue(),text);
        return text;
    }
    await open('vmaf');
    const full=await stats();
    assert.match(full,/Trace · 16\/21.*points/);
    await el('in').click();
    const half=await stats();
    await page.evaluate(()=>ticks.length=0);
    await el('in').click();
    const empty=await stats();
    if (process.env.GRAPH_WINDOW_SHOTS)
        await el('view').screenshot({path:join(process.env.GRAPH_WINDOW_SHOTS,'window-'+width+'.png')});
    const ticks=await page.evaluate(()=>window.ticks);
    console.log(width,'Ticks over missing readings',ticks);
    assert.match(empty,/Window · 0\/5 readings/);
    assert.match(empty,/Trace · 16\/21.*points/);
    assert.deepEqual(ticks,[]);
    assert.match(half,/Window · 6\/11 readings/);
    await el('range').locator('summary').click();
    await el('start').click();
    const range=await stats();
    assert.match(range,/Window · 0\/5 readings/);
    assert.match(range,/Range · 8\/11/);
    await el('reset').click();
    await el('range').locator('summary').click();
    await open('audio');
    assert.match(await stats(),/Window · 11\/11 readings/);
    assert.match(await el('position').getAttribute('aria-valuetext'),/2\.500000 s.*-30 dBFS/);
    await open('streams');
    assert.match(await stats(),/No sample times in view/);
    const label=await el('position').getAttribute('aria-valuetext');
    assert.match(label,/2\.500000 s · No reading/);
    const rate=await page.locator('#rates').textContent();
    console.log(width,'Interval cursor',label,'Rates',rate);
    assert.match(rate,/2\.00 Mb\/s.*Average over each complete input/);
    await open('vmaf');
    assert.equal(await stats(),empty);
    await el('fit').click();
    assert.equal(await stats(),full);
    assert.deepEqual(errors,[]);
    await page.close();
}
(async()=>{
    const browser=await chromium.launch({executablePath:process.env.CHROME_PATH,
        args:['--disable-background-networking','--host-resolver-rules=MAP * ~NOTFOUND']});
    try {
        console.log('Chrome',browser.version());
        for (const width of [1200,390]) await check(browser,width);
    } finally {await browser.close();}
})().catch(error=>{console.error(error);process.exitCode=1;});
