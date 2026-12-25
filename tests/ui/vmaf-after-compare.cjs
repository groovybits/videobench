// Auto scoring accepts only the finished File pair. Exercise the real browser
// worker on the generated gapped pair, plus an unresolved native picker grant.
const assert = require('node:assert/strict');
require('./local-player.cjs')(async (page,fixture)=>{
  await page.evaluate(()=>{
    const picker=document.createElement('input');
    picker.type='file';picker.multiple=true;picker.id='auto-fixtures';
    document.body.append(picker);
  });
  await page.locator('#auto-fixtures').setInputFiles([fixture('a.mp4'),fixture('b.mp4')]);
  const result=await page.evaluate(async()=>{
    const {mountVmaf}=await import('./quality.js');
    const el=id=>document.getElementById('vmaf-'+id);
    const [a,b]=document.getElementById('auto-fixtures').files;
    const localFiles={a,b};
    let ready=false, scan=false, calls=0, last;
    const settings={localFiles,ready:()=>ready,pause:()=>{},hasScan:()=>scan,onSummary:value=>{last=value;}};
    const {align}=await import('./engine/framealign.js?v=studio0718');
    const api=mountVmaf({...settings,match:async (samples,signal)=>{
      calls++;
      return align(...samples,{signal});
    }});
    const blocked=await api.runAfterCompare();
    scan=true;ready=true;
    const fields=await api.runAfterCompare();
    scan=false;
    // The fixtures lack tags. This declaration is deliberately explicit.
    el('assume').checked=true;
    const pending=api.runAfterCompare();
    const busy=await api.runAfterCompare();
    const success=await pending;
    if (!success) throw Error(el('state').textContent);
    const summary=api.summary(), notification=last;
    el('close').click();
    const cached=await api.runAfterCompare();
    el('close').click();
    ready=false;
    const hidden=api.summary();
    ready=true;
    const original=localFiles.b;
    localFiles.b=new File([original],original.name);
    api.changed();
    const cleared=last;
    const cancelled=api.runAfterCompare();
    if (el('view').open || el('cancel').hidden) throw Error('Expected inline cancel');
    el('cancel').click();
    const stopped=await cancelled;
    el('close').click();
    let release, nativeCalls=0;
    const selected={a:Promise.resolve(true),b:new Promise(resolve=>{release=resolve;})};
    const native=mountVmaf({...settings,selected,desktop:{postMessage:async({op})=>{
      if (op==='vmaf') nativeCalls++;
      return false;
    }}});
    const stale=native.runAfterCompare();
    selected.b=Promise.resolve(true);
    release(true);
    const changed=await stale;
    return {blocked,fields,busy,success,cached,calls,summary,notification,hidden,cleared,stopped,changed,nativeCalls};
  });
  assert.deepEqual([result.blocked,result.fields,result.busy,result.stopped,result.changed],Array(5).fill(false));
  assert(result.success && result.cached);
  assert.equal(result.calls,1);
  assert.equal(result.nativeCalls,0);
  assert.equal(result.cleared,null);
  assert.equal(result.hidden,null);
  assert.deepEqual(result.notification,result.summary);
  const {referenceCount,candidateCount,count,hlg,text,means}=result.summary;
  assert.deepEqual([referenceCount,candidateCount,hlg],[48,47,false]);
  assert(count>0 && count<=47);
  assert(['neg','legacy','v1'].every(key=>Number.isFinite(means[key])));
  assert(text.includes('A '+count+'/48 · B '+count+'/47 scored'));
  console.log('PASS local opt-in, score cache, coverage, gates, cancellation and picker change.',text);
});
