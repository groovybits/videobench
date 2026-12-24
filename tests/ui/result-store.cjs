// Synthetic files and an isolated browser profile. Every page request is fulfilled from this checkout.
const assert = require('node:assert/strict');
const path = require('node:path');
const {chromium} = require('playwright');
const base = 'https://saved-results.invalid/';
const code = path.resolve(__dirname,'../../lab/videobench/result-store.js');

(async () => {
    const browser = await chromium.launch({
        executablePath:process.env.CHROME_PATH || undefined,
        args:['--disable-background-networking','--disable-extensions','--host-resolver-rules=MAP * ~NOTFOUND']
    });
    try {
        const context = await browser.newContext({serviceWorkers:'block'});
        const errors = [];
        await context.route('**/*', route => {
            const url = route.request().url();
            if (url === base) return route.fulfill({contentType:'text/html',body:'<!doctype html><title>Results</title>'});
            if (url === base+'result-store.js')
                return route.fulfill({contentType:'text/javascript',path:code});
            errors.push(url);
            return route.abort();
        });
        const page = await context.newPage();
        page.on('pageerror', error => errors.push(error.message));
        await page.goto(base);
        const key = await page.evaluate(async () => {
            const {comparisonKey,saveComparison,loadComparison,clearComparisons} = await import('./result-store.js');
            const verify = (ok,label) => { if (!ok) throw Error(label); };
            const file = (data,name='private.mov') => new File([data],name,{lastModified:1234});
            const options = {starts:{a:0,b:1},span:null,avc:false};
            const bytes = new Uint8Array(8*1024*1024+19);
            const files = {a:file(bytes),b:file('encode')};
            const key = await comparisonKey(files,options);
            verify(key === await comparisonKey({...files,a:file(bytes,'renamed.mov')},options),'renamed');
            for (const at of [0,4*1024*1024+3,bytes.length-1]) {
                bytes[at]=1;
                verify(key !== await comparisonKey({...files,a:file(bytes)},options),'one byte changed');
                bytes[at]=0;
            }
            verify(key !== await comparisonKey({...files,b:file('encodE')},options),'B changed');
            verify(key !== await comparisonKey({a:files.b,b:files.a},options),'swapped');
            for (const change of [{starts:{a:1,b:1}},{starts:{a:0,b:2}},{span:2.5},{avc:true}])
                verify(key !== await comparisonKey(files,{...options,...change}),'different settings');
            // A previous successful hash must not mask a backing file that went stale.
            const oldSlice = files.b.slice;
            files.b.slice = () => {throw new DOMException('Changed on disk','NotReadableError');};
            verify(await comparisonKey(files,options).then(()=>false,e=>e.name==='NotReadableError'),'stale file');
            files.b.slice = oldSlice;
            const controller = new AbortController();
            const pending = comparisonKey(files,options,controller.signal);
            controller.abort();
            verify(await pending.then(()=>false,e=>e.name==='AbortError'),'aborted hash');
            verify(await loadComparison(key) === null,'first read');
            await clearComparisons();
            verify(!(await indexedDB.databases()).length,'no durable storage before save');
            const image = new ImageData(3,2);
            image.data[0] = 42;
            const shared = new ArrayBuffer(32);
            const packed = [0,16].map(i => new ImageData(new Uint8ClampedArray(shared,i,16),2,2));
            packed[1].data[0] = 17;
            const snapshot = {samples:[{image}],packed,audio:new Float32Array([0.125,0.25]),
                values:new Map([[1,12n]]),times:new Set([1n,2n]),metadata:{mime:'video/mp4'}};
            await saveComparison(key,snapshot,128);
            image.data[0] = 0;
            return key;
        });
        await page.reload();
        const count = await page.evaluate(async key => {
            const {comparisonKey,saveComparison,loadComparison,clearComparisons,MAX_SAVED_BYTES} =
                await import('./result-store.js');
            let checks = 0;
            const verify = (ok,label) => { if(!ok) throw Error(label); checks++; };
            const fails = async (op,name) => verify(await op.then(()=>false,e=>e.name===name),name);
            const loaded = await loadComparison(key);
            const pic = loaded.samples[0].image;
            verify(pic instanceof ImageData && pic.width===3 && pic.data[0]===42,'pixels persisted');
            verify(loaded.packed[0].data[0] === 0 && loaded.packed[1].data[0] === 17,'shared RGBA');
            verify(loaded.audio instanceof Float32Array && loaded.audio[0]===0.125,'typed audio');
            verify(loaded.values.get(1)===12n && loaded.times.has(2n),'Map Set BigInt');
            pic.data[0]=77;
            verify((await loadComparison(key)).samples[0].image.data[0]===42,'independent clone');
            const file = new File(['test'],'hidden.mp4');
            const augmented = [];
            augmented.extra=file;
            for (const bad of [file,augmented,new Blob(['no']),{filename:'private'},{input:'https://invalid.test'},
                new Map([['origin','blob:test']]),new Set(['hidden.mp4']),{filepath:'/local/path'}])
                await fails(saveComparison(key,{nested:[bad]},1024),'TypeError');
            await fails(saveComparison(key,{},MAX_SAVED_BYTES+1),'RangeError');
            await fails(saveComparison('https://invalid.test',{},512),'TypeError');
            verify((await loadComparison(key)).samples.length===1,'reject without removal');

            const keys=[];
            for (let i=0;i<8;i++) keys.push(await comparisonKey({a:file,b:file},
                {starts:{a:i,b:0},span:null,avc:false}));
            await clearComparisons();
            for (let i=0;i<6;i++) await saveComparison(keys[i],{id:i},128);
            await saveComparison(keys[0],{id:9},128);
            await saveComparison(keys[6],{id:6},128);
            verify(await loadComparison(keys[1])===null,'oldest evicted');
            verify((await loadComparison(keys[0])).id===9,'overwrite refreshes age');
            for (const i of [2,3,4,5,6]) verify((await loadComparison(keys[i])).id===i,'six retained');

            // Force failure after eviction requests have been issued. All six prior rows must survive.
            const originalPut = IDBObjectStore.prototype.put;
            try {
                IDBObjectStore.prototype.put = () => { throw new DOMException('Full','QuotaExceededError'); };
                await fails(saveComparison(keys[7],{id:7},MAX_SAVED_BYTES),'QuotaExceededError');
                const ctl = new AbortController();
                IDBObjectStore.prototype.put = function(...args) {
                    const request = originalPut.apply(this,args);
                    ctl.abort();
                    return request;
                };
                await fails(saveComparison(keys[7],{id:7},MAX_SAVED_BYTES,ctl.signal),'AbortError');
                await fails(loadComparison(keys[0],ctl.signal),'AbortError');
            } finally { IDBObjectStore.prototype.put = originalPut; }
            verify(await loadComparison(keys[7])===null,'cancelled write absent');
            for (const i of [0,2,3,4,5,6]) verify(!!await loadComparison(keys[i]),'eviction rolled back');

            // Cancel Delete all both before the database opens and after clear is queued.
            const opening = new AbortController();
            const pending = clearComparisons(opening.signal);
            opening.abort();
            await fails(pending,'AbortError');
            const originalClear = IDBObjectStore.prototype.clear;
            try {
                const ctl = new AbortController();
                IDBObjectStore.prototype.clear = function() {
                    const request = originalClear.call(this);
                    ctl.abort();
                    return request;
                };
                await fails(clearComparisons(ctl.signal),'AbortError');
            } finally { IDBObjectStore.prototype.clear = originalClear; }
            for (const i of [0,2,3,4,5,6])
                verify((await loadComparison(keys[i])).id===(i===0 ? 9 : i),'cancelled deletion preserves each result');

            await saveComparison(keys[7],{id:7},MAX_SAVED_BYTES);
            verify(await loadComparison(keys[0])===null && (await loadComparison(keys[7])).id===7,'byte cap');

            const [record] = await indexedDB.databases();
            const open = name => new Promise((resolve,reject) => {
                const req = indexedDB.open(name);
                req.onsuccess = () => resolve(req.result);
                req.onerror = () => reject(req.error);
            });
            const db=await open(record.name);
            const tx=db.transaction('results','readwrite');
            tx.objectStore('results').put({age:33,key:keys[0],bytes:-1,snapshot:{id:0}});
            tx.objectStore('results').put({age:34,key:keys[1],bytes:1000,snapshot:{url:'https://invalid.test'}});
            await new Promise((resolve,reject)=>{tx.oncomplete=resolve;tx.onabort=()=>reject(tx.error);});
            db.close();
            verify(await loadComparison(keys[0])===null && await loadComparison(keys[1])===null,'corrupt miss');
            const sentinel = await open('other-storage');
            await clearComparisons();
            verify(await loadComparison(keys[7])===null,'clear all results');
            verify((await indexedDB.databases()).some(row=>row.name===sentinel.name),'other storage survived');
            sentinel.close();

            const originalOpen = IDBFactory.prototype.open;
            try {
                IDBFactory.prototype.open = () => { throw new DOMException('Unavailable','SecurityError'); };
                await fails(loadComparison(key),'SecurityError');
                IDBFactory.prototype.open = () => {
                    const request = {};
                    queueMicrotask(()=>request.onblocked());
                    return request;
                };
                await fails(saveComparison(key,{id:1},128),'Error');
            } finally { IDBFactory.prototype.open=originalOpen; }
            await new Promise((resolve,reject) => {
                const req = indexedDB.deleteDatabase(record.name);
                req.onblocked=()=>reject(Error('Leaked database handle'));
                req.onerror=()=>reject(req.error);
                req.onsuccess=resolve;
            });
            return checks;
        },key);
        await page.evaluate(async ()=>{
            const {queueReviewStorage,validQueueReview}=await import('./result-store.js');
            const verify=(ok,label)=>{ if (!ok) throw Error(label); };
            const key='1'.repeat(64), other='2'.repeat(64);
            const io=(op,state)=>queueReviewStorage(op,key,1,null,state);
            const report={timesUs:[[0,40000,80000],[0,40000]],pairs:[[0,0,0,0],[2,1,3,2.5]],position:1,
                skipped:[false,false],truncated:[false,true],seek:false,gapStep:1};
            const review={schema:'videobench.queue-review.v1',sha256:key,active:0,startMs:0,lengthMs:null,
                split:42,tracks:[{cueMs:0,report}],history:[[0,2,123456]]};
            verify(await io('load')===null,'first load');
            verify((await indexedDB.databases()).every(row=>row.name==='other-storage'),'no review database before first save');
            await io('save',review);
            verify(await queueReviewStorage('load',other,1,null)===null,'wrong receipt digest');
            verify(!validQueueReview(review,key,2),'wrong track count');
            for (const bad of [{position:2},{gapStep:5},{path:'private.mp4'},{skipped:[1,false]},
                {timesUs:[[1,1],[1]]},{pairs:[[0,0,0,0],[0,1,1,1]]},{pairs:[[0,0,0,0],[2,1,65,0]]},
                {pairs:[[0,0,0,0],[2,1,0,Infinity]]}]) {
                const changed={...review,tracks:[{cueMs:0,report:{...report,...bad}}]};
                verify(await io('save',changed).then(()=>false,()=>true),'bad report accepted');
            }
            verify(JSON.stringify(await io('load'))===JSON.stringify(review),'invalid save replaced original');
            await io('clear');
            verify(await io('load')===null,'removed review');
        });
        // Exercise large-save packing without allocating a full recording.
        await page.evaluate(async key=>{
            const {saveComparison,loadComparison,clearComparisons}=await import('./result-store.js');
            const image=new ImageData(64,64);
            image.data.set([12,34,56,255]);
            const deck=[{image}];
            await saveComparison(key,{result:{sequences:[deck,deck]}},112*1024*1024);
            image.data.fill(0);
            const [a,b]=(await loadComparison(key)).result.sequences;
            if(a!==b || a[0].image.data.slice(0,4).join()!=='12,34,56,255')
                throw Error('Lost shared deck or preview pixels after packed save');
            await clearComparisons();
        },key);
        assert.deepEqual(errors,[]);
        console.log('PASS full-byte identities, settings, abort, explicit persistence, batch review isolation and '+count+' storage checks');
    } finally { await browser.close(); }
})().catch(error => { console.error(error); process.exitCode=1; });
