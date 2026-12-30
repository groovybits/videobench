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
 return {async prompt(){trace.push('prompt');if(kind==='failed')throw Error('fake-private-name.mov');if(kind==='timeout')return new Promise(()=>{});return window.testReply;},destroy(){trace.push('destroy')}}}}});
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
 assert.deepEqual(external,[]);
 assert.deepEqual(errors,[]);
 console.log('PASS',cases.length,'controlled browser states, measured 137 preserved, no external routes.');
 }finally{await browser.close()}
}
run(process.env.VIDEOBENCH_WEBKIT==='1').catch(e=>{console.error(e.message.slice(0,500));process.exitCode=1});
