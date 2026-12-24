// Only a generated pair and a disposable, keyless loopback player. The
// review API is mocked before navigation, including during page startup.
const assert=require('node:assert/strict');
const {execFileSync,spawn}=require('node:child_process');
const {readFileSync,rmSync}=require('node:fs');
const {join,basename}=require('node:path');
const {once}=require('node:events');
const {createInterface}=require('node:readline');
const {chromium,webkit}=require('playwright');

async function run() {
    const dir=execFileSync('sh',[join(__dirname,'fixtures.sh'),'video'],{encoding:'utf8'}).trimEnd();
    assert.match(basename(dir),/^videobench\.[a-zA-Z0-9]{8}$/);
    const env={...process.env,OPENAI_API_KEY:'',OPENAI_MODEL:''};
    const server=spawn('python3',['-B','tools/serve.py','--port','0'],{
        cwd:join(__dirname,'../..'),env,stdio:['ignore','pipe','inherit']});
    let browser,release;
    try {
        const [url]=await once(createInterface({input:server.stdout}),'line',{signal:AbortSignal.timeout(8000)});
        assert.match(url,/^http:\/\/127\.0\.0\.1:\d+\/videobench\/$/);
        const {origin,host}=new URL(url);
        browser=process.env.VIDEOBENCH_WEBKIT==='1'?await webkit.launch({env}):
            await chromium.launch({env,executablePath:process.env.CHROME_PATH,args:[
                '--mute-audio','--disable-background-networking','--disable-extensions',
                '--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE 127.0.0.1',
                '--proxy-server='+origin,'--proxy-bypass-list=<-loopback>;'+host]});
        const context=await browser.newContext({viewport:{width:1320,height:940},serviceWorkers:'block'});
        const calls=[],issues=[],reviews=[];
        let hold=false,available=false;
        const model='gpt-5.4-mini', answer='Inspect the pair. <b>Use the original</b>.';
        await context.route('**/*',async route=>{
            const r=route.request(), path=new URL(r.url()), method=r.method();
            if (r.url()===origin+'/_ai/status' && method==='GET') {
                calls.push('status');
                if(r.postData())issues.push('status carried data');
                if(r.headers()['x-videobench']!=='1'||r.headers().authorization)issues.push('status headers');
                return route.fulfill({json:{available,model}});
            }
            if (r.url()===origin+'/_ai/review' && method==='POST') {
                calls.push('review');
                if(r.headers()['x-videobench']!=='1'||r.headers().authorization||
                    !/^application\/json\b/i.test(r.headers()['content-type']||''))issues.push('review headers');
                reviews.push(r.postDataJSON());
                if(hold) {
                    await new Promise(resolve=>{release=resolve;});
                    return route.fulfill({json:{answer:'Late reply'}}).catch(()=>{});
                }
                return route.fulfill({json:{answer}});
            }
            if(path.origin===origin && !path.pathname.startsWith('/_ai/') &&
                (method==='GET' || (method==='POST' && path.pathname.startsWith('/_queue/') && !r.postData())))
                return route.continue();
            issues.push(method+' '+path.origin+path.pathname);
            return route.abort();
        });
        const page=await context.newPage();
        page.setDefaultTimeout(9000);
        page.on('pageerror',e=>issues.push(e.message));
        await page.addInitScript(()=>{
            const original=window.fetch;
            window.reviewAborted=false;
            window.fetch=function(input,init){
                if(new URL(input.url||input,location.href).pathname==='/_ai/review'){
                    window.reviewAborted=false;
                    (init?.signal||input.signal)?.addEventListener('abort',()=>{window.reviewAborted=true;},{once:true});
                }
                return original.apply(this,arguments);
            };
        });
        await page.goto(url);
        const q=id=>page.locator('#'+id);
        const ext=name=>q('external-'+name);
        const evidence=()=>ext('evidence').evaluate(el=>el.value??el.textContent);
        const noFiles=/private-(?:source|copy)|\.(?:mp4|mov)\b|\/Users\/|file:|blob:|https?:\/\//i;
        for (const side of ['a','b']) await q(side).setInputFiles({
            name:'private-'+(side==='a'?'source':'copy')+'.mp4',mimeType:'video/mp4',
            buffer:readFileSync(join(dir,side+'.mp4'))});
        await q('compare').click();
        await q('results').waitFor({timeout:45000});
        await q('tab-gsi').click();
        if (!await ext('review').evaluate(el=>el.open)) await ext('review').locator('summary').first().click();
        await ext('question').waitFor();
        assert(!await ext('images').isChecked());
        assert(!await ext('confirm').isChecked());
        const preview=await evidence();
        assert(await ext('evidence').evaluate(el=>el.readOnly));
        assert.match(preview,/pair|preview|matched/i);
        assert.doesNotMatch(preview,noFiles);
        const question='What should I check next?';
        await ext('question').fill(question);
        const saved=page.waitForEvent('download');
        await ext('save').click();
        const download=await saved;
        const text=readFileSync(await download.path(),'utf8');
        assert.equal(text.trim(),question+'\n\n'+preview);
        assert.match(text,/pair|preview|matched/i);
        assert.doesNotMatch(text,noFiles);
        await download.delete();
        await ext('check').evaluate(b=>b.click());
        assert.deepEqual(calls,[],'no automatic probe, export request or scripted check');
        await ext('check').click();
        await ext('status').filter({hasText:/no api key/i}).waitFor();
        assert(await ext('confirm').isDisabled());
        assert(await ext('send').isDisabled());
        assert.deepEqual(calls.splice(0),['status']);
        available=true;
        await ext('check').click();
        await ext('status').filter({hasText:model}).waitFor();
        assert.deepEqual(calls,['status']);
        await ext('confirm').check();
        await ext('task').selectOption({label:'Transport integrity'});
        assert.match(await ext('question').inputValue(),/MPEG-TS/);
        assert(!await ext('confirm').isChecked(),'changing task must revoke consent');
        await ext('confirm').check();
        await ext('detail').selectOption('all');
        assert(!await ext('confirm').isChecked(),'adding timelines must revoke consent');
        assert.match(await evidence(),/previewTimesUs/);
        assert.doesNotMatch(await evidence(),noFiles);
        await ext('detail').selectOption('overview');
        await ext('confirm').check();
        await ext('question').fill(question+' Please explain.');
        assert(!await ext('confirm').isChecked(),'question edit must revoke consent');
        await ext('question').fill(question);
        await ext('confirm').check();
        await ext('send').evaluate(b=>b.click());
        assert.deepEqual(calls,['status'],'scripted send must never call the API');
        await ext('send').click();
        await ext('answer').filter({hasText:'Inspect the pair.'}).waitFor();
        assert.equal(await ext('answer').locator('b').count(),0,'provider text must not become markup');
        assert.deepEqual(calls,['status','review']);
        assert.deepEqual(reviews[0],{confirmed:true,question,evidence:preview,images:[]});
        assert(!await ext('confirm').isChecked(),'each review needs fresh consent');

        await ext('confirm').check();
        await ext('images').check();
        assert(!await ext('confirm').isChecked(),'adding images must revoke consent');
        await ext('frames').waitFor();
        await ext('frames').locator('img,canvas').nth(1).waitFor();
        const currentEvidence=await evidence();
        await ext('confirm').check();
        hold=true;
        const pending=page.waitForRequest(r=>r.url()===origin+'/_ai/review');
        await ext('send').click();
        await pending;
        for(let i=0;i<100 && !release;i++)await new Promise(resolve=>setTimeout(resolve,20));
        assert(release,'review request did not reach the mock');
        assert.deepEqual(calls,['status','review','review']);
        const {images,...details}=reviews[1];
        assert.deepEqual(details,{confirmed:true,question,evidence:currentEvidence});
        assert.doesNotMatch(JSON.stringify(details),noFiles);
        assert.equal(images.length,2,'current A and B only');
        const shown=await ext('frames').locator('canvas').evaluateAll(cs=>cs.map(c=>c.toDataURL('image/jpeg',0.88)));
        assert(shown.length===2 && images.every((jpeg,i)=>jpeg===shown[i]),'send the exact reviewed pictures in order');
        for(const jpeg of images){
            assert.match(jpeg,/^data:image\/jpeg;base64,/);
            const bytes=Buffer.from(jpeg.split(',')[1],'base64');
            assert(bytes.length<=1048576);
            assert.equal(bytes.subarray(0,3).toString('hex'),'ffd8ff');
            assert.equal(bytes.subarray(-2).toString('hex'),'ffd9');
        }
        await q('clear').click();
        await page.waitForFunction(()=>window.reviewAborted);
        release();
        await q('gi-review').waitFor({state:'hidden'});
        assert(!await ext('confirm').isChecked());
        assert(!await ext('images').isChecked());
        assert.equal(await ext('frames').locator('img,canvas').count(),0);
        assert.equal(await ext('answer').textContent(),'');
        assert.deepEqual(issues,[]);
        console.log('PASS external review is opt-in, previewed, filename-free and canceled on clear.');
    } finally {
        release?.();
        server.kill();
        try{await browser?.close();}finally{rmSync(dir,{recursive:true,force:true});}
    }
}
run().catch(error=>{console.error(error);process.exitCode=1;});
