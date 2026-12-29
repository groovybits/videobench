// Isolate the monitor in the actual player markup. No bench runtime, workers,
// source files or results. Only the presentation clock and two test fields.
const assert = require('node:assert/strict');
const {readFileSync} = require('node:fs');
const {join,resolve} = require('node:path');
const {chromium,webkit} = require('playwright');

const webkitRun = process.env.VIDEOBENCH_WEBKIT === '1';
const engine = webkitRun ? 'webkit' : 'chrome';
const shots = process.env.VIDEOBENCH_SCREENSHOTS;
const root = resolve('lab/videobench');
const url = 'http://127.0.0.1/videobench/';
const html = readFileSync(join(root,'index.html'),'utf8').replace(/<script\b[^>]*>[\s\S]*?<\/script>/gi,'');

async function run() {
    const browser = webkitRun ? await webkit.launch({executablePath:process.env.WEBKIT_PATH}) :
        await chromium.launch({executablePath:process.env.CHROME_PATH,args:['--mute-audio','--disable-background-networking','--disable-extensions']});
    try {
        const width = Number(process.env.VIDEOBENCH_WIDTH || 390);
        const p = await browser.newPage({viewport:{width,height:844},isMobile:true,hasTouch:true,serviceWorkers:'block'});
        p.setDefaultTimeout(6000);
        const issues = [];
        p.on('pageerror',error=>issues.push(error.message));
        p.on('worker',worker=>issues.push('Unexpected worker '+worker.url()));
        // Fulfil every request from disk. The URL gives ES modules a consistent origin.
        await p.route('**/*',route=>{
            const request=route.request(), {origin,pathname}=new URL(request.url());
            if(request.method()==='GET' && origin===new URL(url).origin) {
                if(pathname==='/videobench/')return route.fulfill({body:html,contentType:'text/html; charset=utf-8'});
                if(pathname==='/videobench/scopes.js' || /^\/videobench\/[\w-]+\.css$/.test(pathname))
                    return route.fulfill({path:join(root,pathname.slice('/videobench/'.length))});
                if(request.resourceType()==='image' || pathname==='/videobench/studio-icon.png')return route.fulfill({status:204,body:''});
            }
            issues.push('Unexpected request '+pathname);
            return route.abort();
        });
        await p.clock.install({time: new Date('2026-01-01T00:00:00Z')});
        await p.clock.pauseAt(new Date('2026-01-01T00:00:02Z'));
        await p.goto(url);
        await p.evaluate(async()=>{
            const {transport,paintPreview}=await import('./scopes.js');
            const el=id=>document.getElementById(id);
            const canvas=el('image'), ctx=canvas.getContext('2d',{willReadFrequently:true});
            const steps=Array.from({length:32},(_,n)=>({elapsed:n*100000}));
            const a=ctx.createImageData(canvas.width,canvas.height);
            const b=ctx.createImageData(canvas.width,canvas.height);
            for(let y=0;y<a.height;y++)for(let x=0;x<a.width;x++){
                const at=(y*a.width+x)*4;
                const grid=x%32===0 || y%30===0;
                a.data.set([40,40,40,255],at);
                b.data.set(grid?[48,48,48,255]:[42,43,44,255],at);
            }
            const trace=window.monitorTrace={position:0,changes:[],seeks:[]};
            function repaint() {
                const mode=player.view();
                el('wipe').hidden=mode!=='wipe';
                trace.painted=paintPreview(ctx,a,b,mode,50,true);
                ctx.fillStyle='#e5fbff';
                ctx.font='bold 14px monospace';
                ctx.fillText('SYNTHETIC DISPLAY',15,98);
                ctx.fillStyle='#61e7cf';
                ctx.fillRect(16+trace.position*9,114,9,12);
            }
            function seek(n) {
                trace.position=n;
                trace.seeks.push(n);
                const timeUs=steps[n].elapsed;
                // The controls need only timestamps and a ready flag.
                player.draw({timeUs},{timeUs},true,n);
                for(const deck of ['a','b'])
                    el('clock-'+deck).textContent=deck.toUpperCase()+' '+(n+1)+' · '+(timeUs/1e6).toFixed(3)+' s';
                el('timeline').value=n+1;
                el('prev').disabled=n===0;
                el('next').disabled=n===steps.length-1;
                el('position').textContent='Test '+(n+1)+' / '+steps.length;
                repaint();
            }
            el('bay-scopes').hidden=true;
            el('empty').hidden=el('compare').hidden=true;
            el('clear').disabled=false;
            el('timeline').disabled=false;
            el('timeline').max=steps.length;
            const player=transport({getResult:()=>null,getReview:()=>({steps}),files:{},levels:{preview(){}},
                seek,wipe:repaint,playbackChanged:()=>trace.changes.push(player.view())});
            player.labelControls();
            seek(0);
            document.querySelector('.review').scrollIntoView({block:'center',behavior:'instant'});
        });
        const log=[];
        async function check(phase,playing,mode='delta') {
            const state=await p.evaluate(()=>{
                const el=id=>document.getElementById(id);
                const pressed=id=>el(id).getAttribute('aria-pressed')==='true';
                const keys=['play','watch'].filter(id=>el(id).getClientRects().length);
                const views=['delta','wipe','a','b'].filter(id=>pressed('mode-'+id));
                const {position,painted}=window.monitorTrace;
                return {keys,position,painted,views,playing:pressed('play'),label:el('play').getAttribute('aria-label'),
                    delta:el('mode-delta').textContent,clocks:['clock-a','clock-b'].map(id=>el(id).textContent),
                    symbol:el('play').textContent,after:getComputedStyle(el('play'),'::after').content,tag:document.querySelector('.screen-mode').textContent,
                    pixel:Array.from(el('image').getContext('2d').getImageData(10,10,1,1).data)};
            });
            log.push({phase,...state});
            assert.deepEqual(state.keys,['play'],phase);
            assert.equal(state.delta,'Δ×8',phase);
            assert.deepEqual(state.clocks,['A','B'].map(deck=>deck+' '+(state.position+1)+' · '+(state.position/10).toFixed(3)+' s'),phase);
            assert.equal(state.playing,playing,phase);
            assert.equal(state.label,playing?'Pause playback':'Play all pictures',phase);
            assert.equal(state.symbol,playing?'Ⅱ':'▶',phase);
            assert.equal(state.after,'none',phase);
            assert.deepEqual(state.views,[mode],phase);
            assert.equal(state.painted,mode,phase);
            assert.deepEqual(state.pixel,mode==='delta'?[16,24,32,255]:[40,40,40,255],phase);
            assert.match(state.tag,mode==='delta'?/DIFF\s+×8/:/^A\/B$/);
            return state.position;
        }
        await p.locator('#mode-delta').click();
        assert.equal(await check('selected',false),0);
        await p.locator('#play').click();
        await p.clock.runFor(550);
        const mid=await check('play',true);
        if(shots)await p.locator('.review').screenshot({path:join(shots,engine+'-'+width+'-playing.png')});
        assert(mid>0 && mid<31);
        await p.locator('#play').click();
        await p.clock.runFor(400);
        assert.equal(await check('paused',false),mid);
        const layout=await p.evaluate(()=>{
            const rows={};
            for(const id of ['clock-a','clock-b','play','mode-delta','mode-wipe','clear','options-open','enlarge','monitor-full']){
                const el=document.getElementById(id),r=el.getBoundingClientRect();
                const hit=document.elementFromPoint(r.x+r.width/2,r.y+r.height/2);
                const svg=el.querySelector('svg'),box=svg?.getBoundingClientRect();
                rows[id]={x:r.x,y:r.y,w:r.width,h:r.height,text:el.textContent.trim(),
                    inside:r.left>=0 && r.right<=innerWidth+1 && r.top>=0 && r.bottom<=innerHeight+1,
                    hit:el.contains(hit),inTools:!!el.closest('#screen #monitor-tools'),svg:svg && {
                        width:box.width,height:box.height,cy:box.y+box.height/2,visible:getComputedStyle(svg).visibility==='visible'
                    }};
            }
            return {width:innerWidth,theme:document.body.dataset.finish,rows};
        });
        console.log(JSON.stringify({engine,version:browser.version(),layout}));
        if(shots)await p.locator('.review').screenshot({path:join(shots,engine+'-'+width+'-delta.png')});
        assert.equal(layout.theme,'silver');
        assert.equal(layout.width,width);
        for(const [id,r] of Object.entries(layout.rows)){
            assert(r.w>0 && r.h>0 && r.inside,id+' should be visible');
            if(!id.startsWith('clock-'))assert(r.hit,id+' should be reachable');
            if(['options-open','enlarge','monitor-full'].includes(id)){
                assert(r.inTools && r.svg && r.svg.visible && r.svg.width>0 && r.svg.height>0,id+' icon in picture tools');
                assert(Math.abs(r.svg.cy-layout.rows['options-open'].svg.cy)<1,id+' icon alignment');
            }
        }
        const {rows}=layout;
        const a=rows['clock-a'],b=rows['clock-b'];
        assert(a.x+a.w<=b.x+1 || a.y+a.h<=b.y+1,'Separate clock readouts');
        await p.locator('#play').click();
        await p.clock.runFor(3200);
        assert.equal(await check('ended',false),31);
        await p.locator('#play').click();
        assert.equal(await check('replay',true),0);
        await p.clock.runFor(450);
        await p.locator('#play').click();
        const replay=await check('replay paused',false);
        assert(replay>0 && replay<31);
        const trace=await p.evaluate(()=>window.monitorTrace);
        assert(trace.changes.length && trace.changes.every(s=>s==='delta'));
        await p.locator('#mode-wipe').click();
        assert.equal(await check('explicit wipe',false,'wipe'),replay);
        assert.deepEqual(issues,[]);
        console.log(JSON.stringify({engine,log,trace,issues}));
    } finally {
        await browser.close();
    }
}
run().catch(e=>{console.error(e);process.exitCode=1});
