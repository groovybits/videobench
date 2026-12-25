// SPDX-License-Identifier: LGPL-2.1-or-later
// Exercise the actual Swift listener and launch state with a disposable
// mobile WebKit profile. No simulator, real device, or signing required.
const assert=require('node:assert/strict');
const {execFileSync,spawn}=require('node:child_process');
const {once}=require('node:events');
const {mkdtempSync,readFileSync,rmSync,writeFileSync}=require('node:fs');
const {tmpdir}=require('node:os');
const {join,resolve}=require('node:path');
const {createInterface}=require('node:readline');
const {webkit}=require('playwright');

async function main() {
    const cwd=resolve(__dirname,'..'), home=mkdtempSync(join(tmpdir(),'studio-library-'));
    const state=join(home,'TapeDeck-v1.json'), app=join(home,'Studio.app');
    const launcher=join(home,'Launch'), file=join(home,'reference.mp4');
    const run=(tool,args)=>execFileSync(tool,args,{cwd,timeout:120000});
    const launch=()=>spawn(launcher,[home],{stdio:['pipe','pipe','inherit']});
    const refused=expected=>{
        const bytes=readFileSync(state);
        assert.equal(run(launcher,[home]).toString().trim(),expected);
        assert.deepEqual(readFileSync(state),bytes,'Never overwrite inaccessible library settings');
    };
    let server,context;
    async function start() {
        server=launch();
        const lines=createInterface({input:server.stdout});
        const [url]=await once(lines,'line',{signal:AbortSignal.timeout(10000)});
        assert.match(url,/^http:\/\/127\.0\.0\.1:\d+\/[0-9a-f]{32}\/lab\/videobench\/index\.html$/);
        return new URL(url);
    }
    async function stop() {
        if (context) await context.close();
        context=null;
        if (server && server.exitCode===null && server.signalCode===null) {
            const ended=once(server,'exit');
            server.stdin.end();
            await ended;
        }
        server=null;
    }
    async function open(url,profile) {
        context=await webkit.launchPersistentContext(join(home,profile),{
            viewport:{width:390,height:844},isMobile:true,hasTouch:true,serviceWorkers:'block'});
        const page=context.pages()[0] || await context.newPage();
        page.setDefaultTimeout(12000);
        await page.route('**/*',route=>{
            const r=route.request(),u=new URL(r.url());
            if (u.origin===url.origin && r.method()==='GET') return route.continue();
            return route.abort();
        });
        await page.goto(url.href);
        return id=>page.locator('#'+id);
    }
    try {
        run('xcrun',['swiftc','-parse-as-library','-module-cache-path',process.env.SWIFT_MODULE_CACHE_PATH||join(home,'cache'),
            'PhoneLibrary.swift','../macos/Sources/StaticServer.swift','tests/LibraryLaunch.swift','-o',launcher]);
        run('/usr/bin/python3',['-IB','stage.py',app]);
        run('ffmpeg',['-nostdin','-v','error','-n','-f','lavfi','-i','testsrc2=size=320x180:rate=24:duration=2',
            '-an','-c:v','libx264','-threads','1',file]);
        const first=await start();
        const bytes=readFileSync(state);
        const {port,profile}=JSON.parse(bytes);
        assert.equal(port,Number(first.port));
        assert.match(profile,/^[0-9A-F-]{36}$/i);
        refused('busy');
        let q=await open(first,profile);
        await q('a').setInputFiles(file);
        await q('start-a').fill('0.5');
        await q('show-tapes').click();
        await q('tape-title').fill('Relaunch check');
        await q('save-tape').click();
        await q('local-tapes article').filter({hasText:'Relaunch check'}).waitFor();
        await stop();

        writeFileSync(state,'{}');
        refused('invalid');
        writeFileSync(state,JSON.stringify({port,profile:'00000000-0000-0000-0000-000000000000'}));
        refused('invalid');
        writeFileSync(state,bytes);
        const second=await start();
        // The restored listener allows a restart over closed connections,
        // but a third launch must still fail while this one owns the port.
        refused('busy');
        assert.equal(first.origin,second.origin);
        assert.notEqual(first.pathname,second.pathname);
        assert.deepEqual(readFileSync(state),bytes);
        assert.equal((await fetch(first)).status,404);
        assert.equal((await fetch(new URL('TapeDeck-v1.json',second))).status,404);
        assert.equal((await fetch(new URL('reference.mp4',second))).status,404);
        assert.equal((await fetch(second,{headers:{Origin:'http://127.0.0.1:1'}})).status,403);
        q=await open(second,'separate-profile');
        await q('show-tapes').click();
        await q('local-tapes').filter({hasText:'No tapes saved'}).waitFor();
        await context.close();
        q=await open(second,profile);
        await q('show-tapes').click();
        const card=q('local-tapes article').filter({hasText:'Relaunch check'});
        await card.getByRole('button',{name:'Load',exact:true}).click();
        await q('tape-window').waitFor({state:'hidden'});
        assert.equal(await q('name-a').textContent(),'reference.mp4');
        assert.equal(await q('start-a').inputValue(),'0.5');
        console.log('PASS Swift launch, conflict refusal, invalid settings, token rotation, WebKit profile isolation and TapeDeck relaunch');
    } finally {
        await stop();
        rmSync(home,{recursive:true,force:true});
    }
}
main().catch(error=>{console.error(error);process.exitCode=1;});
