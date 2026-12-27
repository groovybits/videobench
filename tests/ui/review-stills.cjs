// SPDX-License-Identifier: LGPL-2.1-or-later
// Mount only the review drawer with two generated stills. All routes terminate here.
const assert=require('node:assert/strict');
const {readFileSync}=require('node:fs');
const {join}=require('node:path');
const {chromium,webkit}=require('playwright');
const read=file=>readFileSync(join(__dirname,'../../lab/videobench',file),'utf8');
const bench=read('bench.js'), model=read('report-model.js');
function between(text,from,to) {
    const start=text.indexOf(from), end=text.indexOf(to,start);
    assert(start>=0 && end>start,from);
    return text.slice(start,end);
}
const html='<meta name="videobench-queue" content="home"><input id="gsi-question" value="Inspect these stills">'+
    '<section id="gi-review">'+between(read('index.html'),'<details id="external-review"','</details>')+'</details></section>';
const script=`
    const $=id=>document.getElementById(id), evidenceForReview=()=>'Synthetic readings';
    const withModelActivity=(_,work)=>work(), time=s=>s.timeUs+' us';
    const gapStep={indices:[0,0]}, picturePosition=0;
    const result={sequences:['red','blue'].map((color,i)=>{
        const ctx=document.createElement('canvas').getContext('2d');
        ctx.fillStyle=color;
        ctx.fillRect(0,0,32,18);
        return [{image:ctx.getImageData(0,0,32,18),timeUs:300+i}];
    })};
    ${between(model,'const local =','const endpoint=')}
    ${between(model,'function reviewConnection()','\n}')+'\n}'}
    ${between(bench,'const draftPost=','function evidenceForReview(')}
    ${between(bench,'function mountReview()','\n}')+'\n}'}
    mountReview();
`;

async function run() {
    const browser=process.env.VIDEOBENCH_WEBKIT==='1'?await webkit.launch():
        await chromium.launch({executablePath:process.env.CHROME_PATH,args:[
            '--disable-background-networking','--disable-extensions','--host-resolver-rules=MAP * ~NOTFOUND']});
    try {
        const page=await browser.newPage({serviceWorkers:'block',viewport:{width:390,height:844}});
        page.setDefaultTimeout(4000);
        const root='http://127.0.0.1/', calls=[], errors=[];
        page.on('pageerror',error=>errors.push(error.message));
        await page.route('**/*',route=>{
            const req=route.request();
            if (req.url()===root && req.isNavigationRequest()) return route.fulfill({contentType:'text/html',body:html});
            calls.push([req.method(),req.url(),req.postData()]);
            if (req.url()===root+'_ai/status') return route.fulfill({json:{available:true,model:'fixture'}});
            if (req.url()===root+'_ai/review') return route.fulfill({json:{answer:'Fixture answer'}});
            return route.abort();
        });
        await page.goto(root);
        await page.addScriptTag({content:script});
        const el=name=>page.locator('#external-'+name), drawer=el('review').locator('summary');
        const stills=el('frames').locator('canvas');
        async function cleared() {
            assert(!await el('images').isChecked());
            assert(!await el('confirm').isChecked());
            assert(await el('send').isDisabled());
            assert.equal(await stills.count(),0);
            assert.equal(await el('evidence').inputValue(),'Synthetic readings');
        }
        await drawer.click();
        await cleared();
        await el('images').check();
        assert.equal(await stills.count(),2);
        await el('cancel').click();
        await cleared();
        assert.deepEqual(calls,[],'preview and cancel must not initiate a request');
        await el('check').click();
        await el('status').filter({hasText:'fixture'}).waitFor();
        await el('images').check();
        await el('write').click();
        await el('draft').fill('Keep my local edits');
        await el('confirm').check();
        assert(await el('send').isEnabled());
        await el('cancel').click();
        await cleared();
        assert.equal(await el('draft').inputValue(),'Keep my local edits');
        await el('images').check();
        await el('confirm').check();
        await drawer.click();
        await page.waitForFunction(()=>!document.querySelector('#external-images').checked);
        await drawer.click();
        await cleared();
        assert.deepEqual(calls.splice(0),[['GET',root+'_ai/status',null]],'only the explicit bodyless setup check');
        await el('confirm').check();
        await el('images').check();
        assert(!await el('confirm').isChecked());
        const images=await stills.evaluateAll(list=>list.map(c=>c.toDataURL('image/jpeg',0.88)));
        assert.equal(images.length,2);
        assert.notEqual(images[0],images[1]);
        const evidence=await el('evidence').inputValue();
        assert.match(evidence,/A · 300 us, B · 301 us/);
        await el('confirm').check();
        await el('send').click();
        await el('answer').filter({hasText:'Fixture answer'}).waitFor();
        assert(await el('cancel').isHidden(),'a submitted review cannot be canceled');
        assert(!await el('confirm').isChecked());
        assert.equal(calls.length,1);
        const [method,url,body]=calls[0];
        assert.deepEqual([method,url],['POST',root+'_ai/review']);
        assert.deepEqual(JSON.parse(body),{confirmed:true,question:'Inspect these stills',evidence,images});
        // The public player also offers a local preview, without an API.
        await page.reload();
        await page.locator('meta[name="videobench-queue"]').evaluate(el=>el.remove());
        await page.addScriptTag({content:script});
        await drawer.click();
        assert(await el('direct').isHidden());
        await el('images').check();
        assert.equal(await stills.count(),2);
        await el('cancel').click();
        await cleared();
        assert.equal(calls.length,1);
        assert.deepEqual(errors,[]);
        console.log('PASS',browser.browserType().name(),browser.version(),
            'preview and cancellation 0 bytes, setup GET 0 body bytes, one intercepted send with both reviewed JPEGs');
    } finally {await browser.close();}
}
run().catch(error=>{console.error(error);process.exitCode=1;});
