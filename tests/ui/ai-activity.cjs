const assert=require('node:assert/strict');
require('./local-player.cjs')(async p=>{
  await p.addInitScript(()=>{
    window.calls=[];
    Object.defineProperty(window,'LanguageModel',{configurable:true,value:{
      async availability(){return 'available'},
      async create({initialPrompts}){return {
        prompt:text=>new Promise((resolve,reject)=>calls.push({resolve,reject,initialPrompts,text})),destroy(){}
      }}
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
  await p.locator('#prompt-settings > summary').click();
  await q('gi-auto-write').check();await waiting(4);await busy(true);
  await q('gi-auto-write').uncheck();await busy(false);
  await q('prompt-task').selectOption({label:'Draft a post'});
  const instructions=await q('prompt-instructions').inputValue();
  assert(instructions.length<=await q('prompt-instructions').evaluate(el=>el.maxLength));
  assert.match(instructions,/scores from coverage/);
  assert.match(await q('prompt-status').textContent(),/Nothing is posted/);
  assert((await q('prompt-preview').textContent()).includes(instructions));
  await q('gi-auto-write').check();
  await q('gi-read').evaluate(el=>el.click());
  await p.waitForTimeout(650); // longer than the automatic summary debounce
  assert.equal(await p.evaluate(()=>calls.length),4,'drafting requires an explicit request');
  await q('gi-read').click(); await waiting(5);
  const {prompt,text}=await p.evaluate(()=>({prompt:calls[4].initialPrompts[0].content,text:calls[4].text}));
  assert(prompt.includes(instructions));
  assert.match(text,/Preview matched/);
  assert.doesNotMatch(text,/https?:|file:|data:image|\.mp4|\.mov/i);
  const draft='We compared the matched pictures. The preview alone cannot establish picture quality.';
  await p.evaluate(d=>calls[4].resolve(d),draft); await busy(false);
  await q('gi-from').filter({hasText:/Post draft/}).waitFor();
  assert.equal(await q('gi-advice').textContent(),draft);
  await q('gi-auto-write').uncheck();
  await p.locator('#external-review > summary').click();
  await q('external-task').selectOption({label:'Draft a post'});
  assert.equal(await q('external-question').inputValue(),instructions);
  assert.equal(await q('external-images').isChecked(),false);
  assert.equal(await q('external-confirm').isChecked(),false);
  assert(await q('external-send').isDisabled());
  assert.equal(await p.evaluate(()=>calls.length),5);
  console.log('PASS optional post task, preview, manual generation, review label and external consent');
  console.log('PASS mock model, tab geometry, busy state, cancel/late, failure, completion, reduced motion, automatic summary opt-in/out');
},'empty');
