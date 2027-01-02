const assert = require('node:assert/strict');
const {mkdtempSync,rmSync} = require('node:fs');
const {tmpdir} = require('node:os');
const {execFileSync,spawn} = require('node:child_process');
const {join,basename} = require('node:path');
const {once} = require('node:events');
const {createInterface} = require('node:readline');
const {chromium,webkit} = require('playwright');
const mobileWebKit = process.env.VIDEOBENCH_WEBKIT === '1';

function launch() {
    return mobileWebKit ? webkit.launch({executablePath:process.env.WEBKIT_PATH}) : chromium.launch({
        executablePath:process.env.CHROME_PATH,args:['--mute-audio','--disable-background-networking',
            '--disable-extensions','--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE 127.0.0.1']});
}

const pageOptions={viewport:mobileWebKit?{width:390,height:844}:{width:1400,height:980},
    isMobile:mobileWebKit,hasTouch:mobileWebKit,serviceWorkers:'block'};

async function run(compare, fixtures, receiver, transport, fileWriter) {
    const dir=execFileSync('sh',[join(__dirname,'fixtures.sh'),fixtures],{encoding:'utf8'}).trimEnd();
    assert.match(basename(dir),/^videobench\.[a-zA-Z0-9]{8}$/);
    const server=spawn('python3',['-B','tools/serve.py','--port','0',
        ...(fileWriter?['--file-ts-preview',fileWriter]:[]),
        ...(receiver?['--transport-iat',receiver]:[]),
        ...(transport?['--transport-wasm',transport]:[])],{
        cwd:join(__dirname,'../..'),stdio:['ignore','pipe','inherit']});
    let browser;
    try {
        // A server that exits before printing its URL must not pass the test.
        const lines=createInterface({input:server.stdout});
        const [url]=await Promise.race([
            once(lines,'line',{signal:AbortSignal.timeout(8000)}),
            once(server,'exit').then(([code])=>{throw Error('Player exited before start ('+code+')');})
        ]);
        assert.match(url,/^http:\/\/127\.0\.0\.1:\d+\/videobench\/$/);
        browser=await launch();
        const p=await browser.newPage(pageOptions);
        const issues=[];
        p.on('pageerror',e=>issues.push(e.message));
        p.on('request',r=>{
            if (receiver && r.method()==='POST' && r.url()===new URL('/api/test-signal',url).href &&
                /^\{"signal":"[sm]pts","mode":"(udp|rtp)","multicast":(false|true)\}$/.test(r.postData())) return;
            if (!r.url().startsWith('blob:') && (new URL(r.url()).origin!==new URL(url).origin ||
                (r.method()==='POST' && (!r.url().includes('/_queue/') || r.postData())))) issues.push(r.url());
        });
        p.setDefaultTimeout(6500);
        await p.goto(url);
        await compare(p,name=>join(dir,name));
        assert.deepEqual(issues,[]);
    } finally {
        server.kill();
        try {await browser?.close();}
        finally {rmSync(dir,{recursive:true,force:true});}
    }
}
module.exports=(fn,fixtures='',receiver,transport,fileWriter)=>run(fn,fixtures,receiver,transport,fileWriter).catch(error=>{console.error(error);process.exitCode=1;});

// Serve an empty secure origin and only the checked-in modules the probe imports.
module.exports.generatedPage=async (modules,probe)=>{
    // Give WebKit's capture worker an on-disk OPFS profile for this run only.
    const profile=mobileWebKit?mkdtempSync(join(tmpdir(),'videobench-live-capture-')):null;
    let browser,context;
    try {
        if(profile)context=await webkit.launchPersistentContext(profile,{...pageOptions,executablePath:process.env.WEBKIT_PATH});
        else {
            browser=await launch();
            context=await browser.newContext(pageOptions);
        }
        const p=context.pages()[0]??await context.newPage();
        const origin='https://fixture.invalid';
        const issues=[];
        p.on('pageerror',error=>issues.push(error.message));
        await context.route('**/*',route=>{
            const {origin:source,pathname,protocol}=new URL(route.request().url());
            if(protocol==='blob:')return route.continue();
            if(source===origin && route.request().method()==='GET'){
                if(pathname==='/')return route.fulfill({contentType:'text/html',body:'<!doctype html><title>Generated media</title>'});
                const module=modules.find(name=>pathname==='/'+name);
                if(module)return route.fulfill({path:join(__dirname,'../../lab/videobench',module),contentType:'text/javascript'});
            }
            issues.push(route.request().url());
            return route.abort();
        });
        await p.goto(origin);
        const result=await probe(p);
        assert.deepEqual(issues,[]);
        return result;
    } finally {
        try {await (browser??context)?.close();}
        finally {if(profile)rmSync(profile,{recursive:true,force:true});}
    }
};
