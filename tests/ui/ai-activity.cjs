const assert=require('node:assert/strict');
require('./local-player.cjs')(async p=>{
  await p.addInitScript(()=>{
    window.calls=[];
    Object.defineProperty(window,'LanguageModel',{configurable:true,value:{
      async availability(){return 'available'},
      async create(){return {prompt:()=>new Promise((resolve,reject)=>calls.push({resolve,reject})),destroy(){}}}
    }});
  });
  await p.reload();
  const q=id=>p.locator('#'+id);
  const icon=p.locator('#tab-gsi .ai-brain');
  const anim=()=>icon.evaluate(el=>getComputedStyle(el).animationName);
  const busy=expected=>p.waitForFunction(b=>document.getElementById('tab-gsi').getAttribute('aria-busy')===(b?'true':null),expected);
  const geometry=()=>q('tab-gsi').boundingBox();
  const waiting=n=>p.waitForFunction(n=>window.calls.length>=n,n);
  await require('./test-card.cjs')(p);
  await q('results').waitFor({timeout:20000});
  await q('tab-gsi').click();
  await q('gi-model').selectOption('local');
  if(await q('gi-auto-write').isChecked())await q('gi-auto-write').uncheck();
  assert.equal(await icon.count(),1);
  assert.equal(await anim(),'none');
  const before=await geometry();
  await q('gi-read').click(); await waiting(1); await busy(true);
  assert.equal(await anim(),'ai-brain-bounce');
  assert.deepEqual(await geometry(),before);
  assert.match(await q('gi-status').innerText(),/Asking/);
  await q('gi-cancel').click(); await busy(false);
  assert.equal(await anim(),'none');
  await q('gi-read').click();await waiting(2);await busy(true);
  await p.evaluate(()=>calls[0].resolve('old unused response'));
  await busy(true);
  await p.evaluate(()=>calls[1].reject(new Error('test error')));await busy(false);
  await p.emulateMedia({reducedMotion:'reduce'});
  await q('gi-read').click(); await waiting(3); await busy(true);
  assert.equal(await anim(),'none');
  await p.evaluate(()=>calls[2].resolve('Inspect a gap to see both neighboring pictures.'));await busy(false);
  await q('gi-auto-write').check();await waiting(4);await busy(true);
  await q('gi-auto-write').uncheck();await busy(false);
  console.log('PASS mock model, tab geometry, busy state, cancel/late, failure, completion, reduced motion, automatic summary opt-in/out');
},'empty');
