// A text change must not move the transport buttons under the pointer.
const assert=require('node:assert/strict');
require('./local-player.cjs')(async p=>{
    await p.locator('#show-signals').click();
    await p.locator('#signal-grid button[value=captions]').click();
    await p.locator('#demo-teletext').click();
    await p.locator('#tape-text').waitFor();
    await p.waitForFunction(()=>['a','b'].every(k=>document.getElementById('text-service-'+k).value==='TTX-258-888'));

    for (const [width,height] of [[1400,920],[390,844],[320,568]]) {
        await p.setViewportSize({width,height});
        const geometry=new Map();
        for (const service of ['TTX-258-888','CC1','S1','TTX-258-889']) {
            for (const k of 'ab') await p.locator('#text-service-'+k).selectOption(service);
            for (const expanded of [false,true]) {
                const label=[width,service,expanded?'expanded':'collapsed'].join(' ');
                const changes=await p.evaluate(async({label,expanded})=>{
                    const panel=document.getElementById('tape-text');
                    const get=id=>document.getElementById('text-'+id);
                    const prev=get('prev'),next=get('next'),changes={a:[],b:[]};
                    const settle=()=>new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(r)));
                    const toggle=async open=>{
                        for (const k of 'ab') {
                            const layout=get('layout-'+k);
                            if (layout.open!==open) layout.querySelector('summary').click();
                        }
                        await settle();
                    };
                    const check=(ok,msg)=>{
                        if (!ok) throw Error(label+' at '+get('clock').textContent+' · '+msg);
                    };
                    const checkPage=(k,visible)=>{
                        const c=get('page-'+k);
                        const pixels=c.getContext('2d').getImageData(0,0,c.width,c.height).data;
                        check(new Uint32Array(pixels.buffer).some(n=>n)===visible,k+' page pixels, expected '+visible);
                        if (visible) check(c.getBoundingClientRect().height>0,k+' page hidden');
                    };
                    for (let i=0;i<30&&!prev.disabled;i++) prev.click();
                    if (get('clock').textContent==='Start') next.click();
                    get('transcript').open=expanded;
                    await toggle(expanded);
                    if (expanded) {
                        const first=get('lines').firstElementChild;
                        first.focus({preventScroll:true});
                        first.click();
                        check(document.activeElement===first,'transcript lost focus');
                    }
                    const bounds=new Map();
                    for (let i=0;i<30;i++) {
                        const origin=panel.getBoundingClientRect();
                        check(panel.scrollWidth<=panel.clientWidth+1,'horizontal overflow');
                        for (const el of [panel,...['deck-a','deck-b','controls','prev','next','transcript'].map(get)]) {
                            const r=el.getBoundingClientRect();
                            check(r.width>0&&r.height>0,el.id+' hidden');
                            for (const [axis,n] of Object.entries({x:r.x-origin.x,y:r.y-origin.y,w:r.width,h:r.height})) {
                                const key=el.id+'.'+axis,[lo,hi]=bounds.get(key)||[n,n];
                                check(n>=hi-1&&n<=lo+1,key+' moved from '+lo+'–'+hi+' to '+n);
                                bounds.set(key,[Math.min(n,lo),Math.max(n,hi)]);
                            }
                        }
                        if (expanded) {
                            const active=get('lines').querySelector('[aria-current=true]');
                            check(active?.firstChild.textContent===get('clock').textContent.replace(' · ',' '),
                                'transcript does not follow cue');
                        }
                        for (const k of 'ab') {
                            const text=get('cue-'+k).textContent.trim();
                            if (changes[k].at(-1)!==text) changes[k].push(text);
                            if (expanded) checkPage(k,/FLASH|TONE/.test(text));
                        }
                        if (next.disabled) break;
                        next.click();
                    }
                    check(next.disabled,'did not reach last clear');
                    if (expanded) {
                        // Close on the last visible pair and step over both clears while closed.
                        prev.click();prev.click();
                        for (const k of 'ab') checkPage(k,true);
                        await toggle(false);
                        next.click();next.click();
                        await toggle(true);
                        for (const k of 'ab') checkPage(k,false);
                    }
                    return changes;
                },{label,expanded});
                const controls=await p.locator('#text-controls').evaluate(el=>
                    el.getBoundingClientRect().y-document.getElementById('tape-text').getBoundingClientRect().y);
                if (!geometry.has(expanded)) geometry.set(expanded,controls);
                assert(Math.abs(geometry.get(expanded)-controls)<=1,label+' controls moved on service change');
                const words=service.endsWith('889')?Array(3).fill('(TONE)'):['FIRST FLASH','NEXT FLASH','LAST FLASH'];
                const a=words.flatMap(word=>[word,'Clear']),b=['Before first change',...a];
                if (service.startsWith('TTX')) b.splice(4,0,'Teletext data loss',words[1]);
                assert.deepEqual(changes,{a,b},label);
            }
        }
    }
    console.log('PASS stable text controls and clear page canvases on both tapes at 1400, 390 and 320 px.');
},'empty');
