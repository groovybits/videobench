// One monitor transport, two local movies. All automated work is off.
const assert=require('node:assert/strict');
const {execFileSync}=require('node:child_process');
require('./local-player.cjs')(async(p,file)=>{
    const q=id=>p.locator('#'+id), pressed=async id=>await q(id).getAttribute('aria-pressed')==='true';
    const view=()=>p.locator('.review'), count=()=>p.locator('#originals video').count();
    const settle=()=>p.evaluate(()=>new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(r))));
    const ready=()=>p.waitForFunction(()=>!document.getElementById('show-tapes').disabled);
    const waitMovie=async n=>{
        await ready();
        assert.equal(await count(),n,await q('status').textContent());
    };
    await p.setViewportSize({width:390,height:844});
    await q('options-open').click();
    for(const id of ['auto-preview','auto-vmaf','auto-audio','auto-mux','auto-ai']){
        await q(id).uncheck();await q(id).dispatchEvent('change');
    }
    await q('options-close').click();
    const capture=async label=>{
        if(process.env.MONITOR_SHOTS)
            await view().screenshot({path:process.env.MONITOR_SHOTS+'/'+label+'.png'});
    };
    async function checkKeys(label) {
        const failures=await p.evaluate(()=>{
            const el=id=>document.getElementById(id), box=id=>el(id).getBoundingClientRect();
            const issues=[];
            const playback=['prev','rewind',box('play').width?'play':'watch','speed','loop','next','clear'];
            const views=['mode-a','mode-wipe','mode-b','mode-delta'];
            for(const row of [playback,views]) {
                for(const [i,id] of row.entries()) {
                    const b=box(id);
                    if(!b.width || b.left<0 || b.right>innerWidth+1 || Math.abs(b.top-box(row[0]).top)>1 ||
                        (i && b.left<box(row[i-1]).right-1)) issues.push('row order or clipping '+id);
                    if(row===views && Math.abs(b.width-box(views[0]).width)>1) issues.push('unequal view key '+id);
                }
            }
            if(Math.abs(box('prev').left-box('mode-a').left)>1 ||
                Math.abs(box('clear').right-box('mode-delta').right)>1 ||
                box('mode-a').top<box('clear').bottom-1) issues.push('view row alignment');
            const arrow=getComputedStyle(el('speed').parentElement,'::after');
            if(arrow.content==='none' || parseFloat(arrow.width)<5 || arrow.pointerEvents!=='none')
                issues.push('missing or blocking rate chevron');
            if(box('play').width && getComputedStyle(el('play'),'::after').content!=='none')
                issues.push('Play should show the symbol alone');
            if(box('watch').width && parseFloat(getComputedStyle(el('watch')).fontSize)!==0)
                issues.push('Launch should show the symbol alone');
            return issues;
        });
        assert.deepEqual(failures,[],label+' '+failures.join(', '));
    }
    async function fit(label) {
        await q('screen').evaluate(s=>s.scrollIntoView({block:'start'}));
        await settle();
        const errors=await p.evaluate(()=>{
            const node=id=>document.getElementById(id), box=id=>node(id).getBoundingClientRect();
            const failures=[], screen=box('screen');
            if(document.documentElement.scrollWidth>innerWidth+1) failures.push('page overflow');
            if(document.getElementById('deck-more'))failures.push('More menu');
            const overlap=(a,b)=>a.left<b.right-1 && b.left<a.right-1 && a.top<b.bottom-1 && b.top<a.bottom-1;
            for(const id of ['options-open','enlarge','monitor-full']) {
                const b=box(id);
                const icon=node(id).querySelector('svg').getBoundingClientRect();
                if(icon.width<15 || Math.abs(icon.top+icon.height/2-b.top-b.height/2)>1)
                    failures.push('missing or shifted icon '+id);
                if(b.width<31||b.height<31||b.right>screen.right||b.left<screen.left||
                    b.top<screen.top||b.bottom>screen.bottom) failures.push('outside glass '+id);
                if(b.bottom<innerHeight && !node(id).contains(document.elementFromPoint(b.x+b.width/2,b.y+b.height/2)))
                    failures.push('blocked '+id);
                for(const other of ['show-stats','frame-stats','gap-badge','choose-track','help'])
                    if(box(other).width && overlap(b,box(other))) failures.push(id+' covers '+other);
            }
            if(!!box('watch').width===!!box('play').width)failures.push('expected one Play');
            for(const id of ['clear','compare','play','speed','mode-a','mode-b','mode-wipe','mode-delta']) {
                const el=node(id),b=box(id);
                if(!b.width)continue;
                if(el.scrollWidth>el.clientWidth+1||b.left<0||b.right>innerWidth+1) failures.push('clipped '+id);
                if(b.top<screen.bottom-1) failures.push(id+' on glass');
            }
            if(box('play').width) {
                if(box('timeline').top<screen.bottom-1||box('timeline').bottom>box('play').top)
                    failures.push('scrub position');
            }
            return failures;
        });
        await capture(label);
        await checkKeys(label);
        assert.deepEqual(errors,[],label+' '+errors.join(', '));
    }
    for(const side of ['a','b']){
        const name=file(side+'.mp4');
        execFileSync('ffmpeg',['-v','error','-nostdin','-n','-f','lavfi','-i',
            'testsrc2=size=320x180:rate=24:duration=12','-an','-vf',side==='a'?'null':'hflip',
            '-threads','1','-c:v','libx264','-preset','ultrafast',name]);
        await q(side).setInputFiles(name);
    }
    await ready();
    assert.equal(await q('mode-wipe').innerText(),'A/B');
    await p.setViewportSize({width:320,height:680});
    await settle();
    await capture('manual-320');
    for(const id of ['watch','compare','speed','clear']){
        const b=await q(id).boundingBox();
        assert(b && b.width && b.x>=0 && b.x+b.width<=321,id+' in manual controls');
        assert(await q(id).evaluate(n=>n.scrollWidth<=n.clientWidth+1 && n.scrollHeight<=n.clientHeight+1),id+' clipped');
    }
    await p.setViewportSize({width:390,height:844});
    await q('auto-preview').evaluate(n=>{n.checked=true;n.dispatchEvent(new Event('change'));});
    for(const id of ['compare','inspect','inspect-a','inspect-b','report-action'])assert(!await q(id).isVisible(),id);
    assert.equal(await q('cue-now').count(),0);
    await fit('loaded');
    await p.setViewportSize({width:320,height:680});
    await fit('loaded-320');
    await p.setViewportSize({width:390,height:844});
    await q('play-a').click();await waitMovie(1);
    await p.waitForFunction(()=>document.getElementById('timeline').valueAsNumber>200);
    await q('play').click();
    assert(!await pressed('play') && await pressed('mode-a'));
    const at=await q('timeline').inputValue();
    await q('mode-wipe').click();
    await waitMovie(2);
    assert(await pressed('mode-wipe') && !await pressed('play'));
    assert(Math.abs(Number(await q('timeline').inputValue())-Number(at))<2,'lost paused cue');
    await q('mode-b').click();
    await q('play').click();
    await p.waitForFunction(ms=>document.getElementById('timeline').valueAsNumber>ms+110,Number(at));
    await q('play').click();
    assert(await pressed('mode-b') && !await pressed('play'));
    await q('mode-wipe').click();
    assert(await pressed('mode-wipe') && !await pressed('play'));
    for (const [width,height] of [[320,680],[390,844],[430,864],[960,790],[1366,840]]){
        await p.setViewportSize({width,height});
        if(width===320) await q('speed').selectOption('0.25');
        await fit('paused-'+width);
        if(width===320) await q('speed').selectOption('1');
    }
    await p.setViewportSize({width:390,height:844});
    assert.equal((await q('loop').textContent()).trim(),'');
    assert.match(await q('loop').getAttribute('aria-label'),/^Loop/);
    assert(await q('loop').locator('svg').isVisible());
    assert(!await pressed('loop'));
    await q('loop').click();
    assert(await pressed('loop'));
    await capture('loop-on');
    await q('loop').click();
    assert(!await pressed('loop'));
    // Exercise the safe area independently of a scored report.
    for (const id of ['frame-stats','text-overlay']) {
        await q(id).evaluate(n=>n.hidden=false);
        await fit(id);
        await q(id).evaluate(n=>n.hidden=true);
    }
    const original=await p.locator('#originals video').first().elementHandle();
    const position=await q('timeline').inputValue();
    for(const id of ['enlarge','monitor-full']){
        if(id==='enlarge'){
            await q(id).focus();
            await p.keyboard.press('Enter');
            assert(await q(id).evaluate(n=>document.activeElement===n));
        } else await q(id).click();
        await settle();
        assert(await view().getAttribute('data-view'));
        await capture(id);
        await checkKeys(id);
        if(id==='enlarge'){
            for(const [width,height] of [[320,680],[1366,840],[390,844]]){
                await p.setViewportSize({width,height});
                await settle();
                await capture(id+'-'+width);
                await checkKeys(id+'-'+width);
            }
        }
        await q('options-open').click();
        assert(await q('options-view').isVisible());
        await q('options-close').click();
        await view().locator('.monitor-close').click();
        await p.waitForFunction(()=>!document.querySelector('.review').dataset.view);
        assert(await original.evaluate(n=>n.isConnected));
        assert.equal(await q('timeline').inputValue(),position);
        assert(await pressed('mode-wipe') && !await pressed('play'));
    }
    await q('play-b').click();await waitMovie(1);
    await q('mode-wipe').click();await waitMovie(2);
    assert(await pressed('mode-wipe') && await pressed('play'));
    await q('play').click();
    const starts=async()=>Promise.all(['a','b'].map(s=>q('start-'+s).inputValue()));
    const before=await starts();
    await q('timeline').evaluate(n=>{n.value='4000';n.dispatchEvent(new Event('input'));});
    assert.equal(await q('timeline').inputValue(),'4000');
    await q('play').click();
    await p.waitForFunction(()=>document.getElementById('timeline').valueAsNumber>4110);
    await q('play').click();
    assert(Number(await q('timeline').inputValue())<7000);
    assert.deepEqual(await starts(),before);
    await q('rewind').click();
    assert.equal(await q('timeline').inputValue(),'0');
    assert(!await pressed('play') && await pressed('mode-wipe'));
    assert.deepEqual(await starts(),before);
    await q('tape-take-a').selectOption('keep');
    const eject=async yes=>{
        p.once('dialog',d=>yes?d.accept():d.dismiss());
        await q('clear').click();
    };
    assert.equal((await q('clear').innerText()).trim(),'');
    assert.equal(await q('clear').getAttribute('aria-label'),'Eject both decks');
    await eject(false);assert.equal(await count(),2);
    await eject(true);assert.equal(await count(),0);
    assert(await q('eject-a').isDisabled() && await q('eject-b').isDisabled());
    assert(await q('watch').isVisible());
    assert.equal(await q('count').textContent(),'');
    console.log('PASS one Play, explicit Wipe from paused A and playing B, screen settings, view return, Eject all and Cancel');
},'empty');
