// SPDX-License-Identifier: LGPL-2.1-or-later
// Local mobile WebKit harness for generated phone MOV inputs. No camera or network.
const {webkit}=require('playwright');
const {join}=require('node:path');
const {mkdtempSync,rmSync}=require('node:fs');
const {tmpdir}=require('node:os');

module.exports=async compare=>{
    const folder=mkdtempSync(join(tmpdir(),'mobile-recording-'));
    const source=join(__dirname,'../../lab/videobench');
    const assets=new Map(['quick-encode.js','engine/avc-clock.js','engine/quality-worker.js',
        'engine/decoder.wasm','engine/vmaf-wasm.js'].map(name=>['/'+name,join(source,name)]));
    let browser;
    try {
        browser=await webkit.launch();
        const context=await browser.newContext({isMobile:true,hasTouch:true,viewport:{width:390,height:844},
            serviceWorkers:'block'});
        await context.route('**/*',route=>{
            const url=new URL(route.request().url());
            if(url.protocol==='blob:')return route.continue();
            if(url.origin!=='https://fixture.invalid')return route.abort();
            if(url.pathname==='/')return route.fulfill({contentType:'text/html',body:'<title>Local MOV test</title>'});
            const path=assets.get(url.pathname);
            return path?route.fulfill({path,contentType:path.endsWith('.wasm')?'application/wasm':'text/javascript'}):
                route.abort();
        });
        const page=await context.newPage();
        await page.goto('https://fixture.invalid/');
        await compare(page,name=>join(folder,name));
    } finally {
        try {await browser?.close();}
        finally {rmSync(folder,{recursive:true,force:true});}
    }
};
