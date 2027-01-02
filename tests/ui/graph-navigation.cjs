// SPDX-License-Identifier: LGPL-2.1-or-later
// Offline graph dialog checks and generated player checks.
const assert=require('node:assert/strict');
const {execFileSync}=require('node:child_process');
const {readFileSync,mkdtempSync,rmSync}=require('node:fs');
const {join}=require('node:path');
const {tmpdir}=require('node:os');

function generateSoloClip(path) {
    execFileSync('ffmpeg',['-nostdin','-loglevel','error','-n',
        '-f','lavfi','-i','testsrc2=size=160x96:rate=10:duration=1.2',
        '-vf','select=not(eq(n\\,5))','-fps_mode','vfr','-an',
        '-c:v','libx264','-threads','1',path]);
}

async function checkSoloFixture() {
    const dir=mkdtempSync(join(tmpdir(),'videobench-graph-'));
    try {
        const path=join(dir,'single-b.mp4');
        generateSoloClip(path);
        const frames=JSON.parse(execFileSync('ffprobe',['-v','error','-select_streams','v:0',
            '-show_entries','frame=best_effort_timestamp_time','-of','json',path])).frames;
        const b=frames.map(frame=>({timeUs:Math.round(Number(frame.best_effort_timestamp_time)*1e6)}));
        assert.deepEqual(b.map(s=>s.timeUs),[0,1,2,3,4,6,7,8,9,10,11].map(n=>n*100000));
        const {cadenceReport,cadenceRows}=await import('../../lab/videobench/cadence.js');
        const source={sequences:[[],b],pairs:[],side:1};
        const report=cadenceReport(source);
        assert.equal(report.ranges.length,0);
        assert.equal(report.clocks[1].outliers,1);
        const rows=cadenceRows(report,source).slice(1).map(row=>row.split(','));
        assert.deepEqual(rows.map(row=>row.slice(0,11)),b.map(({timeUs},i)=>
            ['','solo','','','','','','',String(i+1),String(timeUs),i?String(timeUs-b[i-1].timeUs):'']));
        console.log('PASS generated Deck B clock, irregular interval and independent cadence CSV');
    } finally {
        rmSync(dir,{recursive:true,force:true});
    }
}

function checkSoloPlayer() {
    return require('./browser.cjs')(async ({p,click,text,done,fixture,requests})=>{
        const q=id=>p.locator('#'+id);
        const clip=fixture('single-b.mp4');
        generateSoloClip(clip);
        await q('b').setInputFiles(clip);
        // Default single-deck analysis starts after loading the clip.
        await q('results').waitFor({timeout:16000});
        assert(await q('inspect-b').isHidden());
        await done();
        const timeline=q('timeline');
        assert.equal(await timeline.getAttribute('aria-label'),'Deck B sample');
        assert.match(await text('details'),/No comparative score/);
        await click('tab-cadence');
        const cadence=q('cadence-panel'), cursor=cadence.locator('.cd-slider');
        assert.equal(await cadence.locator('.cd-clock.cd-a').count(),0);
        assert.equal(await cadence.locator('.cd-clock.cd-b').count(),1);
        assert(await cadence.locator('.cd-nav').isHidden());
        assert(Number(await cursor.getAttribute('max'))>=3);
        await cursor.press('Home');
        await p.keyboard.press('ArrowRight');
        await p.keyboard.press('ArrowRight');
        assert.equal(await timeline.inputValue(),'3');
        assert.equal(await q('graphs-view').isVisible(),false);
        const opener=q('graphs-open');
        await opener.press('Enter');
        assert.deepEqual(await p.locator('dialog[open]').evaluateAll(dialogs=>dialogs.map(dialog=>dialog.id)),['graphs-view']);
        const metrics=await q('graphs-metric').locator('option').allTextContents();
        assert(metrics.length>0 && metrics.every(label=>label.startsWith('B · ')),metrics.join(', '));
        await q('graphs-metric').selectOption('B · Mean luma');
        assert.equal(await q('graphs-position').inputValue(),'2');
        await q('graphs-plots').locator('canvas').press('ArrowRight');
        assert.equal(await timeline.inputValue(),'4');
        assert.equal(await cursor.inputValue(),'3');
        const sampleTime=(await cursor.getAttribute('aria-valuetext')).match(/\d+\.\d{6} s/)[0];
        assert.match(await text('graphs-clock'),/^A —\s+B /);
        assert.equal((await text('graphs-clock')).match(/\d+\.\d{6} s/)[0],sampleTime);
        assert.equal(await text('graphs-picture'),'Preview · B');
        assert.equal(await text('graphs-region'),'Independent deck');
        assert.equal(await q('graphs-a').getAttribute('aria-label'),'A No preview picture');
        await p.keyboard.press('Escape');
        await q('graphs-view').waitFor({state:'hidden'});
        assert.equal(await p.locator('dialog[open]').count(),0);
        assert(await opener.evaluate(button=>button===document.activeElement));
        assert.equal(await q('tab-cadence').getAttribute('aria-selected'),'true');
        assert.equal(await p.locator('#cadence-panel .cadence').count(),1);
        assert.equal(await timeline.inputValue(),'4');
        assert.equal(await cursor.inputValue(),'3');
        assert.deepEqual(requests,[]);
        console.log('PASS Deck B auto-analysis → Cadence → Graphs → keyboard seek on the original clock');
    },{reels:true});
}

