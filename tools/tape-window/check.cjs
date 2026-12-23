// Run with Playwright and the staged gallery root. All requests are intercepted.
const {chromium}=require('playwright');
const assert=require('node:assert/strict');
const fs=require('node:fs'),path=require('node:path');
const bench=path.resolve(__dirname,'../../lab');
const root=path.resolve(process.argv[2]);
const base='https://ensomnia.net/hls-video-gallery/';
async function withShelf(test) {
 const browser=await chromium.launch({headless:true,executablePath:process.env.CHROME,args:['--mute-audio']});
 try {
 const context=await browser.newContext({serviceWorkers:'block',viewport:{width:1440,height:900}}),requests=[],errors=[];
 await context.route('**/*',route=>{
   const req=route.request(), u=new URL(req.url());
   const match=u.pathname.match(/^\/(lab|hls-video-gallery)\/(.*)$/);
   if(!match||u.origin!=='https://ensomnia.net'||req.method()!=='GET'){errors.push(u.pathname);return route.abort();}
   requests.push(u.pathname);
   const file=path.join(match[1]==='lab'?bench:root,match[2]||'index.html');
   if(!fs.existsSync(file)){errors.push('Missing '+u.pathname);return route.abort();}
   return route.fulfill({path:file,contentType:({'.m3u8':'application/vnd.apple.mpegurl','.ts':'video/mp2t'})[path.extname(file)]});
 });
 const p=await context.newPage();
 p.setDefaultTimeout(7000);p.on('dialog',d=>d.accept());
 p.on('pageerror',e=>{console.log(e.message);errors.push(e.message)});
 await test({context,p,requests,base});
 assert.deepEqual(errors,[]);
 } finally {await browser.close()}
}
module.exports=withShelf;
if (require.main===module) withShelf(async({context,p,requests,base})=>{
 await p.goto(base);
 assert.equal(await p.locator('.sleeve').count(),3);
 await p.goto(base+'?video=alpine');
 assert.match(await p.locator('.tape-stats').textContent(),/0 \/ 192.*141 \/ 192/);
 await p.goto(base+'bench.html#tape-current');
 await p.waitForSelector('#tape-window[open]');
 assert.equal(await p.textContent('#shelf-heading'),'TapeDeck');
 assert.equal(await p.getAttribute('#browse-tapes','href'),'./');
 assert.equal(await p.locator('#public-tapes article').count(),3);
 assert(!requests.some(v=>v.endsWith('.mp4')));
 if(process.env.SHOTS)await p.screenshot({path:'shelf.png'});
 await p.click('#public-tapes .selected button');
 await p.waitForSelector('#compare:enabled');
 assert.match(await p.textContent('#name-a'),/Current 360p/);
 assert.match(await p.textContent('#name-b'),/Current 180p/);
 await p.fill('#start-a','0.5');await p.fill('#start-b','0.5');await p.fill('#span','1.25');
 const delayPaint=process.env.VIDEOBENCH_DELAY_PAINT==='1';
 if(delayPaint) await p.evaluate(()=>{
   // One bounded main-thread stall. Forward every browser notification
   // with its original presentation number and media time.
   const proto=HTMLVideoElement.prototype,request=proto.requestVideoFrameCallback;
   window.delayed=false;
   proto.requestVideoFrameCallback=function(fn) {
     return request.call(this,(now,meta)=>{
       fn(now,meta);
       if (!window.delayed && this.videoWidth===320 && meta.mediaTime>=1) {
         window.delayed=true;
         const deadline=performance.now()+280;
         while(performance.now()<deadline) { /* simulate an expensive paint */ }
       }
     });
   };
 });
 await p.click('#compare');
 await p.waitForSelector('#download:enabled',{timeout:30000});
 if(delayPaint) assert(await p.evaluate(()=>window.delayed));
 await p.click('#show-tapes');
 await p.fill('#tape-title','My <test> & tape');
 // Simulate a full disk after the metadata write. A retry must save exactly one complete tape.
 await p.evaluate(()=>{
   const add=IDBObjectStore.prototype.add;
   IDBObjectStore.prototype.add=function(...args){
     if(this.transaction.db.name!=='groovy-video-tapes'||this.name!=='media')return add.apply(this,args);
     IDBObjectStore.prototype.add=add;
     throw new DOMException('Simulated quota failure','QuotaExceededError');
   };
 });
 await p.click('#save-tape');
 await p.waitForFunction(()=>document.querySelector('#tape-message').textContent.includes('storage is full'));
 assert.equal(await p.isEnabled('#save-tape'),true);
 assert.equal(await p.inputValue('#tape-title'),'My <test> & tape');
 const counts=await p.evaluate(()=>new Promise((resolve,reject)=>{
   const req=indexedDB.open('groovy-video-tapes');
   req.onerror=()=>reject(req.error);
   req.onsuccess=()=>{
     const db=req.result, tx=db.transaction(['cards','media']);
     const cards=tx.objectStore('cards').count(), media=tx.objectStore('media').count();
     tx.oncomplete=()=>resolve([cards.result,media.result]);
     tx.onabort=()=>reject(tx.error);
     db.close();
   };
 }));
 assert.deepEqual(counts,[0,0]);
 await p.click('#save-tape');
 await p.waitForSelector('#local-tapes article');
 assert.match(await p.textContent('#local-tapes'),/pairs/);
 const id=await p.locator('#local-tapes a').getAttribute('href');
 const count=requests.filter(v=>v.endsWith('.mp4')).length;
 assert.equal(count,2);
 await p.reload();await p.waitForSelector('#local-tapes article');
 const popup=context.waitForEvent('page');
 await p.click('#local-tapes a');
 const other=await popup;
 await other.waitForSelector('#local-tapes article.selected button');
 await other.click('#local-tapes article.selected button');
 await other.waitForSelector('#compare:enabled');
 assert.equal(await other.inputValue('#start-a'),'0.5');
 assert.equal(await other.inputValue('#start-b'),'0.5');
 assert.equal(await other.inputValue('#span'),'1.25');
 assert.match(await other.textContent('#name-b'),/Current 180p/);
 await other.click('#watch');
 await other.waitForFunction(()=>document.querySelector('#timeline').value>0);
 await other.close();
 assert.equal(requests.filter(v=>v.endsWith('.mp4')).length,count);
 const capture=p.waitForEvent('download');
 await p.getByRole('button',{name:'Report ↓'}).click();
 const report=JSON.parse(fs.readFileSync(await (await capture).path()));
 assert(report.pairs.length>0);
 assert.deepEqual(report.truncated,[true,true]);
 assert(report.notes.includes('Selected excerpt on A and B.'));
 if(delayPaint) {
   console.log('Delayed paint',JSON.stringify({samples:report.samples,flags:report.skipped,notes:report.notes}));
   assert(report.samples[1]<30,'Load control did not reproduce a missing B picture');
   assert(report.skipped[1],'missing B picture without a capture warning');
   assert.match(await p.innerText('#local-tapes .capture-warning'),/uncaptured pictures on .*B/);
   assert(report.notes.some(s=>/uncaptured pictures on .*B/.test(s)));
 }
 assert.deepEqual(report.sampleTimesUs.map(seq=>seq.length),report.samples);
 for(const times of report.sampleTimesUs) assert(times.every(t=>t>=500000 && t<1750000));
 for(const [a,b,ta,tb] of report.pairs) {
   assert.equal(ta,report.sampleTimesUs[0][a]);
   assert.equal(tb,report.sampleTimesUs[1][b]);
 }
 // A second tab can lose access to media. Never replace working decks with half a comparison.
 await p.evaluate(()=>new Promise((resolve,reject)=>{
   const req=indexedDB.open('groovy-video-tapes');
   req.onerror=()=>reject(req.error);
   req.onsuccess=()=>{
     const db=req.result, tx=db.transaction('media','readwrite');
     const cursor=tx.objectStore('media').openCursor();
     cursor.onsuccess=()=>cursor.result.update({a:cursor.result.value.a});
     tx.oncomplete=()=>resolve();
     tx.onabort=()=>reject(tx.error);
     db.close();
   };
 }));
 await p.getByRole('button',{name:'Load',exact:true}).click();
 await p.waitForFunction(()=>document.querySelector('#tape-message').textContent.includes('unavailable'));
 assert(await p.isVisible('#tape-window'));
 assert(!/Current 360p/.test(await p.textContent('#name-a')));
 await p.getByRole('button',{name:'Delete'}).click();
 await p.waitForSelector('#local-tapes article',{state:'detached'});
 await p.setViewportSize({width:390,height:844});
 // The saved link is a fragment relative to the player, not the catalog.
 const savedUrl=new URL(id,p.url());
 assert.equal(savedUrl.pathname,'/hls-video-gallery/bench.html');
 await p.goto(savedUrl.href);
 await p.reload();
 await p.waitForSelector('#local-tapes p');
 await p.click('#close-tapes');await p.click('#quick-tapes');
 assert.equal(await p.locator('#local-tapes article').count(),0);
 assert(await p.evaluate(()=>document.querySelector('#tape-window').scrollWidth<=document.querySelector('#tape-window').clientWidth));
 if(process.env.SHOTS)await p.screenshot({path:'mobile.png'});
 await p.click('#close-tapes');
 await p.setInputFiles('#a',path.join(root,'media/orbit/deck-360.mp4'));
 await p.fill('#start-a','1.25');
 await p.click('#quick-tapes');
 await p.fill('#tape-title','Local <test>');
 await p.click('#save-tape');
 await p.waitForSelector('#local-tapes article');
 await p.reload();
 await p.getByRole('button',{name:'Load',exact:true}).click();
 await p.waitForSelector('#watch:visible');
 assert.equal(await p.inputValue('#start-a'),'1.25');
 assert.equal(await p.isDisabled('#compare'),true);
 await p.click('#watch');
 await p.waitForFunction(()=>document.querySelector('#timeline').value>0);
 assert.equal(requests.filter(v=>v.endsWith('.mp4')).length,count);
 console.log('Gallery report, explicit public load, compare, quota rollback, retry, reload, second window, playback, export, incomplete tape, delete and 390px layout passed.',report.pairs.length,'preview pairs.');
}).catch(e=>{console.error(e);process.exitCode=1});
