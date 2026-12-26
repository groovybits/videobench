// SPDX-License-Identifier: LGPL-2.1-or-later
// Generate actual H.264 ramps, run the browser player and replay those same
// accepted IDs through the Mac scoring helper. No external sample files.
const assert = require('node:assert/strict');
const {execFileSync} = require('node:child_process');
const {readFileSync} = require('node:fs');
const {join} = require('node:path');
const run = require('./local-player.cjs');

const width=640, height=360, count=16, gap=7;
const fields=[['source','cambi_source'],['encode','cambi'],['added','cambi_full_reference']];

function makeClip(path, side) {
    const pictures=[];
    for (let i=0; i<count; i++) {
        if (side===1 && i===gap) continue;
        // Two independent flags cycle through four states. A moving marker
        // strip gives alignment structure. The bottom ramp either contains
        // one-code steps or has seeded dither to break up those contours.
        const banded=(i & (1 << side))!==0;
        const data=Buffer.alloc(width*height*3/2,128);
        let seed=733+i;
        const next=()=>((seed=(Math.imul(seed,1664525)+1013904223)>>>0)>>>24);
        const markers=Array.from({length:32},()=>30+next()%186);
        for(let y=0;y<height;y++) for(let x=0;x<width;x++) {
            data[y*width+x]=y<90 ? markers[Math.floor(y/45)*16+Math.floor(x/40)] :
                40+Math.floor(120*x/width)+(banded?0:next()%7-3);
        }
        pictures.push(data);
    }
    execFileSync('ffmpeg',['-nostdin','-n','-v','error','-f','rawvideo','-pixel_format','yuv420p',
        '-video_size',width+'x'+height,'-framerate','24','-i','pipe:0','-c:v','libx264','-threads','1',
        '-qp','1','-g','1','-vf','setparams=range=tv:color_primaries=bt709:color_trc=bt709:colorspace=bt709',
        '-movflags','+faststart',path],{input:Buffer.concat(pictures),timeout:20000});
}

process.exitCode=1;
run(async(page,fixture)=>{
    const paths=['ramp-a.mp4','ramp-b.mp4'].map(fixture);
    paths.forEach(makeClip);
    await page.locator('#a').setInputFiles(paths[0]);
    await page.locator('#b').setInputFiles(paths[1]);
    await page.locator('#tab-vmaf').click();
    await page.locator('#vmaf-inspect').click();
    await page.locator('#vmaf-run').click();
    await page.locator('#vmaf-feedback:is([data-state=success],[data-state=error])').waitFor({timeout:30000});
    assert(await page.locator('#vmaf-readings').isVisible(),await page.locator('#vmaf-state').innerText());
    const [file]=await Promise.all([page.waitForEvent('download'),page.locator('#vmaf-json').click()]);
    const report=JSON.parse(readFileSync(await file.path()));
    const {pairs}=report.alignment;
    assert.deepEqual(pairs.map(p=>p.slice(0,2)),
        Array.from({length:count-1},(_,i)=>[i+Number(i>=gap),i]));
    const added=[];
    for(const [index,[a]] of pairs.entries()) {
        const {cambi_source:source,cambi:encode,cambi_full_reference:extra}=report.frames[index].metrics;
        // Wide bands separate dithered and stepped ramps across encoder versions.
        // These thresholds only apply to this fixture.
        assert((a&1) ? source>10 : source<1);
        assert((a&2) ? encode>10 : encode<1);
        assert(Math.abs(extra-Math.max(0,encode-source))<1e-5);
        if (a%4===2) {
            assert(extra>10);
            added.push(extra);
        } else assert.equal(extra,0);
    }
    assert.equal(added.length,4);
    let delta=0;
    const native=JSON.parse(execFileSync('python3',['-IB',join(__dirname,'../quality/scaled_replay.py'),
        await file.path(),...paths],{timeout:30000,encoding:'utf8'}));
    assert.deepEqual(native.alignment.pairs,pairs);
    const position=page.locator('.vm-position');
    for(const [label,key] of fields) {
        const values=report.frames.map(f=>f.metrics[key]);
        values.forEach((v,i)=>{delta=Math.max(delta,Math.abs(native.frames[i].metrics[key]-v));});
        assert(delta<1e-5);
        await page.locator('.vm-actions select').selectOption({label:'CAMBI · '+label});
        await page.getByRole('button',{name:'Worst pair'}).click();
        const worst=values.indexOf(Math.max(...values));
        assert.equal(Number(await position.inputValue()),worst);
        const stats=await page.locator('.vm-stats').innerText();
        assert(stats.includes('Mean '+(values.reduce((a,b)=>a+b)/values.length).toFixed(3)));
        assert(stats.includes('P95 '+Math.max(...values).toFixed(3)));
        for(let i=0;i<values.length;i++) {
            await position.evaluate((node,i)=>{node.value=i;node.dispatchEvent(new Event('input'));},i);
            const cells=await page.locator('.vm-readout b').allTextContents();
            assert.deepEqual(cells,[String(i),...pairs[i].slice(0,2).map(String),values[i].toFixed(3)]);
        }
        // The selected point is highlighted separately. Check the remaining
        // dots against the source clock and verify no line crosses the gap.
        const chart=await page.locator('.vm-trace').evaluate((plot,{pairs,values,gap,count})=>{
            const {width:w,height:h}=plot;
            const ctx=plot.getContext('2d');
            const pixel=(i,y)=>Array.from(ctx.getImageData((i+.5)*w/count,y,1,1).data);
            const max=Math.max(...values), min=Math.min(...values);
            return {
                dots:values.slice(0,-1).map((v,i)=>pixel(pairs[i][0],17+(h-34)*(max-v)/(max-min))),
                stripe:Array.from({length:h},(_,y)=>pixel(gap,y)),
            };
        },{pairs,values,gap,count});
        assert.equal(chart.dots[0][3],255);
        assert.equal(chart.stripe[0][3],255);
        // Canvas rasterization can round a channel by one at line crossings.
        const same=(a,b)=>a.every((value,i)=>Math.abs(value-b[i])<=2);
        assert(!same(chart.dots[0],chart.stripe[0]));
        assert(chart.dots.every(dot=>same(dot,chart.dots[0])));
        assert(chart.stripe.every(pixel=>same(pixel,chart.stripe[0])));
    }
    console.log('PASS CAMBI · 15 mapped pairs, frame 7 missing, three charts, 45 readings,',
        '4 added cases',Math.min(...added).toFixed(4),'to',Math.max(...added).toFixed(4),
        '· max absolute native replay difference',delta);
    process.exitCode=0;
});
