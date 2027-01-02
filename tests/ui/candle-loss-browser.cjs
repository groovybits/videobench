// Real Ask controls and scanner, with synthetic TS packets and no model or network.
const assert=require('node:assert/strict');
const {readFileSync}=require('node:fs');
const {join,resolve,extname}=require('node:path');
const {chromium}=require('playwright');
const root=resolve(__dirname,'../..');
const mime={'.html':'text/html','.js':'text/javascript','.css':'text/css','.wasm':'application/wasm','.webp':'image/webp','.svg':'image/svg+xml'};
function sample(damaged){
    const n=137, data=Buffer.alloc(188*n,255);
    for(let i=0;i<n;i++) data.set([0x47,0x01,0x00,0x10+(i%16)],188*i);
    if(damaged){
        // One counter jump, then continue from the new value; one TEI flag.
        for(let i=61;i<n;i++) data[188*i+3]=0x10+((i+1)%16);
        data[188*75+1]|=0x80;
    }
    return data;
}
(async()=>{
    const browser=await chromium.launch({executablePath:process.env.CHROME_PATH,args:['--disable-background-networking','--disable-extensions','--host-resolver-rules=MAP * ~NOTFOUND']});
    try {
        const page=await browser.newPage({viewport:{width:1200,height:900},serviceWorkers:'block'});
        const issues=[];
        page.on('pageerror',e=>issues.push(e.message));
        await page.route('**/*',async route=>{
            const url=new URL(route.request().url());
            if(url.origin!=='http://127.0.0.1:43129' || route.request().method()!=='GET'){
                issues.push('Unexpected request: '+url.href); return route.abort();
            }
            const path=resolve(root,'lab',decodeURIComponent(url.pathname).replace(/^\//,''));
            if(!path.startsWith(join(root,'lab')+'/')) return route.abort();
            try {await route.fulfill({body:readFileSync(path),contentType:mime[extname(path)]||'application/octet-stream'});}
            catch {await route.fulfill({status:404,body:''});}
        });
        await page.goto('http://127.0.0.1:43129/videobench/index.html');
        const q=id=>page.locator('#'+id);
        await q('tab-ts').click();
        for(const [side,damaged] of [['a',false],['b',true]]){
            await q('ts-scan-'+side).setInputFiles({name:side+'.ts',mimeType:'video/mp2t',buffer:sample(damaged)});
            await q('report-mux-'+side).filter({hasText:'137 packets'}).waitFor({state:'attached'});
        }
        await q('tab-gsi').click();
        await q('gi-review').waitFor();
        // No model files are selected; all network requests are intercepted above.
        await q('gi-model').selectOption('candle');
        for(const [side,cc,tei] of [['A',0,0],['B',1,1]]){
            await q('gsi-question').fill('What is the network loss on Tape '+side+'?');
            await q('gi-read').click();
            await q('gsi-question:not([readonly])').waitFor();
            const answer=await q('gi-answer').innerText();
            assert.match(answer,new RegExp(cc+' continuity errors?'));
            assert.match(answer,new RegExp(tei+' transport error indicators?'));
            assert.match(answer,/137 packets scanned/);
            assert.match(answer,/Network loss cannot be determined/i);
        }
        assert.deepEqual(issues,[]);
        console.log('PASS Ask reports measured TS errors and cannot infer network loss');
    } finally {await browser.close();}
})().catch(error=>{console.error(error);process.exitCode=1;});
