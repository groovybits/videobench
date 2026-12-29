// Use a generated picture and fixed readouts. No media, playback or analysis required.
const assert=require('node:assert/strict');
const {join}=require('node:path');
require('./local-player.cjs')(async p=>{
    const shots=process.env.MONITOR_SHOTS;
    const q=id=>p.locator('#'+id);
    const stats=q('show-stats');
    assert(await stats.isHidden());
    const settle=()=>p.evaluate(()=>new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(r))));
    // Worst case for bright type on a translucent dark plate is a white picture.
    function contrast(a,b){
        const linear=c=>c<=.04045?c/12.92:((c+.055)/1.055)**2.4;
        const luma=([r,g,b])=>.05+.2126*linear(r/255)+.7152*linear(g/255)+.0722*linear(b/255);
        const x=luma(a),y=luma(b);
        return Math.max(x,y)/Math.min(x,y);
    }
    const rgb=css=>css.match(/[\d.]+/g).map(Number);
    function glass([foreground,background],minRatio){
        const [r,g,b,opacity]=rgb(background);
        assert(opacity>0 && opacity<=.75,background);
        const plate=[r,g,b].map(c=>c*opacity+255*(1-opacity));
        assert(contrast(rgb(foreground),plate)>=minRatio,foreground+' on '+background);
    }
    async function check(state){
        await settle();
        const data=await p.evaluate(()=>{
            const q=id=>document.getElementById(id),rect=id=>q(id).getBoundingClientRect();
            const tools=rect('monitor-tools'),screen=rect('screen'),problems=[];
            const cross=(a,b)=>a.left<b.right-1 && a.right>b.left+1 && a.top<b.bottom-1 && a.bottom>b.top+1;
            const inside=!!q('screen').querySelector('#monitor-tools');
            if(!q('monitor-tools').contains(q('show-stats')))problems.push('Stats outside strip');
            if(inside && q('text-overlay').hidden && q('gap-badge').hidden && Math.abs(tools.bottom-screen.bottom)>10)
                problems.push('not anchored at bottom');
            if(tools.x<0 || tools.right>innerWidth+1)problems.push('outside viewport');
            for(const id of ['show-stats','options-open','enlarge','monitor-full']){
                const el=q(id),r=rect(id);
                if(el.hidden)continue;
                if(r.width<34 || r.height<34 || !el.contains(document.elementFromPoint(r.x+r.width/2,r.y+r.height/2)))
                    problems.push('blocked '+id);
                for(const other of ['gap-badge','frame-stats','review-timeline','timeline','speaker-level'])
                    if(rect(other).width && cross(r,rect(other)))problems.push(id+' covers '+other);
            }
            return {problems,x:Math.round(tools.x-screen.x),y:Math.round(tools.y-screen.y),inside,
                alpha:getComputedStyle(q('monitor-tools')).opacity,gaps:getComputedStyle(q('gap-option')).color,
                tags:['.tag-a','.tag-b'].map(selector=>{
                    const tag=getComputedStyle(document.querySelector(selector));
                    return [tag.color,tag.backgroundColor];
                }),gear:[getComputedStyle(q('options-open')).color,getComputedStyle(q('monitor-tools')).backgroundColor]};
        });
        console.log(state,JSON.stringify(data));
        assert.deepEqual(data.problems,[]);
        assert.equal(data.alpha,'1');
        return data;
    }
    for(const width of [320,390,1280]){
        await p.setViewportSize({width,height:width===320?680:870});
        await p.evaluate(()=>{
            const q=id=>document.getElementById(id);
            q('empty').hidden=true;
            for(const id of ['wipe','show-stats','gap-option'])q(id).hidden=false;
            q('show-gaps').checked=true;
            q('gap-mode').textContent='Gaps · 1 range';
            q('divider').style.left='50%';
            const ctx=q('image').getContext('2d');
            const grad=ctx.createLinearGradient(0,0,ctx.canvas.width,0);
            grad.addColorStop(0,'#000');grad.addColorStop(.4,'#24394b');
            grad.addColorStop(.6,'#d3e4ee');grad.addColorStop(1,'white');
            ctx.fillStyle=grad;ctx.fillRect(0,0,ctx.canvas.width,ctx.canvas.height);
            q('screen').scrollIntoView({block:'center',behavior:'instant'});
        });
        const a=await check(width+' silver');
        // Darkest stop of the silver transport surface.
        assert(contrast(rgb(a.gaps),[157,170,179])>=4.5);
        a.tags.forEach(pair=>glass(pair,4.5));
        glass(a.gear,3);
        if(shots)await p.locator('.review').screenshot({path:join(shots,'silver-'+width+'.png')});
        for(const finish of ['classic','macroblock']){
            await p.evaluate(f=>document.body.dataset.finish=f,finish);
            glass((await check(width+' '+finish)).gear,3);
        }
        await p.evaluate(()=>document.body.dataset.finish='silver');
        await stats.click();
        assert.equal(await stats.getAttribute('aria-pressed'),'true');
        // No report in this layout fixture. Supply just the rendered state.
        await p.evaluate(()=>{
            const panel=document.getElementById('frame-stats');
            document.getElementById('show-stats').hidden=false;
            panel.hidden=false;
            ['A 17    00:00.667    B 17','Reading 17','Luma 50%','Generated display'].forEach((t,i)=>panel.children[i].textContent=t);
        });
        const b=await check(width+' readings');
        assert.equal(b.x,a.x);assert.equal(b.y,a.y);
        if(shots)await p.locator('.review').screenshot({path:join(shots,'readings-'+width+'.png')});
        await q('enlarge').click();
        assert.equal((await check(width+' expanded')).inside,false);
        await p.locator('.monitor-close').click();
        await stats.click();
        assert.equal(await stats.getAttribute('aria-pressed'),'false');
        await stats.evaluate(e=>e.hidden=false);
        await q('frame-stats').evaluate(e=>e.hidden=true);
        await q('gap-badge').evaluate(e=>{e.hidden=false;e.textContent='A only';});
        await check(width+' gap');
        await q('gap-badge').evaluate(e=>e.hidden=true);
        await q('text-overlay').evaluate(e=>e.hidden=false);
        await check(width+' captions');
        await q('text-overlay').evaluate(e=>e.hidden=true);
        await q('options-open').click();await q('options-close').click();
    }
},'empty');
