// Exercise decoded frame-rate conversion, not just the cadence classifier.
const assert = require('node:assert/strict');
const {execFileSync} = require('node:child_process');
const {readFileSync} = require('node:fs');
require('./browser.cjs')(async ({p,click,done,fixture,text})=>{
    // Observe the actual returned sample IDs without changing any match.
    await p.evaluate(()=>{
        const send=Worker.prototype.postMessage;
        window.rateMaps=[];
        Worker.prototype.postMessage=function(request,...args) {
            if (request?.rateMap===true) this.addEventListener('message',({data})=>window.rateMaps.push(data),{once:true});
            return send.call(this,request,...args);
        };
    });
    const b=fixture('30fps.mp4');
    execFileSync('ffmpeg',['-v','error','-nostdin','-n','-i',fixture('a.mp4'),'-vf','fps=30',
        '-c:v','libx264','-threads','1','-crf','16',b]);
    await click('clear');
    await click('tab-cadence');
    // Hash the actual decoded pictures on each side of the fps filter,
    // before the second encode. Two instances of a repeated picture can
    // both be legitimate partners. Never infer timing from the row count.
    function hashes(vf) {
        return execFileSync('ffmpeg',['-v','error','-nostdin','-i',fixture('a.mp4'),'-vf',vf,
            '-an','-f','framemd5','-'],{encoding:'utf8'}).trim().split('\n').filter(l=>!l.startsWith('#')).map(l=>l.split(',').at(-1).trim());
    }
    const a24=hashes('null'),b30=hashes('fps=30');
    assert.equal(new Set(a24).size,48);
    assert.equal(b30.length,60);
    for (const reverse of [false,true]) {
        const files=[fixture('a.mp4'),b];
        if (reverse) files.reverse();
        for (const [i,side] of ['a','b'].entries()) await p.locator('#'+side).setInputFiles(files[i]);
        await click('compare');
        await done();
        const n=Number(await text('count'));
        const verdict=await p.locator('.cd-verdict').innerText();
        const clocks=await p.locator('.cd-clocks').innerText();
        console.log(n,'matched pairs.',verdict,clocks.replaceAll('\n',' '));

        assert.match(verdict,/Possible rate conversion/);
        const detail=await text('rate-change');
        console.log(detail);
        assert.match(detail,reverse?/A 30 fps .*B 24 fps .*B -6 fps/:/A 24 fps .*B 30 fps .*B \+6 fps/);
        assert.match(detail,reverse?/12 unpaired A pictures/:/12 unpaired B pictures/);
        assert.ok(detail.includes("Unexplained unpaired pictures · A 12 / B 12"));
        const [aMap,bMap]=reverse?[b30,a24]:[a24,b30];
        assert.equal(await p.locator('.cd-rate-review').count(),0);
        assert.equal(await p.evaluate(()=>window.rateMaps.length),Number(reverse));
        await p.locator('.cd-review-rate').click();
        const summary=await p.locator('.cd-rate-review').innerText();
        console.log('Review',summary.split('\n')[0]);
        const links=await p.evaluate(()=>window.rateMaps.at(-1));
        assert.equal(links.length,60);
        assert.equal(new Set(links.map(v=>v.reference)).size,aMap.length);
        assert.equal(new Set(links.map(v=>v.candidate)).size,bMap.length);
        for (const {reference,candidate} of links) assert.equal(aMap[reference],bMap[candidate]);
        assert.match(summary,/60 links · Unscored/);
        assert.match(summary,/12 extra uses/);
        assert.equal(Number(await text('count')),n);
        assert.equal(await text('rate-change'),detail);
        const [download]=await Promise.all([p.waitForEvent('download'),p.locator('.cd-save').click()]);
        const rows=readFileSync(await download.path(),'utf8').trim().split(/\r?\n/);
        const parsed=rows.slice(1).map(r=>r.split(','));
        const paired=parsed.filter(r=>r[1]==='pair');
        assert.equal(paired.length,n);
        const wrong=paired.filter(r=>aMap[Number(r[5])-1]!==bMap[Number(r[8])-1]);
        console.log(n,'pairs,',wrong.length,'incorrect,',parsed.length-n,'unpaired samples');
        assert.deepEqual(wrong,[]);
        assert.equal(parsed.length+n,108);
        assert.equal(n,36,'Recheck exact map if matcher or conversion changes');
        assert.match(clocks,/24\.00/);
        assert.match(clocks,/30\.00/);
        await p.locator('.cd-next').click();
        assert.match(await p.locator('.cd-index').innerText(),/Gap/);
        assert.match(await p.locator('.cd-totals').innerText(),/12 gaps with A ×[12] . B ×[12]/);
        assert(await p.locator('.cd-focus canvas').evaluate(c=>c.width>1 &&
            c.getContext('2d').getImageData(0,0,c.width,c.height).data.some(x=>x>0)));
        if (process.env.BENCH_SHOTS) await p.locator('#bay-cadence').screenshot({path:process.env.BENCH_SHOTS+'/conversion-'+Number(reverse)+'.png'});
    }
});
