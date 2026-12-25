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
    function convert(name,filter) {
        const output=fixture(name);
        execFileSync('ffmpeg',['-v','error','-nostdin','-n','-i',fixture('a.mp4'),'-vf',filter,
            '-c:v','libx264','-threads','1','-crf','16',output]);
        return output;
    }
    async function compare(files) {
        for (const [i,side] of ['a','b'].entries()) await p.locator('#'+side).setInputFiles(files[i]);
        await click('compare');
        await done();
    }
    async function csv(selector) {
        const [file]=await Promise.all([p.waitForEvent('download'),p.locator(selector).click()]);
        return readFileSync(await file.path(),'utf8');
    }
    const b=convert('30fps.mp4','fps=30');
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
        await compare(files);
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
        const rows=(await csv('.cd-save')).trim().split(/\r?\n/);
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

    // Replace a single non-repeated picture with black, preserving both clocks.
    // Reviewing the other repeats must leave this hole and every score intact.
    const hole=20;
    const filter=`fps=30,drawbox=c=black:t=fill:enable='eq(n,${hole})'`;
    const damaged=hashes(filter);
    const lost=a24.indexOf(b30[hole]);
    assert(lost>=0 && !damaged.includes(a24[lost]));
    const expected=damaged.flatMap((hash,i)=>i===hole ? [] : [[a24.indexOf(hash),i]]);
    await compare([fixture('a.mp4'),convert('black-frame.mp4',filter)]);
    async function evidence() {
        const cadence=await csv('.cd-save');
        await click('tab-report');
        const pairs=await csv('#download'), quality=await text('quality');
        await click('tab-cadence');
        return {cadence,pairs,quality};
    }
    const before=await evidence();
    await p.locator('.cd-review-rate').click();
    const review=await p.locator('.cd-rate-review').innerText();
    assert.match(review,/59 links · Unscored/);
    assert.match(review,/12 extra uses · 1 unmapped/);
    const links=await p.evaluate(()=>window.rateMaps.at(-1));
    assert.deepEqual(links.map(l=>[l.reference,l.candidate]),expected);
    const after=await evidence();
    assert.deepEqual(after,before);
    const scores=after.pairs.trim().split(/\r?\n/).slice(1).map(s=>s.split(',').map(Number));
    const cadence=after.cadence.trim().split(/\r?\n/).slice(1).map(s=>s.split(','));
    // Only the unique, unambiguous decoded matches are scored in this fixture.
    const unique=expected.filter(([a])=>damaged.indexOf(a24[a])===damaged.lastIndexOf(a24[a]))
        .map(([a,b])=>[a+1,b+1]);
    assert.deepEqual(scores.map(r=>r.slice(0,2)),unique);
    assert.deepEqual(cadence.filter(r=>r[1]==='pair').map(r=>[+r[5],+r[8]]),unique);
    assert(cadence.some(r=>+r[5]===lost+1 && r[8]===''));
    assert(cadence.some(r=>r[5]==='' && +r[8]===hole+1));
    const mean=scores.reduce((sum,row)=>sum+row[6],0)/scores.length;
    assert.equal(after.quality,(10*Math.log10(255**2/mean)).toFixed(2)+' dB');
    console.log('Gap preserved, both CSVs unchanged,',scores.length,'scored pairs,',after.quality);
});
