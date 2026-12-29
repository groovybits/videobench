// Exercise the real player with the bundled moving card. No file or network access.
const assert=require('node:assert/strict');
const run=require('./browser.cjs');

run(async ({p,click})=>{
  const monitor=p.locator('.review'), size=p.locator('#enlarge');
  const normal=()=>p.waitForFunction(()=>!document.querySelector('.review').dataset.view);
  const view=mode=>p.waitForFunction(v=>document.querySelector('.review').dataset.view===v,mode);
  const frame=()=>p.evaluate(()=>new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(()=>resolve()))));
  const geometry=async()=>{
    await frame();
    const boxes=await p.evaluate(()=>{
      const get=q=>document.querySelector(q).getBoundingClientRect().toJSON();
      return {innerWidth,innerHeight,panel:get('.review'),screen:get('#screen'),stage:get('#stage'),
        strip:get('.review .transport'),key:get('#enlarge'),volume:get('#speaker-level'),bar:get('.monitor-close'),
        scroll:document.querySelector('.review').scrollHeight,
        client:document.querySelector('.review').clientHeight};
    });
    for(const k of ['panel','key','volume','bar','stage']){
      const r=boxes[k];
      assert(r.width>0 && r.height>0 && r.top>=-1 && r.bottom<=boxes.innerHeight+1 &&
        r.left>=-1 && r.right<=boxes.innerWidth+1,k+' '+JSON.stringify(boxes));
    }
    assert(boxes.scroll<=boxes.client+1,JSON.stringify(boxes));
    assert(Math.abs(boxes.strip.bottom-boxes.panel.bottom)<=1,JSON.stringify(boxes));
    assert(boxes.screen.height>=boxes.panel.height-1,'Strip must overlay the picture');
    assert(boxes.strip.width>=boxes.panel.width-1,'Transport should span the monitor');
    // The same control nodes must remain reachable in each monitor layout.
    const groups=await p.locator('.keybank [role="group"]:not(#monitor-tools)').evaluateAll(rows=>rows.map(group=>{
      const parent=group.getBoundingClientRect();
      const keys=Array.from(group.querySelectorAll('button,select,input'));
      const clipped=keys.filter(key=>{
        const r=key.getBoundingClientRect();
        return !r.width || !r.height || r.left<parent.left-1 || r.right>parent.right+1 ||
          r.top<parent.top-1 || r.bottom>parent.bottom+1 ||
          !key.contains(document.elementFromPoint(r.x+r.width/2,r.y+r.height/2));
      });
      return [group.getAttribute('aria-label'),keys.length,clipped.map(key=>key.id)];
    }));
    assert.deepEqual(await p.locator('.soundkeys button').evaluateAll(keys=>keys.map(k=>k.id)),['sound-a','sound-b']);
    assert.deepEqual(groups,[['Playback',4,[]],['Video',4,[]],['Audio',3,[]]]);
    assert(await p.locator('.monitor-close svg').isVisible());
    assert(await p.locator('#enlarge svg').isVisible());
    assert(Math.abs(boxes.stage.width / boxes.stage.height-16/9)<.025, JSON.stringify(boxes));
    return boxes;
  };
  await click('next');
  const pos=await p.locator('#timeline').inputValue();
  await p.locator('#split').focus();
  await p.keyboard.press('ArrowRight');
  const split=await p.locator('#split').inputValue();
  const desktop=!process.env.VIDEOBENCH_WEBKIT;
  if(desktop){
    await click('enlarge');await view('wide');await click('enlarge');await view('full');
    console.log('native fullscreen',await p.evaluate(()=>!!document.fullscreenElement));
    await click('enlarge');await normal();
  }
  await p.evaluate(()=>{
    Object.defineProperty(document,'fullscreenEnabled',{value:false,configurable:true});
    Object.defineProperty(document,'webkitFullscreenEnabled',{value:false,configurable:true});
  });
  for(const [width,height] of [[1440,900],[1180,720],[1051,710],[840,560],[768,1024],[390,844],[390,755],[320,568],[844,390],[667,375],[568,320],[544,320]]){
    await p.setViewportSize({width,height});
    await frame();
    await size.scrollIntoViewIfNeeded();
    await p.locator('#monitor-full').click({trial:true});
    const scroll=await p.evaluate(()=>scrollY);
    assert.equal(await p.locator('.keybank .playback-keys').evaluate(n=>getComputedStyle(n).display),'contents');
    const original=await p.locator('#stage').boundingBox();
    await click('enlarge');await view('wide');
    const big=await geometry();
    assert.equal(await size.getAttribute('aria-label'),'Enter full screen');
    assert(big.stage.width>original.width,JSON.stringify([original,big]));
    await click('enlarge');await view('full');
    const full=await geometry();
    assert.equal(await size.getAttribute('aria-label'),'Restore bench layout');
    assert(full.stage.width>big.stage.width,JSON.stringify([big,full]));
    console.log(width,height,...[original,big.stage,full.stage].map(b=>Math.round(b.width)));
    if(process.env.SHOT_DIR && [1440,390,844].includes(width))
      await p.screenshot({path:process.env.SHOT_DIR+'/'+width+'.png'});
    await click('enlarge');await normal();await frame();
    assert(Math.abs(await p.evaluate(()=>scrollY)-scroll)<3,'Restore the bench scroll position');
    assert.equal(await p.locator('#timeline').inputValue(),pos);
    assert.equal(await p.locator('#split').inputValue(),split);
    assert.equal(await p.locator('#compare').evaluate(n=>!!n.closest('[inert]')),false);
    await click('monitor-full');await view('full');
    await click('monitor-clean');
    await p.waitForFunction(()=>document.querySelector('.review').classList.contains('quiet'));
    if(desktop)await p.mouse.click(width/2,height/2);else await p.touchscreen.tap(width/2,height/2);
    assert.equal(await monitor.evaluate(n=>n.classList.contains('quiet')),false);
    assert.equal(await p.locator('#split').inputValue(),split);
    await p.keyboard.press('Escape');await normal();
    await click('enlarge');await p.keyboard.press('Escape');await normal();
    await click('enlarge');await p.locator('.monitor-close').click();await normal();
  }
  await p.setViewportSize({width:1280,height:800});
  await p.evaluate(()=>{
    Object.defineProperty(document,'fullscreenEnabled',{value:true});
    document.querySelector('.review').requestFullscreen=()=>Promise.reject(new Error('Denied'));
  });
  // Paused review must leave the controls available. In theater, playback
  // hides them without shifting the picture. Focus and pause restore them.
  await click('loop');await click('enlarge');await view('wide');
  await frame();
  const paused=await p.locator('#stage').boundingBox();
  await p.waitForTimeout(2600);
  assert.equal(await monitor.evaluate(n=>n.classList.contains('quiet')),false);
  await click('play');
  await p.waitForFunction(()=>document.querySelector('.review').classList.contains('quiet'));
  assert.deepEqual(await p.locator('#stage').boundingBox(),paused);
  await p.keyboard.press('Tab');
  assert.equal(await monitor.evaluate(n=>n.classList.contains('quiet')),false);
  await click('play');
  assert.equal(await p.locator('#play').getAttribute('aria-pressed'),'false');
  await click('play');await click('enlarge');await view('full');
  await p.waitForFunction(()=>getComputedStyle(document.querySelector('.review .transport')).opacity==='0');
  // The transparent cover takes this first tap so the wipe cannot move.
  if(desktop)await p.mouse.click(640,400);else await p.touchscreen.tap(640,400);
  assert.equal(await p.locator('.transport').evaluate(n=>getComputedStyle(n).opacity),'1');
  await click('mode-b');await click('enlarge');await normal();
  assert.equal(await p.locator('#mode-b').getAttribute('aria-pressed'),'true');
  assert.equal(await p.locator('#play').getAttribute('aria-pressed'),'true');
  await click('play');
});
