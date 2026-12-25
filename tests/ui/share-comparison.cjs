// Use a real player export. Serve the stand-alone page from disk and never
// send the CSV, example provider URL, private label or post to a network.
const assert=require('node:assert/strict');
const fs=require('node:fs');
const path=require('node:path');
const {pathToFileURL}=require('node:url');
require('./local-player.cjs')(async player=>{
    await require('./test-card.cjs')(player);
    await player.locator('#download:enabled').waitFor();
    assert.equal(await player.locator('#share-report a').getAttribute('href'),'https://ensomnia.net/lab/share/');
    const saving=player.waitForEvent('download');
    await player.locator('#download').click();
    const data=fs.readFileSync(await (await saving).path());
    const p=await player.context().browser().newPage(), issues=[];
    p.on('pageerror',err=>issues.push(String(err)));
    await p.route(/^https?:/,r=>{issues.push(r.request().url());return r.abort();});
    await p.addInitScript(()=>Object.defineProperty(navigator,'clipboard',{value:{writeText:async t=>{window.saved=t;}}}));
    const file=pathToFileURL(path.resolve(__dirname,'../../tools/share.html')).href;
    await p.goto(file);
    const q=id=>p.locator('#'+id);
    p.setDefaultTimeout(6000);
    await q('card').waitFor();
    const readLink=async()=>{
        await q('copyLink').click();
        return await p.evaluate(()=>window.saved);
    };
    const example=await readLink();
    assert.match(await q('post').inputValue(),/Quick test card.*#signals/);
    const checkWidth=async width=>{
        await p.setViewportSize({width,height:900});
        assert(await p.evaluate(()=>document.documentElement.scrollWidth<=innerWidth));
    };
    for(const width of [320,390,1280]){
        await checkWidth(width);
        if(process.env.POST_SHOT)await p.screenshot({path:process.env.POST_SHOT+width+'.png',fullPage:true});
    }
    const load=buffer=>q('csv').setInputFiles({name:'private-project.csv',mimeType:'text/csv',buffer});
    await load(data);
    await q('name').filter({hasText:'Your comparison'}).waitFor();
    assert.equal(await readLink(),example);
    assert.match(await q('summary').innerText(),/23 matched preview pairs.+-125 to 0 ms/);
    await q('post').fill('What changed?');
    await q('recreate').check();await q('includeResult').check();
    const media='https://drive.google.com/file/d/example/view';
    await q('media').fill(media);
    await q('copyLink').click();
    const link=await p.evaluate(()=>window.saved);
    assert.match(link,/^https:\/\/ensomnia\.net\/lab\/share\/#v1\.23\.-125000\.0\.0\.[0-9.-]+$/);
    await q('copyPost').click();
    const post=await p.evaluate(()=>window.saved);
    assert(post.includes(media) && post.includes(link) && post.includes('What changed?') && !post.includes('private-project'));
    await q('media').fill('https://example.org/tape?X-Amz-Signature=example');
    assert(await q('copyPost').isDisabled() && !(await q('post').inputValue()).includes(media));
    const d=p.waitForEvent('download');await q('download').click();
    const bytes=fs.readFileSync(await (await d).path());
    assert.equal(bytes.readUInt32BE(16),1200);
    assert.equal(bytes.readUInt32BE(20),675);
    if(process.env.POST_SHOT)fs.writeFileSync(process.env.POST_SHOT+'card.png',bytes);
    await p.goto(file+new URL(link).hash);
    await q('readonly').waitFor();
    assert(await q('editor').isHidden());
    assert.equal(await readLink(),example);
    assert.equal(await q('media').inputValue(),'');
    await p.goto(file+'#v1.99.1.2.0.1');
    await q('error').waitFor();assert(await q('result').isHidden());
    await q('example').click();
    await load(Buffer.from('bad file'));await q('error').waitFor();
    assert(await q('result').isHidden());
    await load(Buffer.from(data.toString().replace(/,0,0,0,0,0,0,0,0\r\n/,',1,0,0,1,0,0,0,1\r\n')));
    await q('warnings').waitFor();
    assert.match(await q('warnings').innerText(),/Capture warning on A.*Partial preview on B.*Truncated on B/);
    assert.deepEqual(issues,[]);
    console.log('PASS local paired CSV, PNG, social draft, private link separation, chart round trip and warning flags');
    await p.close();
},'empty');
