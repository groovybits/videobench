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
    // Exercise the same Blob download and line endings as the player, without
    // loading its media pipeline, a server, or unrelated application state.
    const download=file('bench.js').match(/function requestDownload\([\s\S]*?\nfunction saveRows\([\s\S]*?\n}/)[0];
    await page.addScriptTag({content:'function feedback() {}\n'+download});
    await page.evaluate(async()=>{
        const {mountGraphViewer,streamRates}=await import('./console.js');
        for (const tab of document.querySelectorAll('.selector button'))
            tab.onclick=()=>document.querySelectorAll('.selector button').forEach(t=>t.setAttribute('aria-selected',t===tab));
        const t=2500000, result={sequences:[[{timeUs:t}],[]],pairs:[],metadata:[{bytes:1250000,duration:5}]};
        streamRates(document.getElementById('rates'),result,{},new AbortController().signal);
        const points=(n,step,f)=>Array.from({length:n},(_,i)=>({timeUs:i*step,value:f(i)}));
        const visuals=[];
        window.sections=()=>{
            for (const side of [0,1]) {
                // Coverage 0.5–4.5 s inside a five-second file. B has a different cut.
                const track=points(21,250000,i=>25+i).slice(2,-2);
                track[side?12:8].cue='cut';
                track[4].cue='flash';
                result.sequences[side]=track;
                visuals.push({name:'Picture activity',unit:'%',pictureMetric:'activity',side,points:track});
            }
            viewer.track(t,t,false);
        };
        const viewer=mountGraphViewer({read:()=>result,stop(){},seekTime(){return false;},saveRows,
            traces:()=>[...visuals,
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
    assert.match(range,/1\.875000 s – 3\.125000 s/);
    assert.match(await el('review').innerText(),/Selected · 2\.500000 s – 5\.000000 s/);
    assert.equal(await el('min-label').innerText(),'Minimum (points)');
    assert.equal(await el('max-label').innerText(),'Maximum (points)');
    await el('end').click();
    assert(await el('export').isDisabled());
    assert.match(await el('csv-range').innerText(),/at least one measured value/);
    await el('position').fill('17');
    await el('end').click();
    await el('position').fill('10');
    await el('low').fill('94');
    await el('high').fill('92');
    assert(await el('export').isDisabled());
    await el('high').fill('96');
    await el('second').selectOption('A · Audio · Mono · RMS');
    const scope=await el('csv-range').innerText();
    assert.match(scope,/CSV · A · VMAF NEG \(points\) · Readings 11–18 · 8 rows · 5 measured · 3 blank/);
    assert.match(scope,/microseconds.*Zoom only changes the view/);
    assert.match(await el('review').innerText(),/Selected · 2\.500000 s – 4\.250000 s/);
    assert.match(await el('summary').innerText(),/5\/8 A readings · 2 outside/);
    assert(await el('view').evaluate(dialog=>dialog.scrollWidth<=dialog.clientWidth+1));
    if (process.env.GRAPH_WINDOW_SHOTS)
        await el('range').screenshot({path:join(process.env.GRAPH_WINDOW_SHOTS,'range-'+width+'.png')});
    async function saveRange(){
        const [file]=await Promise.all([page.waitForEvent('download'),el('export').click()]);
        assert.equal(file.suggestedFilename(),'VideoBench-A-vmaf-neg-range.csv');
        return readFileSync(await file.path(),'utf8');
    }
    const exported=await saveRange();
    assert.deepEqual(exported.split('\r\n'),[
        'deck,reading,time_us,value,bin_min,break_before,minimum_limit,maximum_limit,outside',
        'A,11,2500000,,,0,94,96,','A,12,2750000,,,1,94,96,','A,13,3000000,,,1,94,96,',
        'A,14,3250000,93,,1,94,96,1','A,15,3500000,94,,0,94,96,0','A,16,3750000,95,,0,94,96,0',
        'A,17,4000000,96,,0,94,96,0','A,18,4250000,97,,0,94,96,1',''
    ]);
    await el('out').click();
    assert.equal(await el('csv-range').innerText(),scope);
    assert.equal(await saveRange(),exported,'Zoom must leave the selected CSV byte-identical');
    await el('second').selectOption('');
    await el('in').click();
    await el('reset').click();
    await el('range').locator('summary').click();
    await open('audio');
    assert.equal(await el('min-label').textContent(),'Minimum (dBFS)');
    assert.match(await el('csv-range').textContent(),/41 rows · 41 measured · 0 blank/);
    assert.match(await stats(),/Window · 11\/11 readings/);
    assert.match(await el('position').getAttribute('aria-valuetext'),/2\.500000 s.*-30 dBFS/);
    await open('streams');
    assert.match(await stats(),/No sample times in view/);
    const label=await el('position').getAttribute('aria-valuetext');
    assert.match(label,/2\.500000 s · No reading/);
    const rate=await page.locator('#rates').textContent();
    console.log(width,'Interval cursor',label,'Rates',rate);
    assert.match(rate,/2\.00 Mb\/s.*Average over each complete input/);
    // Four samples on the Streams trace clamp the shared zoom from 4× to 2×.
    await open('vmaf');
    assert.equal(await stats(),half);
    await el('in').click();
    assert.equal(await stats(),empty);
    await el('fit').click();
    assert.equal(await stats(),full);
    await el('close').click();
    await page.waitForFunction(()=>!document.querySelector('#graphs-plots canvas'));
    await page.evaluate(()=>window.sections());
    await open('audio');
    const plot=page.locator('.gx-frame canvas').first();
    const count=async()=>el('scenes').locator('option').count();
    assert.equal(await count(),3,'Entire trace, two scenes, no split on flash');
    assert.match(await el('position').getAttribute('aria-valuetext'),/A preview scene 2 of 2/);
    assert.equal(await plot.getAttribute('aria-valuetext'),await el('position').getAttribute('aria-valuetext'));
    const band=()=>plot.evaluate(canvas=>{
        const scale=canvas.width/canvas.clientWidth;
        const left=canvas.clientWidth>485?74:56;
        const sample=x=>Array.from(canvas.getContext('2d').getImageData(
            Math.round((left+(canvas.clientWidth-left-12)*x)*scale),3*scale,1,1).data);
        return [.05,.2,.4,.6,.8,.95].map(sample);
    });
    const colors=await band();
    assert.deepEqual(colors[0],colors[5]);
    assert.equal(colors[0][3],0,'No scene outside the preview');
    assert.deepEqual(colors[1],colors[2],'Flash stays inside one scene');
    assert.notDeepEqual(colors[1],colors[3]);
    assert.deepEqual(colors[3],colors[4]);
    assert.equal(colors[1][3],255);
    assert.equal(colors[3][3],255);
    await el('in').click();
    assert.deepEqual(await band(),[colors[1],colors[1],colors[1],colors[3],colors[3],colors[3]]);
    await el('fit').click();
    await el('metric').selectOption({index:1});
    assert.match(await plot.getAttribute('aria-valuetext'),/B preview scene 1 of 2/);
    assert.equal(await count(),3);
    console.log('PASS',width,'preview scene boundaries, flash, zoom and independent A/B clocks');
    assert.deepEqual(errors,[]);
    await page.close();
}
(async()=>{
    const browser=await chromium.launch({executablePath:process.env.CHROME_PATH,
        args:['--disable-background-networking','--host-resolver-rules=MAP * ~NOTFOUND']});
    try {
        console.log('Chrome',browser.version());
        for (const width of [1200,390,320]) await check(browser,width);
    } finally {await browser.close();}
})().catch(error=>{console.error(error);process.exitCode=1;});
