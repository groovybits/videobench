// Single-deck review must seek actual preview samples even without a pair map.
const assert=require('node:assert/strict');
require('./local-player.cjs')(async page=>{
    await page.locator('#tab-picture').click();
    await page.evaluate(async()=>{
        const {mountPreview}=await import('./preview.js');
        function picture(invert) {
            const image=new ImageData(96,96);
            for(let y=0;y<96;y++)for(let x=0;x<96;x++){
                const base=24+(Math.floor(x/7)*71+Math.floor(y/7)*99)%208;
                const v=invert(x,y)?255-base:base;
                image.data.set([v,v,v,255],4*(96*y+x));
            }
            return image;
        }
        const a=picture(()=>false),b=picture(()=>true),c=picture((x,y)=>x>=64 && y>=64);
        const samples=[a,a,c,c,a,a,b,b,b,b,a,a,c,c,a,a].map((image,i)=>({image,timeUs:i*40000}));
        const panel=document.querySelector('#preview-panel');
        panel.parentElement.querySelector('.idle').hidden=true;
        window.seeks=[];
        window.showReview = paired => mountPreview(panel,()=>{},(lines,name)=>{ window.csv={lines,name}; }).show({side:0,sequences:[samples,paired?samples:[]],
            pairs:paired?samples.flatMap((_,i)=>i===10?[]:[{reference:i,candidate:i,mse:0}]):[],seek:false,
            partial:[false,false],skipped:[false,false]},i=>window.seeks.push(i));
        window.showReview(false);
    });
    const review=page.locator('#preview-panel details.pv-review');
    const click=name=>review.getByRole('button',{name}).click();
    await review.locator('summary').click();
    const initial=await review.innerText();
    await click(/Next/i);
    assert.notEqual(await review.innerText(),initial);
    await click(/Previous/i);
    assert.equal(await review.innerText(),initial);
    await review.locator('select').selectOption('repeat');
    const text=await review.locator('[aria-live]').innerText();
    assert.match(text,/Possible repeat · A/);
    assert.match(text,/0[.]400 s/);
    assert.match(text,/Earlier shot · 0[.]000 s/);
    for(const width of [390,320]){
        await page.setViewportSize({width,height:844});
        assert(await review.evaluate(el=>el.clientWidth>0 && el.scrollWidth<=el.clientWidth+1 &&
            document.documentElement.scrollWidth<=innerWidth+1),'Review overflow at '+width);
    }
    for(const [name,index] of [[/Earlier shot/i,0],[/Show start/i,10]]){
        const before=await page.evaluate(()=>window.seeks.length);
        await click(name);
        assert.deepEqual(await page.evaluate(n=>window.seeks.slice(n),before),[index]);
        const cursor=page.locator('#preview-panel .pv-scrub');
        assert.equal(await cursor.inputValue(),String(index+1));
        assert((await cursor.getAttribute('aria-valuetext')).includes('A '+(index*.04).toFixed(3)));
    }
    await page.evaluate(()=>window.showReview(true));
    await review.locator('summary').click();
    await review.locator('select').selectOption('unpaired');
    await click(/Show start/i);
    assert.match(await review.locator('figcaption').innerText(),/A · 0[.]400 s · Unpaired/);
    assert.deepEqual(await page.evaluate(()=>window.seeks),[0,10]);
    await click(/Save all markers/i);
    const csv=await page.evaluate(()=>window.csv);
    assert.equal(csv.name,'videobench-markers.csv');
    assert(csv.lines.some(row=>row.startsWith('repeat,A,11,16,400000,600000,,600000,')));
    console.log('PASS review markers, earlier shot, repeat start, independent deck clock and narrow layout.');
});
