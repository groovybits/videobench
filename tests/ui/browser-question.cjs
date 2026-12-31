// Generated transport scan, a controlled LanguageModel and intercepted assets.
// Set VIDEOBENCH_WEBKIT=1 for narrow touch layout. No model download or service.
const fs=require('node:fs'),{resolve,extname}=require('node:path'),{chromium,webkit}=require('playwright'),assert=require('node:assert/strict');
const mime={'.html':'text/html','.mjs':'application/javascript','.js':'application/javascript','.css':'text/css','.svg':'image/svg+xml','.wasm':'application/wasm','.json':'application/json','.png':'image/png','.jpg':'image/jpeg','.webp':'image/webp'};
const base=resolve(__dirname,'../..'),origin='http://127.0.0.1:19173';
async function run(wk) {
 const engine=wk?webkit:chromium;
 const browser=await engine.launch({executablePath:wk?process.env.WEBKIT_PATH:process.env.CHROME_PATH,headless:true,...wk?{}:{args:['--disable-background-networking','--disable-sync','--disable-component-update','--no-first-run','--host-resolver-rules=MAP * ~NOTFOUND']}});
 try {
 const p=await browser.newPage({isMobile:wk,hasTouch:wk,viewport:wk?{width:390,height:848}:{width:1180,height:920},serviceWorkers:'block',acceptDownloads:false});
 p.setDefaultTimeout(6000);
 const external=[],errors=[];
 p.on('pageerror',e=>errors.push(e.name));
 await p.route('**/*',r=>{
 const u=new URL(r.request().url()),f=resolve(base,'.'+u.pathname+(u.pathname.endsWith('/')?'index.html':''));
 if(u.origin!==origin ||r.request().method()!=='GET'){external.push(u.origin===origin?'local upload':'other');return r.abort()}
 if(!f.startsWith(base+'/lab/')||!fs.existsSync(f)||!fs.statSync(f).isFile())return r.abort();
 return r.fulfill({path:f,contentType:mime[extname(f)]||'application/octet-stream'});
 });
 await p.addInitScript(()=>{
 // Accelerate only the simulated browser timeout.
 const timer=window.setTimeout.bind(window);
 window.setTimeout=(fn,d,...args)=>timer(fn,d===30000 && window.kind==='timeout'?20:d,...args);
 window.trace=[];window.kind='normal';window.testReply='';
 Object.defineProperty(globalThis,'LanguageModel',{configurable:true,value:{
 async availability(){trace.push('check');return ['downloadable','unavailable','downloading'].includes(kind)?kind:'available'},
 async create(){trace.push('create');if(kind==='denied')throw new DOMException('fake-private-name.mov','NotAllowedError');
 return {async prompt(message){window.lastPrompt=message;trace.push('prompt');if(kind==='failed')throw Error('fake-private-name.mov');if(kind==='timeout')return new Promise(()=>{});return window.testReply;},destroy(){trace.push('destroy')}}}}});
 });
 console.log(wk?'WebKit':'Chrome',browser.version());
 const q=id=>p.locator('#'+id);
 await p.goto(origin+'/lab/videobench/',{waitUntil:'domcontentloaded'});await p.locator('#show-tapes:enabled').waitFor({state:'attached'});
 // Generated null packets need no external clip or encoder.
 const buffer=Buffer.alloc(137*188,255);for(let i=0;i<buffer.length;i+=188)buffer.set([0x47,0x1f,0xff,0x10],i);
 await q('ts-scan-a').setInputFiles({name:'generated.ts',mimeType:'video/mp2t',buffer});await q('report-mux-a').filter({hasText:'137 packets'}).waitFor({state:'attached'});
 await q('tab-gsi').click();
 if (await q('gi-model').inputValue()!=='local') await q('gi-model').selectOption('local');
 const cases=[
 ['good','The scan counted 137 packets.',/Verify/],
 ['list','1. Inspect the packet map.\n2. Check continuity counters.',/Verify/],
 ['invented','The scan counted 138 packets.',/not be verified/],
 ['unit','The scan counted 137 programs.',/not be verified/],
 ['unrelated','The weather is nice.',/not be verified/],
 ['privacy','',/Kept private/],
 ['downloadable','',/Download the browser model/],
 ['downloading','',/is downloading/],
 ['unavailable','',/unavailable here/],
 ['denied','',/could not start/],
 ['failed','',/Writing failed/],
 ['empty','',/no text/],
 ['timeout','',/timed out/],
 ['again','Inspect the packet map.',/Verify/],
 ];
 for(const [id,reply,re] of cases){
 await p.evaluate(({id,reply})=>{window.kind=id;window.testReply=reply;window.trace=[]},{id,reply});
 await q('gsi-question').fill(id==='privacy'?'Can you explain this .ts file?':'How many packets were scanned?');
 await q('gi-read').click();await p.waitForFunction(()=>!document.querySelector('#gi-read').disabled);
 const [status,advice,trace]=await p.evaluate(()=>[document.querySelector('#gi-status').textContent,document.querySelector('#gi-advice').textContent,window.trace]);
 assert.match(status,re,id);
 assert.match(advice.split('\n\nBrowser suggestion · ')[0],/137 packets/);assert.doesNotMatch(status+advice,/138|137 programs|weather|fake-private/);
 assert.equal(advice.includes('\n\nBrowser suggestion · '),['good','again','list'].includes(id));
 if(id==='privacy')assert.deepEqual(trace,[]);
 if(id==='list')assert.match(advice,/• Inspect the packet map\.\n• Check continuity counters\./);
 if(id==='timeout')assert.deepEqual(trace,['check','create','prompt','destroy']);
 }
 // The player reads the bundled two-counter fixture itself. Only the
 // installed writer and its replies are controlled. A remains loaded.
 await q('tab-ts').click();
 const tape=resolve(base,'lab/videobench/candle-example-297.ts');
 await q('ts-scan-b').setInputFiles(tape);
 await q('report-mux-b').filter({hasText:'2 CC · 3 TEI'}).waitFor({state:'attached'});
 const report=await q('report-mux-b').textContent();
 assert.match(report,/297 packets/);
 console.log('Scan',report);
 await q('tab-gsi').click();
 if (!await q('gi-review').evaluate(e=>e.open)) await p.locator('#gi-review>summary').click();
 const question='How many continuity errors and TEI flags are in Tape B?';
 const measurement='Tape B · 2 continuity errors · 3 transport error indicators · 297 packets scanned.';
 for (const mode of ['standard','local',...wk?[]:['candle']]) {
  await q('gi-model').selectOption(mode);
  for (const [prompt,expected] of [
   ['How many packets were lost on the network on Tape B?',measurement+' Network loss cannot be determined'],
   ['What does VMAF stand for?','VMAF stands for Video Multi-Method Assessment Fusion.']
  ]) {
   await p.evaluate(()=>{window.trace=[];window.lastPrompt=null;});
   await q('gsi-question').fill(prompt);
   await q('gi-read').click();
   await p.waitForFunction(()=>!document.querySelector('#gsi-question').readOnly);
   assert(await q('gi-advice').isVisible());
   assert((await q('gi-advice').textContent()).startsWith(expected),mode);
   assert.equal(await q('gi-status').textContent(),'No model request was sent.');
   assert.deepEqual(await p.evaluate(()=>[window.trace,window.lastPrompt]),[[],null]);
  }
 }
 await q('gi-model').selectOption('local');
 console.log('PASS deterministic answers before model selection, both decks loaded');
 const good='Tape B has 2 continuity errors and 3 TEI flags in 297 packets.';
 for (const [id,field,reply] of [
  ['whole','',good],['focused','transport.b',good],
  ['abbreviated','transport.b','Tape B has 2 CC errors and 3 TEI flags.'],
  ['teiFirst','transport.b','Tape B shows 3 TEI flags and 2 continuity errors.'],
  ['wrongOrder','transport.b','Tape B shows 2 TEI flags and 3 CC errors.'],
  ['repeated','transport.b','Tape B has 2 CC errors and 2 CC errors.'],
  ['swapped','transport.b','Tape B has 3 continuity errors and 2 TEI flags in 297 packets.'],
  ['loss','transport.b',good+' This proves packets were lost.'],
  ['other','transport.b',good.replace('Tape B','Tape A')],
  ['unavailable','transport.b','']
 ]) {
  await q('reading-choice').selectOption(field);
  await p.evaluate(({id,reply})=>{window.kind=id;window.testReply=reply;window.trace=[];window.lastPrompt=null},{id,reply});
  await q('gsi-question').fill(question);
  await q('gi-read').click();
  await p.waitForFunction(()=>!document.querySelector('#gsi-question').readOnly);
  const [status,advice,trace,prompt]=await p.evaluate(()=>[document.querySelector('#gi-status').textContent,
   document.querySelector('#gi-advice').textContent,window.trace,window.lastPrompt]);
  const accepted=['whole','focused','abbreviated','teiFirst'].includes(id);
  console.log('Controlled',id,status,trace.join('/'),advice);
  assert.equal(advice,measurement+(accepted?'\n\nBrowser suggestion · '+reply:''),id);
  assert.match(status,accepted?/Verify/:id==='unavailable'?/unavailable here/:/not be verified/,id);
  assert.deepEqual(trace,id==='unavailable'?['check']:['check','create','prompt','destroy'],id);
  assert.equal(prompt,id==='unavailable'?null:'Measured evidence:\n'+measurement+'\nQuestion: '+question,id);
  assert.equal(await q('report-mux-b').textContent(),report);
  assert.match(await q('report-mux-a').textContent(),/137 packets/);
 }
 assert.deepEqual(external,[]);
 assert.deepEqual(errors,[]);
 console.log('PASS',cases.length,'controlled browser states, measured 137 preserved, no external routes.');
 }finally{await browser.close()}
}
run(process.env.VIDEOBENCH_WEBKIT==='1').catch(e=>{console.error(e.message.slice(0,500));process.exitCode=1});