function checkMissingSample() {
    return require('./browser.cjs')(async ({p,click,text,requests})=>{
        const q=id=>p.locator('#'+id);
        await click('tab-cadence');
        await click('graphs-open');
        await q('graphs-metric').selectOption('A · Hash distance');
        await q('graphs-position').fill('8');
        const plot=q('graphs-plots').locator('canvas');
        await plot.press('ArrowRight');
        assert.equal(await q('graphs-position').inputValue(),'9');
        assert.match(await plot.getAttribute('aria-valuetext'),/^1\.125000 s · No reading/);
        assert.equal(await text('graphs-picture'),'Unpaired · A');
        assert.equal(await text('graphs-region'),'No verified partner');
        assert.equal(await q('graphs-b').getAttribute('aria-label'),'B No preview picture');

        if (await q('graphs-range').getAttribute('open')===null)
            await q('graphs-range').locator('summary').click();
        const [csv]=await Promise.all([p.waitForEvent('download'),click('graphs-export')]);
        assert.equal(csv.suggestedFilename(),'VideoBench-A-hash-distance-range.csv');
        const rows=readFileSync(await csv.path(),'utf8').trimEnd().split(/\r?\n/);
        assert.equal(rows.length,25);
        assert.deepEqual(rows[10].split(',').slice(0,5),['A','10','1125000','','']);
        const resumed=rows[11].split(',');
        assert.equal(resumed[2],'1250000');
        assert.notEqual(resumed[3],'');
        assert.equal(resumed[5],'1');

        await click('graphs-close');
        assert.equal(await text('position'),'Unpaired A');
        assert.equal(await text('clock-b'),'B —');
        assert.equal(await q('review-timeline').inputValue(),'10');
        const cadence=q('cadence-panel');
        assert.match(await cadence.locator('.cd-slider').getAttribute('aria-valuetext'),/B · — No paired sample/);
        await cadence.locator('.cd-after').click();
        assert.equal(await text('position'),'Pair 10 / 23');
        assert.match(await text('clock-a'),/1\.250 s$/);
        assert.match(await text('clock-b'),/1\.125 s$/);
        assert.deepEqual(requests,[]);
        console.log('PASS Quick test card gap remains unpaired in Graphs and CSV, then Cadence resumes a verified pair');
    });
}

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
        if (path==='console.js') return route.fulfill({contentType:'text/javascript',
            body:file(path)+'\nexport {soundCard,traces};'});
        // Only the reading list and its destination handler, without loading the player.
        if (path==='readings.js') {
            const src=file('bench.js');
            const fn=name=>src.match(new RegExp('^function '+name+'\\([\\s\\S]*?^}', 'm'))[0];
            return route.fulfill({contentType:'text/javascript',body:`
                import {measurementRows,describeReading} from './gsi-browser.js';
                const $=id=>document.getElementById(id), sides=['a','b'], task=null;
                const focusChoice=document.createElement('select'),focusVisibility=()=>{};
                let focusRows=new Map();
                const reportRevision=1;
                ${fn('bindSource')}
                export ${fn('renderReadings')}
                ${fn('openFinding')}`});
        }
        if (path==='seek-time.js') {
            const source=file('bench.js').match(/^function seekTime\([\s\S]*?^}/m)[0];
            const steps=file('scopes.js').match(/^export function reviewSteps\([\s\S]*?^}/m)[0];
            return route.fulfill({contentType:'text/javascript',body:`
                ${steps}
                export function mount(result,player,track) {
                    const gapStep=null;
                    let review;
                    const setReview=()=>{review=reviewSteps(result);};
                    const reviewVisit=index=>track(...review.steps[index].indices);
                    const selectDeck=side=>{result.side=side;};
                    const visitSolo=index=>result.side?track(null,index):track(index,null);
                    const visit=index=>track(result.pairs[index].reference,result.pairs[index].candidate);
                    return ${source};
                }`});
        }
        if (['gsi-browser.js','audio-meter.js','sync.js','cadence.js'].includes(path))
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
    const plot=el('plots').locator('canvas');
    await plot.press('ArrowLeft');
    await reading('keyboard outside',8,'0.085000 s');
    assert.match(await el('help').textContent(),/Outside the preview/);
    await plot.press('ArrowLeft');
    await reading('keyboard back in preview',7,'0.075000 s');
    assert.match(await el('clock').textContent(),/A 0.080000 s/);
    assert.match(await el('help').textContent(),/nearest available preview/);
    await close();
    await page.evaluate(()=>viewer.track(40000,null,false));
    await open();
    await reading('player moved',3,'Nearest · 0.035000 s');
    await el('position').fill('6');
    await close();
    await page.evaluate(()=>{viewer.clear();viewer.track(0,null,false);});
    await open();
    await reading('reset',0,'0.000000 s · No reading');
    await sceneBoundary(page,width);
    await peakLinks(page,width);
    assert.deepEqual(errors,[]);
    await page.close();
}
// The same reference is compared against two generated picture sequences.
async function sceneBoundary(page,width) {
    await page.reload();
    await page.evaluate(async testFailedJump=>{
        const {mountGraphViewer}=await import('./console.js');
        const {mount}=await import('./seek-time.js');
        const points=(times,cut)=>times.map(timeUs=>({timeUs,value:1,
            cue:timeUs===cut?'cut':undefined,image:new ImageData(2,2)}));
        const a=points([0,40000,80000]);
        let result,seek;
        const viewer=mountGraphViewer({read:()=>result,stop(){},
            alternatives:()=>({active:window.take,slots:[null,null]}),
            traces:()=>[
                {side:1,name:'Luma',pictureMetric:'luma',points:result.sequences[1]},
                {side:1,name:'Sparse reading',points:points([0,520000,600000,680000])}
            ],
            seekTime:(side,timeUs,...args)=>{
                const found=seek(side,timeUs,...args);
                window.lastSeek={side,timeUs,found};
                return found;
            }});
        window.selectTake=slot=>{
            viewer.clear();
            window.take=slot;
            window.visited=[];
            const cut=slot?640000:560000;
            const b=points([520000,560000,600000,640000,660000],cut);
            const pairs=(slot?[0,1,2]:[0,2,3]).map((candidate,reference)=>({reference,candidate}));
            result={sequences:[a,b],pairs,gaps:[{side:1,timeUs:cut,label:'B'}]};
            if (slot && testFailedJump) result.gaps.push({side:0,timeUs:120000,label:'A'});
            seek=mount(result,{stop(){}},(i,j)=>{
                const clocks=[a[i]?.timeUs??null,b[j]?.timeUs??null];
                visited.push(clocks);
                viewer.track(...clocks,i!=null && j!=null);
            });
            viewer.track(a[0].timeUs,b[0].timeUs);
        };
        selectTake(0);
    },width===1200);
    const q=id=>page.locator('#graphs-'+id);
    const close=async()=>{
        await q('close').click();
        await page.waitForFunction(()=>!document.querySelector('#graphs-plots canvas'));
    };
    for (const [slot,time] of [[0,'0.560000 s'],[1,'0.640000 s']]) {
        if (slot) await page.evaluate(()=>selectTake(1));
        await q('open').click();
        await q('metric').selectOption('B · Luma');
        assert.equal(await q('picture').textContent(),'Pair 1 / 3 · B'+(slot+1));
        // Use the second matched point on each take, at a different B clock.
        const plot=q('plots').locator('canvas');
        await plot.press('ArrowRight');
        if (!slot) await plot.press('ArrowRight');
        assert.deepEqual(await page.evaluate(()=>visited.at(-1)),[40000,slot?560000:600000]);
        await q('range').locator('summary').click();
        if (slot && width===1200) {
            // The finding outlives A's available preview. Keep the current B2 pair.
            const clock=await q('clock').textContent();
            const visits=await page.evaluate(()=>visited.length);
            await q('jump').selectOption({label:'Unpaired A · 0.120000 s'});
            assert.deepEqual(await page.evaluate(()=>lastSeek),{side:0,timeUs:120000,found:false});
            await q('fit').click();
            assert.equal(await q('picture').textContent(),'Pair 2 / 3 · B2');
            assert.equal(await q('clock').textContent(),clock);
            assert.equal(await page.evaluate(()=>visited.length),visits);
        }
        await q('scenes').selectOption({label:'Scene 2 · '+time});
        assert.equal(await q('picture').textContent(),'Unpaired · B');
        assert.match(await q('clock').textContent(),new RegExp('^A —\\s+B '+time));
        await q('scenes').selectOption('0');
        await q('jump').selectOption({label:'Unpaired B · '+time});
        assert.equal(await q('picture').textContent(),'Unpaired · B');
        if (width===390 && slot===0) {
            const {scrollWidth,clientWidth}=await q('view').evaluate(dialog=>({
                scrollWidth:dialog.scrollWidth,clientWidth:dialog.clientWidth
            }));
            assert.ok(scrollWidth<=clientWidth,
                `390 px graph navigation overflows horizontally (${scrollWidth} > ${clientWidth})`);
        }
        await q('metric').selectOption('B · Sparse reading');
        assert.deepEqual(await q('scenes').locator('option').allTextContents(),[
            'Entire trace','Scene 1 · 0.520000 s',...(slot?[]:['Scene 2 · 0.600000 s'])
        ]);
        await q('position').fill('3');
        assert.equal(await q('picture').textContent(),'Outside preview');
        assert.ok((await q('jump').locator('option').allTextContents()).includes('Cut cue · '+time));
        await q('jump').selectOption({label:'Cut cue · '+time});
        assert.equal(await q('picture').textContent(),'Unpaired · B');
        assert.match(await q('clock').textContent(),new RegExp('^A —\\s+B '+time));
        await close();
    }
}
// Exercise the report buttons and waveform builder with bin extrema only.
async function peakLinks(page,width) {
    await page.reload();
    await page.evaluate(async()=>{
        const {soundCard,traces,mountGraphViewer}=await import('./console.js');
        const {renderReadings}=await import('./readings.js');
        const {measurementRows,fieldQuestion}=await import('./gsi-browser.js');
        const {mount}=await import('./seek-time.js');
        const host=document.createElement('section');
        host.innerHTML='<div id="reading-details"><div id="reading-list"></div></div><div id="audio-panel"></div>';
        document.body.prepend(host);
        const panel=document.getElementById('audio-panel');
        const channel=(min,max)=>({min,max,rms:[.1,.1,.1,.1],peakDb:20*Math.log10(Math.max(...max,...min.map(Math.abs)))});
        const track=(start,...channels)=>({start,channels,channelCount:channels.length,
            duration:.035,sampleRate:8000,binFrames:80,silencePct:0,correlation:null,
            peakDb:Math.max(...channels.map(c=>c.peakDb))});
        const audioTracks=[
            track(1,channel([0,0,0,0],[.125,.25,.375,.5])),
            track(5.5,channel([0,0,0,0],[.5,.5,.5,.875]),channel([0,-.25,-.875,0],[0,0,0,0]))
        ];
        const sequences=[[1000000,1040000],[5500000,5520000,5540000]]
            .map(ticks=>ticks.map(timeUs=>({timeUs})));
        const result={audioTracks,sequences,pairs:[{reference:0,candidate:0},{reference:1,candidate:2}],side:0};
        audioTracks.forEach((t,side)=>soundCard(panel,t,side,()=>{},{side,index:0,sequence:sequences[side]}));
        window.seeks=[];
        window.stops=0;
        const seek=mount(result,{stop(){stops++;}},(a,b)=>{
            window.position=[sequences[0][a]?.timeUs??null,sequences[1][b]?.timeUs??null];
            viewer.track(...position,false);
        });
        window.viewer=mountGraphViewer({read:()=>result,stop(){},
            traces:()=>Array.from(panel.querySelectorAll('.trace canvas'),c=>traces.get(c).series()),
            seekTime(side,timeUs,index,interval){
                seeks.push([side,timeUs]);
                return seek(side,timeUs,index,interval);
            }});
        window.leaveBOnly=()=>{
            sequences[0]=[];
            result.pairs=[];
            audioTracks[0]=null;
            panel.querySelectorAll('canvas[data-side="0"]').forEach(c=>c.remove());
            renderReadings({result});
        };
        const b=measurementRows({result}).find(row=>row.id==='audio.b');
        window.wrongDeck=fieldQuestion(b,'What is the peak on deck A?').missing;
        window.updatePeak=db=>{audioTracks[1].peakDb=db;renderReadings({result});};
        renderReadings({result});
    });
    const button=side=>page.locator('[data-reading="audio.'+side+'"] button').first();
    // The earlier tied bin on B is negative and on the right. A ends in a half-width bin.
    for (const [side,channel,index,time] of [['b','R',2,5525000],['a','Mono',3,1032500]]) {
        await button(side).press(side==='b'?'Enter':'Space');
        const open=await page.locator('#graphs-view').isVisible();
        const metric=await page.inputValue('#graphs-metric');
        const value=await page.getAttribute('#graphs-position','aria-valuetext');
        console.log(width,side,open?'graph':'panel',metric,value);
        assert.ok(open,'Sample peak '+side+' should open the waveform');
        assert.equal(metric,side.toUpperCase()+' · Audio · '+channel+' · Waveform');
        assert.equal(await page.inputValue('#graphs-position'),String(index));
        assert.ok(value.startsWith((time/1e6).toFixed(6)+' s'));
        const help=await page.textContent('#graphs-help');
        assert.match(help,/center of the bin/);
        assert.ok(help.includes((side==='a'?'-6.02':'-1.16')+' dBFS'));
        if (side==='a') assert.match(help,/Outside the preview/);
        else assert.match(await page.textContent('#graphs-clock'),/^A —\s+B 5\.520000 s$/);
        assert.deepEqual(await page.evaluate(()=>position),[null,5520000]);
        assert.equal(await page.evaluate(()=>stops),1);
        assert.ok(await page.locator('#graphs-plots canvas:focus').count());
        await page.click('#graphs-close');
        await page.waitForFunction(()=>!document.querySelector('#graphs-plots canvas'));
    }
    await page.evaluate(()=>leaveBOnly());
    assert.equal(await button('a').count(),0);
    await button('b').click();
    assert.match(await page.textContent('#graphs-clock'),/B 5\.520000 s/);
    await page.click('#graphs-close');
    await page.waitForFunction(()=>!document.querySelector('#graphs-plots canvas'));
    await page.evaluate(()=>updatePeak(-30));
    await button('b').click();
    assert.ok(await page.locator('#audio-panel:focus').count());
    await page.evaluate(()=>{
        document.querySelectorAll('#audio-panel .trace canvas[data-side="1"]').forEach(c=>c.remove());
        updatePeak(20*Math.log10(.875));
    });
    await button('b').click();
    assert.ok(await page.locator('#audio-panel:focus').count());
    assert.deepEqual(await page.evaluate(()=>seeks),[[1,5525000],[0,1032500],[1,5525000]]);
    assert.match(await page.evaluate(()=>wrongDeck),/requested deck/);
    await page.evaluate(()=>updatePeak(-Infinity));
    assert.equal(await button('b').count(),0);
    console.log(width,'Missing and inconsistent waveforms stay on panel. Wrong-deck question flagged. Non-finite peak omitted.');
}

async function main() {
    if (process.argv.includes('--single-deck-fixture')) return checkSoloFixture();
    if (process.argv.includes('--single-deck')) return checkSoloPlayer();
    if (process.argv.includes('--missing-sample')) return checkMissingSample();
    const {chromium}=require('playwright');
    const browser=await chromium.launch({executablePath:process.env.CHROME_PATH,
        args:['--disable-background-networking','--host-resolver-rules=MAP * ~NOTFOUND']});
    try {
        console.log('Chromium',browser.version());
        for (const width of [1200,390]) await check(browser,width);
    } finally { await browser.close(); }
    for (const exercise of [checkSoloPlayer,checkMissingSample,require('./report-quality.cjs')]) {
        await exercise();
        if (process.exitCode) return;
    }
}
main().catch(error=>{console.error(error);process.exitCode=1;});
