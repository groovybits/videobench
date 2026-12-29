// Exercise the real tab handler. Long reports scroll the page, never the bay.
const run = require('./browser.cjs');
const assert = require('node:assert/strict');

run(async ({p:page}) => {
    const q = id => page.locator('#'+id);
    const sizes = [[1440,900],[1521,900],[1280,720],[1193,738],[1180,800],[1179,800],[1601,902],[860,800],[768,900],[411,844],[390,844],[320,650],[844,390]];
    async function inspect(width,height) {
        await page.setViewportSize({width,height});
        const result=await page.evaluate(async () => {
            const $=s=>document.querySelector(s);
            const box=s=>$(s).getBoundingClientRect();
            const woodTop=layer=>box('.bench').top+parseFloat(getComputedStyle($('.bench'),layer).top);
            const frame=()=>new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(r)));
            $('#tab-report').click();
            await frame();
            if(innerWidth<1180) $('.selector').scrollIntoView({block:'start',behavior:'instant'});
            else scrollTo(0,0);
            await frame();
            const errors=[],samples=[];
            for(const tab of document.querySelectorAll('.selector [role=tab]')) {
                tab.click();
                await frame();
                const panel=$('.bay:not([hidden])');
                if(panel.getAttribute('aria-labelledby')!==tab.id || tab.getAttribute('aria-selected')!=='true' ||
                    tab.tabIndex!==0 || document.querySelectorAll('.selector [role=tab]:not([tabindex="-1"])').length!==1)
                    errors.push(tab.id+' tab semantics');
                if(tab.scrollWidth>tab.clientWidth+1 || tab.scrollHeight>tab.clientHeight+1)
                    errors.push(tab.id+' label clipped');
                if(panel.id!==tab.getAttribute('aria-controls') || panel.scrollHeight>panel.clientHeight+1 ||
                   panel.scrollWidth>panel.clientWidth+1 || document.documentElement.scrollWidth>innerWidth+1)
                    errors.push(tab.id+' overflow');
                for(const key of ['#compare','#deck-more summary']) {
                    const area=box('.review .controller'), r=box(key);
                    if(!r.width || r.x<area.x-1 || r.right>area.right+1 || r.bottom>area.bottom+1)
                        errors.push(tab.id+' clipped '+key);
                }
                samples.push([box('.rack').height,box('.review').height,box('#screen').top,
                    box('#play').bottom,box('.selector').top,woodTop('::before'),woodTop('::after')]);
            }
            const shifts=samples[0].map((_,i)=>{
                const series=samples.map(row=>row[i]);
                return Math.round((Math.max(...series)-Math.min(...series))*10)/10;
            });
            return {tabs:samples.length,deck:Math.round(samples[0][0]),monitor:Math.round(samples[0][1]),shifts,errors};
        });
        console.log(width,height,result.tabs,'tabs, deck / monitor px',result.deck,result.monitor,'movement',result.shifts);
        assert.deepEqual(result.errors,[]);
        assert(result.tabs>=11 && result.shifts.every(v=>v<=1),'Switching panels moved the equipment, tab strip or wooden shelf');
    }
    await q('tab-report').press('ArrowRight');
    assert(await q('tab-ratings').evaluate(el=>el===document.activeElement));
    assert(await q('bay-ratings').locator('.idle').isVisible());
    assert.equal(await q('bay-report').locator('#ratings,#blind-open').count(),0);
    await q('tab-ratings').press('Home');
    assert(await q('tab-report').evaluate(el=>el===document.activeElement));
    for(const [w,h] of [[1180,800],[390,844]]) await inspect(w,h);
    await q('tab-report').click();
    for(const reduced of [false,true]) {
        await page.emulateMedia({reducedMotion:reduced?'reduce':'no-preference'});
        await page.setViewportSize(reduced ? {width:320,height:650} : {width:1440,height:900});
        await page.waitForFunction(()=>!document.getElementById('show-tapes').disabled);
        await q('show-tapes').click();
        await require('./test-card.cjs').selectReel(page,'card');
        assert(await q('reel-shelf').evaluate(node=>{
            const shelf=node.getBoundingClientRect();
            return node.scrollWidth<=node.clientWidth+1 && [...node.querySelectorAll('button,select')].every(item=>{
                const box=item.getBoundingClientRect();
                return !box.width || (box.left>=shelf.left && box.right<=shelf.right+1 && box.bottom<=shelf.bottom+1);
            });
        }), 'Clipped TapeDeck controls');
        const lamp=await page.evaluate(cancel=>{
            const lights=document.getElementById('compare-lamps');
            document.getElementById('demo-run').click();
            const frame=lights.getBoundingClientRect();
            const tubes=lights.previousElementSibling;
            const lamp={tubes:tubes.getBoundingClientRect().width,
                bubbles:getComputedStyle(tubes.firstElementChild,'::after').animationName,width:frame.width,active:!lights.hasAttribute('aria-hidden'),
                unknown:!lights.hasAttribute('aria-valuenow'),animation:getComputedStyle(lights,'::after').animationName};
            if(cancel) document.getElementById('stop').click();
            return lamp;
        },reduced);
        assert(lamp.width>0 && lamp.active && lamp.unknown,JSON.stringify(lamp));
        assert(lamp.tubes>0);
        assert.equal(lamp.bubbles,reduced?'none':'vb-bubbles');
        assert.equal(lamp.animation,reduced?'none':'lamp-travel');
        await page.waitForFunction(()=>document.getElementById('compare-lamps').getAttribute('aria-hidden')==='true');
        assert.equal(await page.locator('.review .lab-tubes:visible').count(),0);
        if (!reduced) {
            await q('results').waitFor();
            for(const [w,h] of sizes) await inspect(w,h);
        }
    }
    console.log('PASS activity indication, cancellation, reduced motion and stable instruments');
},{reels:true});
