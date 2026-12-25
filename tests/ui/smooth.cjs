// Deterministic presentation test on the generated demo. No CPU or refresh-rate thresholds.
const assert = require('node:assert/strict');
const run = require('./browser.cjs');

run(async ({p,click,text,requests}) => {
  const selected = () => p.locator('.selector [aria-selected="true"]').getAttribute('id');
  const initial = await selected();
  // Select Report explicitly so the same measurements can be collected on older builds.
  await click('tab-report');
  await click('rewind');
  await p.locator('#speed').selectOption('2');
  await p.locator('#speaker-level').evaluate(el => {
    el.value = '0';
    el.dispatchEvent(new Event('input'));
  });
  await click('sound-b');
  const probe = await p.evaluate(() => {
    const el = id => document.getElementById(id);
    const ops = window.smoothOps = {scopeWrites:0,stripFills:0,labels:[]};
    const ctx = CanvasRenderingContext2D.prototype;
    const saved = {};
    for (const name of ['fillText','putImageData','clearRect','fillRect','drawImage']) {
      saved[name] = ctx[name];
      ctx[name] = function(...args) {
        if (this.canvas.closest?.('#instruments')) {
          ops.scopeWrites++;
          if (name === 'fillText') ops.labels.push(args[0]);
        }
        if (name === 'fillRect' && this.canvas.id?.startsWith('strip-')) ops.stripFills++;
        return saved[name].apply(this,args);
      };
    }
    window.restoreSmooth = () => Object.assign(ctx,saved);
    const raf = window.requestAnimationFrame, cancel = window.cancelAnimationFrame;
    const now = Object.getOwnPropertyDescriptor(performance,'now');
    const callbacks = new Map();
    let id = 0, time = performance.now();
    const start = time;
    const samples = [];
    try {
      Object.defineProperty(performance,'now',{configurable:true,value:()=>time});
      window.requestAnimationFrame = fn => { callbacks.set(++id,fn); return id; };
      window.cancelAnimationFrame = key => callbacks.delete(key);
      el('play').click();
      // A 400 ms pause at 2x should land at 800 ms of media, with 50 ms left.
      // At 1126 ms the missing A picture holds the prior pair until 1250 ms.
      for (const ms of [400,438,501,563,626,751]) {
        time = start + ms;
        const batch = [...callbacks.values()];
        callbacks.clear();
        for (const fn of batch) fn(time);
        samples.push({ms, pair:+el('timeline').value, note:el('speaker-note').textContent});
      }
    } finally {
      if (el('play').getAttribute('aria-pressed') === 'true') el('play').click();
      window.requestAnimationFrame = raf;
      window.cancelAnimationFrame = cancel;
      if (now) Object.defineProperty(performance,'now',now);
      else delete performance.now;
    }
    return {samples,scopeWrites:ops.scopeWrites,stripFills:ops.stripFills};
  });
  await click('sound-off');
  const lastClock = await text('counter-a');
  await p.evaluate(()=>{window.smoothOps.labels=[];});
  await p.locator('#tab-report').press('ArrowRight');
  const afterArrow = await selected();
  assert.equal(afterArrow,'tab-ratings');
  await p.locator('#tab-ratings').press('ArrowRight');
  assert.equal(await selected(),'tab-gsi');
  await p.locator('#tab-gsi').press('ArrowRight');
  await p.evaluate(() => new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(()=>resolve()))));
  const refreshed = await p.evaluate(clock => {
    window.restoreSmooth();
    return window.smoothOps.labels.includes(clock);
  },lastClock);
  console.log(JSON.stringify({initial,afterArrow,refreshed,lastClock,...probe}));
  assert.equal(initial,'tab-report');
  assert.equal(await selected(),'tab-scopes');
  assert.equal(probe.scopeWrites,0,'hidden scopes painted during playback');
  assert(refreshed,'scopes did not paint the latest selected clock on activation');
  assert(probe.stripFills<=2*probe.samples.length+2,'static strip was repainted for every sample');
  assert.deepEqual(probe.samples.map(s=>s.pair),[7,8,9,9,10,12]);
  for (const s of probe.samples.slice(0,4)) assert.doesNotMatch(s.note,/timing jump/);
  for (const s of probe.samples.slice(4)) assert.match(s.note,/1 timing jump$/);
  await click('tab-report');
  await click('rewind');
  const manual = await p.evaluate(() => {
    const el = id => document.getElementById(id);
    const rows=[];
    while (rows.length<24) {
      rows.push([+el('timeline').value,el('counter-a').textContent,el('counter-b').textContent]);
      if (el('next').disabled) break;
      el('next').click();
    }
    return rows;
  });
  assert.equal(manual.length,23);
  const stamp = i=>'00:0'+(i*.125).toFixed(3);
  for (const [i,row] of manual.entries()) assert.deepEqual(row,[i+1,stamp(i+(i>=9?1:0)),stamp(i)]);
  assert.equal(await text('count'),'23');
  assert.deepEqual(requests,[]);
  console.log('PASS catch-up, one real timing jump, hidden rack, cached strips and all 23 manual pairs.');
});
