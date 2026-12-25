'use strict';
// Isolated synthetic experiment recovery across a verified release and the current source.
const assert=require('node:assert/strict');
const {spawn,execFileSync}=require('node:child_process');
const {once}=require('node:events');
const {createInterface}=require('node:readline');
const {join,resolve}=require('node:path');
const {mkdtempSync,readFileSync,rmSync}=require('node:fs');
const {createHash}=require('node:crypto');
const {chromium}=require('playwright');
// Identify the release by its published digest, even when the download was renamed.
const releases = new Map([
    ['1c805546d2e2406f87255456ccea8eb1c92e934c1e4a829ef6c265f55d9bdf3e', '0.8.0'],
    ['b35779d090f4c6c56140fda0d155476fe49b70c0f1e0b6b4be274d2e4f9e1684', '0.9.0'],
]);
const candidate=readFileSync(join(__dirname,'../../lab/videobench/index.html'),'utf8')
    .match(/data-player-build="([^"]+)"/)[1];
const install=readFileSync(join(__dirname,'../../INSTALL.md'),'utf8');
for (const version of releases.values()) {
    const zipName=`VideoBench-${version}.zip`;
    assert.ok(install.includes(`/releases/download/suite-v${version}/${zipName}`) &&
        install.includes(`node tests/ui/upgrade.cjs /path/to/${zipName}`),'Update the recovery instructions with the tested baseline');
}
if (!process.argv[2]) throw new Error('Supply one verified VideoBench 0.8.0 or 0.9.0 release ZIP.');
const release=resolve(process.argv[2]);
const baseline=releases.get(createHash('sha256').update(readFileSync(release)).digest('hex'));
assert.ok(baseline,'Unrecognized release ZIP. Check the version and SHA-256 before continuing.');
const incoming=resolve(__dirname,'../..');
const dir=mkdtempSync(join(require('node:os').tmpdir(),'bench-upgrade-')), previous=join(dir,'videobench');
const sha=buffer=>createHash('sha256').update(buffer).digest('hex');
const file=name=>join(dir,name);
let browser,server,origin,url,port=0;
async function stop() {
    if(server && server.exitCode===null && !server.signalCode){
        const stopped=once(server,'exit'); server.kill('SIGTERM'); await stopped;
    }
}
async function serve(cwd){
    await stop();
    server=spawn('python3',['-IB','-c',
        'import sys;sys.path.insert(0,"tools");import serve;serve.main()','--port',String(port)],
        {cwd,stdio:['ignore','pipe','inherit']});
    const input=createInterface({input:server.stdout});
    const [address]=await Promise.race([once(input,'line',{signal:AbortSignal.timeout(8000)}),
        once(server,'exit').then(()=>{throw new Error('Player exited before opening loopback')})]);
    assert.match(address,/^http:\/\/127\.0\.0\.1:\d+\/videobench\/$/);
    if(url) assert.equal(address,url); else {
        url=address;origin=new URL(url).origin;port=new URL(url).port;
    }
}
async function run(){
    assert.equal(releases.get(sha(readFileSync(release))),baseline,'Release changed before unpacking');
    execFileSync('unzip',['-q',release,'videobench/lab/*','videobench/tools/serve.py','videobench/tools/verify.py','-d',dir]);
    // Exactly the two silent fixtures in tests/ui/fixtures.sh.
    const ffmpeg=(...args)=>execFileSync('ffmpeg',['-nostdin','-loglevel','error','-n',...args],{cwd:dir});
    ffmpeg('-f','lavfi','-i','testsrc2=size=640x360:rate=24:duration=2','-an','-c:v','libx264','-crf','13','-threads','2','a.mp4');
    ffmpeg('-i','a.mp4','-vf',"select='not(eq(n,15))',setpts=N/(24*TB)",'-an','-c:v','libx264','-crf','21','-threads','2','b.mp4');
    await serve(previous);
    browser=await chromium.launch({executablePath:process.env.CHROME_PATH,headless:true,args:['--mute-audio',
      '--disable-background-networking','--disable-extensions','--disable-sync','--disable-component-update',
      '--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE 127.0.0.1']});
    const page=await browser.newPage({viewport:{width:1400,height:980},serviceWorkers:'block'});
    const issues=[], scripts=new Map();
    let joins=0;
    await page.context().route('**/*',route=>{
        const r=route.request(), u=new URL(r.url());
        if(u.origin!==origin && !['blob:','data:'].includes(u.protocol)){
            issues.push(u.origin);return route.abort();
        }
        if(r.method()==='POST'){
            if(!u.pathname.startsWith('/_queue/') || r.postData()){issues.push('unexpected POST');return route.abort();}
            if(u.pathname==='/_queue/join') joins++;
        }
        return route.continue();
    });
    page.on('pageerror',e=>issues.push(e.message));
    page.on('response',r=>{
        const path=new URL(r.url()).pathname;
        if(['/videobench/bench.js','/videobench/result-store.js'].includes(path))
            scripts.set(path,r.body().then(sha));
    });
    await page.addInitScript(()=>{
        window.compared=0;
        document.addEventListener('benchmeasured',()=>window.compared++);
    });
    page.setDefaultTimeout(9000);
    const q=id=>page.locator('#'+id);
    const version=async (expected,root)=>{
        assert.equal(await page.locator('body').getAttribute('data-player-build'),expected);
        for(const name of ['/videobench/bench.js','/videobench/result-store.js']){
            assert.equal(await scripts.get(name),sha(readFileSync(join(root,'lab',name))));
        }
    };
    console.log('Browser',browser.version());
    await page.goto(url+'#avc-preview');
    await version(baseline,previous);
    // Adapted from tests/ui/experiment.cjs. Choose the real two-rate encoder.
    // The released player can start a fourth comparison on its own when B
    // is recorded. This fixture runs exactly the three explicit comparisons.
    await q('options-open').click();
    await q('auto-preview').uncheck();
    await q('options-close').click();
    await q('avc-control').check();
    for(const side of ['a','b']) await q(side).setInputFiles(file(side+'.mp4'));
    await q('compare').click();
    await q('results').waitFor({timeout:30000});
    await q('tab-gsi').click();
    await page.locator('#gi-review[open] #gi-model').waitFor();
    await q('gi-read').click();
    assert.match(await q('gi-coverage').textContent(),/47 pairs · A 1 of 48 unpaired · B 0 of 47 unpaired/);
    await q('gi-plan-toggle').click();
    await q('gi-rates').click();
    await q('gi-low').fill('610');
    await q('gi-high').fill('1250');
    await q('gi-edit').click();
    await q('encoder-run').click();
    await page.getByRole('button',{name:'Save both in TapeDeck…'}).waitFor({timeout:30000});
    const copies=[];
    for(const [i,rate] of [610,1250].entries()){
        const [item]=await Promise.all([page.waitForEvent('download'),page.getByRole('button',
            {name:'Save B'+(i+1)+' · '+rate+' kb/s',exact:true}).click()]);
        copies.push(sha(readFileSync(await item.path())));
    }
    assert.notEqual(copies[0],copies[1]);
    await q('encoder-close').click();
    await q('tab-report').click();
    await q('start-a').fill('0.125');
    await q('span').fill('1');
    for(const [slot,cue] of ['0.25','0.375'].entries()){
        await q('variant').selectOption(String(slot));
        await q('start-b').fill(cue);
        await q('compare').click();
        await q('results').waitFor({timeout:30000});
    }
    const title='Measured pair';
    const row=page.locator('#local-tapes article').filter({hasText:title});
    await q('show-tapes').click();
    await q('tape-title').fill(title);
    await q('save-pair').click();
    await row.waitFor();
    const readTape=()=>page.evaluate(async title=>{
        const {tapeTransaction}=await import('./result-store.js');
        const cards=await tapeTransaction('readonly',store=>store.getAll());
        const card=cards.find(c=>c.title===title);
        const media=await tapeTransaction('readonly',(_,store)=>store.get(card.id));
        const digest=async f=>Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',await f.arrayBuffer())),
            n=>n.toString(16).padStart(2,'0')).join('');
        return {card,hashes:await Promise.all([media.a,media.other,media.b].map(digest))};
    },title);
    const snapshot=await readTape();
    const {run}=snapshot.card;
    assert.deepEqual(snapshot.hashes,[sha(readFileSync(file('a.mp4'))),...copies]);
    assert.equal(run.active,1);
    assert.equal(run.version,baseline);
    assert.deepEqual(run.tracks.map(t=>t.cue),['0.25','0.375']);
    const lines=run.tracks.map(({report})=>{
        assert.deepEqual(report.samples,[24,24]);
        const n=report.pairs.length;
        assert(n>0);
        return n+' pairs · A '+(24-n)+' of 24 unpaired · B '+(24-n)+' of 24 unpaired';
    });
    console.log('Saved',baseline,lines);
    const compareCount=await page.evaluate(()=>window.compared);
    assert.equal(compareCount,3);
    const joinsBefore=joins;
    for(const [root,build] of [[incoming,candidate],[previous,baseline]]){
        await serve(root);
        scripts.clear();
        await page.reload();
        await version(build,root);
        await q('show-tapes').click();
        await row.waitFor();
        assert.deepEqual(await readTape(),snapshot);
        await row.getByRole('button',{name:'Load',exact:true}).click();
        await q('tape-window').waitFor({state:'hidden'});
        assert.equal(await q('start-a').inputValue(),'0.125');
        assert.equal(await q('span').inputValue(),'1');
        assert.equal(await q('variant').inputValue(),'1');
        for(const slot of [1,0,1]){
            if(await q('variant').inputValue()!==String(slot)) await q('variant').selectOption(String(slot));
            await page.waitForFunction(cue=>document.querySelector('#start-b').value===cue,run.tracks[slot].cue);
            await page.waitForFunction(slot=>document.querySelector('#report-run strong')?.textContent.startsWith('B'+(slot+1)+' selected'),slot);
            const summaries=await q('report-run').locator('span,strong').allTextContents();
            assert.equal(summaries.length,2);
            for(const [i,line] of lines.entries())assert(summaries[i].includes(line),summaries[i]);
        }
        assert.deepEqual(await readTape(),snapshot);
        assert.equal(await page.evaluate(()=>window.compared),0);
        assert.equal(joins,joinsBefore);
        assert.deepEqual(issues,[]);
        console.log('PASS',build,'B2 → B1 → B2, 0.125/0.25/0.375 s, length 1 s, both reports and three media digests intact, no new compare or queue join');
    }
}
run().catch(e=>{console.error(e);process.exitCode=1;}).finally(async()=>{
    await stop();await browser?.close();rmSync(dir,{recursive:true,force:true});
});
