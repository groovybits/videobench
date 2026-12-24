// Changing graph readings must never resize the monitor or push a control away.
// The standard browser harness intercepts all requests and supplies generated clips.
const assert = require('node:assert/strict');
const run = require('./browser.cjs');

run(async ({p}) => {
  const errors = [];
  for (const [width,height] of [[1440,800],[1280,720],[390,844],[320,650]]) {
    await p.setViewportSize({width,height});
    const report = await p.evaluate(async () => {
      const at = q => document.querySelector(q);
      const frame = () => new Promise(r => requestAnimationFrame(r));
      const slider = at('#timeline');
      const out = [];
      const changed = new Set();
      for (const name of ['picture','levels','cadence','sync','audio','scopes','streams','gsi','report']) {
        at(name === 'levels' ? '.pv-picture' : '#tab-'+name).click();
        window.scrollTo(0,0);
        await frame();
        await frame();
        const bay = at('.bay:not([hidden])');
        const targets = [at('#screen'),at('#play'),at('.review'),bay,
          ...bay.querySelectorAll('canvas, input, button, summary')].filter(el=>el.offsetHeight);
        const labels = [...bay.querySelectorAll('.pa-note,.pv-values,.cd-time,.trace figcaption span')];
        // Compare the left and right edges of the actual changing fields.
        // A fixed card alone can hide a wandering clock or a shifting unit.
        const fields = [...document.querySelectorAll('.bench-digits')].filter(el=>el.offsetWidth);
        if (!fields.length) changed.add(name+' missing readout fields');
        const anchors = fields.map(el=>el.getBoundingClientRect());
        const readings = new Set();
        const check = () => {
          const boxes = targets.map(el => el.getBoundingClientRect());
          const panel = boxes[3];
          for (const [i,el] of fields.entries()) {
            const rect=el.getBoundingClientRect();
            if (!el.isConnected || ['left','top','right'].some(k=>Math.abs(rect[k]-anchors[i][k])>.5))
              changed.add(name+' moving field '+el.parentElement?.className+' '+i);
          }
          if (document.documentElement.scrollWidth>innerWidth+1 || bay.scrollWidth>bay.clientWidth+1 ||
              bay.scrollHeight>bay.clientHeight+1) changed.add(name+' overflow');
          for (const el of labels) {
            if (el.scrollWidth>el.clientWidth+1 && el.clientWidth) changed.add(name+' label overflow');
          }
          readings.add(labels.map(el=>el.textContent).join('/'));
          return boxes.map((box,i) => {
            if (i>3 && (box.left < panel.left-1 || box.right > panel.right+1 ||
                box.top < panel.top-1 || box.bottom > panel.bottom+1))
              changed.add(name+' control outside panel');
            return [box.top,box.bottom];
          });
        };
        const samples = [];
        if (name === 'picture') {
          at('#rewind').click();
          samples.push(check());
          at('#play').click();
          const deadline = performance.now()+3500;
          while (+slider.value < 4 && performance.now()<deadline) {
            await frame();
            samples.push(check());
          }
          if (+slider.value < 4) changed.add('playback did not advance');
          at('#rewind').click();
        }
        // Also step deterministically through first, changing, two-digit and final readings.

        for (const i of [1,2,3,9,10,11,12,13,20,23]) {
          slider.value = String(i);
          slider.dispatchEvent(new Event('input',{bubbles:true}));
          samples.push(check());
        }
        if (['picture','levels','cadence','sync'].includes(name) && readings.size<2)
          changed.add(name+' readout did not advance');
        const delta = a => Math.max(...a) - Math.min(...a);
        const shifts = targets.map((el,i)=>Math.max(...[0,1].map(k=>delta(samples.map(v=>v[i][k])))));
        const px = n=>Math.round(n*10)/10;
        const max = Math.max(...shifts);
        if (max>0.5) changed.add(name+' moved '+px(max)+'px');
        out.push([name,px(shifts[0]),px(shifts[1]),px(max)]);
      }
      return {out,errors:[...changed]};
    });
    console.log(width, 'monitor / play / largest movement (px)', JSON.stringify(report.out));
    errors.push(...report.errors.map(msg=>width+' '+msg));
  }
  assert.deepEqual(errors,[]);
});
