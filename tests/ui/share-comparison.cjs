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
    // Inspect the actual labels drawn by this page, even when a browser
    // dithers a fresh raster of the same chart. Leave drawing unchanged.
    await p.addInitScript(()=>{
        // Never invoke an installed model. Record only this synthetic fixture.
        const mock=window.writerMock={checks:0,created:0,closed:0,prompts:[],state:'available',
            answer:'Where do the clocks diverge?'};
        Object.defineProperty(window,'LanguageModel',{value:{
            availability:async()=>{mock.checks++;return mock.state;},
            create:async({signal})=>{
                mock.created++;
                mock.signal=signal;
                return {
                    prompt:async text=>{
                        mock.prompts.push(text);
                        if(mock.fail)throw Error('Synthetic model error');
                        if(mock.delay)return new Promise(resolve=>{mock.finish=resolve;});
                        return mock.answer;
                    },
                    destroy:()=>{mock.closed++;}
                };
            }
        }});
        const proto=CanvasRenderingContext2D.prototype;
        const draw=proto.fillText;
        window.drawn=[];
        proto.fillText=function(text,...args){
            window.drawn.push(String(text));
            return draw.call(this,text,...args);
        };
    });
    await p.goto(file);
    const q=id=>p.locator('#'+id);
    p.setDefaultTimeout(6000);
    await q('card').waitFor();
    const readLink=async()=>{
        await q('copyLink').click();
        return await p.evaluate(()=>window.saved);
    };
    const labels=()=>p.evaluate(()=>window.drawn.splice(0));
    const metadata=png=>{
        // Compare every non-pixel chunk, including any text or EXIF.
        const out=[];
        for(let i=8;i<png.length;){
            const end=i+12+png.readUInt32BE(i);
            assert(end<=png.length);
            if(png.toString('ascii',i+4,i+8)!=='IDAT')out.push(png.subarray(i,end));
            i=end;
        }
        return out;
    };
    const chart=async()=>{
        const href=await q('download').getAttribute('href');
        assert.match(href,/^data:image\/png;base64,/);
        return Buffer.from(href.split(',')[1],'base64');
    };
    const example=await readLink();
    const expectedLabels=await labels();
    assert(expectedLabels.includes('Matched preview pairs'));
    const expectedMeta=metadata(await chart());
    const examplePost=await q('post').inputValue();
    assert.match(examplePost,/Quick test card.*#test-tapes/);
    const checkWidth=async width=>{
        await p.setViewportSize({width,height:900});
        assert(await p.evaluate(()=>document.documentElement.scrollWidth<=innerWidth));
    };
    for(const width of [320,390,1280]){
        await checkWidth(width);
        await q('clip-help').locator('summary').click();
        assert.match(await q('clip-help').innerText(),/Report → Annotated MP4/);
        await checkWidth(width);
        await q('clip-help').locator('summary').click();
        if(process.env.POST_SHOT)await p.screenshot({path:process.env.POST_SHOT+width+'.png',fullPage:true});
    }
    const load=(buffer,name='private-project.csv')=>q('csv').setInputFiles({name,mimeType:'text/csv',buffer});
    await load(data);
    await q('name').filter({hasText:'Your comparison'}).waitFor();
    assert.equal(await readLink(),example);
    const expectedChart=await chart();
    assert.deepEqual(await labels(),expectedLabels);
    assert.deepEqual(metadata(expectedChart),expectedMeta);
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
    assert((await chart()).equals(expectedChart),'A private draft or media link changed the PNG');
    assert(post.includes(media) && post.includes(link) && post.includes('What changed?') && !post.includes('private-project'));
    await q('media').fill('https://example.org/tape?X-Amz-Signature=example');
    assert(await q('copyPost').isDisabled() && !(await q('post').inputValue()).includes(media));
    // A link must pass the same review at input and at clipboard time.
    const storage='https://files.example.org/review/tape.mp4';
    for(const bad of ['http://files.example.org/tape', 'https://viewer@files.example.org/tape',
        storage+'?temporary=example',storage+'#private',media+'?usp=sharing&extra=yes']){
        await q('media').fill(bad);
        assert(await q('copyPost').isDisabled() && await q('mediaError').isVisible());
        assert(!(await q('post').inputValue()).includes(bad));
    }
    for(const good of [storage,media+'?usp=sharing',media+'?usp=drive_link']){
        await q('media').fill(good);
        assert(await q('copyPost').isEnabled());
        await q('copyPost').click();
        assert((await p.evaluate(()=>window.saved)).includes('View media '+good));
        assert.equal(await readLink(),link);
    }
    const clean=await q('post').inputValue();
    const changed=clean+'?temporary=example';
    await q('post').fill(changed);
    assert(await q('copyPost').isDisabled() && await q('postError').isVisible());
    await q('recreate').uncheck();
    assert(await q('copyPost').isDisabled());
    await q('post').fill('Compare the timing at 1.25 s.');
    await q('media').fill(storage);
    assert(await q('copyPost').isEnabled() && await q('postError').isHidden());
    await q('post').evaluate((e,value)=>{e.value=value;},changed);
    await q('copyPost').click();
    assert(await q('copyPost').isDisabled() && await q('fallback').isHidden());
    assert.equal(await p.evaluate(()=>window.saved),link);
    await q('post').fill('Second take');
    await q('media').fill(media);
    const expected=await q('post').inputValue();
    const blockCopy=()=>p.evaluate(()=>{navigator.clipboard.writeText=async()=>{throw Error('unavailable');};});
    const allowCopy=()=>p.evaluate(()=>{navigator.clipboard.writeText=async t=>{window.saved=t;};});
    await blockCopy();
    await q('copyPost').click();
    await q('manual').waitFor();
    assert.equal(await q('manual').inputValue(),expected);
    await q('post').fill('New caption '+storage+'?temporary=example');
    assert(await q('copyPost').isDisabled() && await q('fallback').isHidden());
    assert.equal(await q('manual').inputValue(),'');
    await q('post').fill('A draft under review');
    await p.evaluate(()=>{navigator.clipboard.writeText=()=>new Promise((_,deny)=>{window.denyCopy=deny;});});
    await q('copyPost').click();
    await q('post').fill('Replacement caption');
    await p.evaluate(()=>window.denyCopy(Error('unavailable')));
    assert(await q('fallback').isHidden());
    assert.equal(await q('manual').inputValue(),'');
    await allowCopy();
    const d=p.waitForEvent('download');await q('download').click();
    const bytes=fs.readFileSync(await (await d).path());
    assert(bytes.equals(expectedChart),'The delivered PNG differed from the measurements-only chart');
    assert.equal(bytes.readUInt32BE(16),1200);
    assert.equal(bytes.readUInt32BE(20),675);
    if(process.env.POST_SHOT)fs.writeFileSync(process.env.POST_SHOT+'card.png',bytes);
    await p.goto(file+new URL(link).hash);
    await q('readonly').waitFor();
    assert(await q('editor').isHidden());
    assert.deepEqual(await labels(),expectedLabels);
    assert.deepEqual(metadata(await chart()),expectedMeta);
    assert.equal(await readLink(),example);
    assert.equal(await q('media').inputValue(),'');
    await p.goto(file+'#v1.99.1.2.0.1');
    await q('error').waitFor();assert(await q('result').isHidden());
    await q('example').click();
    await load(Buffer.from('bad file'));await q('error').waitFor();
    assert(await q('result').isHidden());
    await load(Buffer.from(data.toString().replace(/,0,0,0,0,0,0,0,0\r\n/,',1,0,0,1,0,0,0,1\r\n')));
    await q('warnings').waitFor();
    const warningChart=await chart();
    assert(!warningChart.equals(expectedChart),'A changed measurement warning should change the chart');
    assert.match(await q('warnings').innerText(),/Capture warning on A.*Partial preview on B.*Truncated on B/);
    // Check consent, the exact data boundary, and an unchanged draft until Apply.
    const writer=q('writer').locator('summary');
    const question='Where do the clocks diverge?';
    const facts='23 matched preview pairs. B minus A minimum -125 ms, maximum 0 ms.';
    const initial=await q('post').inputValue();
    await q('post').fill('Private caption');
    await q('media').fill(storage);
    await q('includeResult').check();
    await q('recreate').check();
    const original=await q('post').inputValue();
    const saved=await p.evaluate(()=>window.saved);
    await writer.click();
    assert.equal(await q('writerFacts').innerText(),facts);
    assert.equal(await p.evaluate(()=>writerMock.checks),0);
    for(const state of ['downloadable','downloading','unavailable']){
        await p.evaluate(state=>{writerMock.state=state;},state);
        await q('suggest').click();
        await q('writerStatus').filter({hasText:'edit and copy'}).waitFor();
        assert.equal(await p.evaluate(()=>writerMock.created),0);
        assert(await q('copyPost').isEnabled());
    }
    await p.evaluate(()=>{writerMock.state='available';});
    const suggest=async()=>{
        await q('suggest').click();
        await q('writerPreview').waitFor();
    };
    await suggest();
    const prompt=await p.evaluate(()=>writerMock.prompts[0]);
    assert.equal(await p.evaluate(()=>writerMock.prompts.length),1);
    assert.equal(prompt.split('\n').at(-1),facts);
    assert.doesNotMatch(prompt,/private|https|\.csv|View media|Capture warning|Partial preview|Truncated/i);
    assert.equal(await q('post').inputValue(),original);
    assert.equal(await p.evaluate(()=>writerMock.closed),1);
    await q('dismissSuggestion').click();
    assert(await q('writerPreview').isHidden());
    assert.equal(await q('post').inputValue(),original);
    await p.evaluate(()=>{writerMock.fail=true;});
    await q('suggest').click();
    await q('writerStatus').filter({hasText:'edit and copy'}).waitFor();
    assert.equal(await p.evaluate(()=>writerMock.closed),2);
    assert(await q('copyPost').isEnabled());
    await p.evaluate(()=>{writerMock.fail=false;});
    for(const answer of ['Can you see example.org?', 'What about https://example.org?', 'Is it 42 ms?', '<b>Can you see this?</b>']){
        await p.evaluate(answer=>{writerMock.answer=answer;},answer);
        await q('suggest').click();
        await q('writerStatus').filter({hasText:'edit and copy'}).waitFor();
        assert(await q('writerPreview').isHidden());
        assert.equal(await q('post').inputValue(),original);
    }
    await p.evaluate(question=>{writerMock.answer=question;},question);
    await suggest();
    const proposal=[question,...initial.split('\n').slice(1),original].join('\n');
    assert.equal(await q('writerPreview').textContent(),proposal);
    await checkWidth(320);
    await checkWidth(1280);
    await q('applySuggestion').click();
    assert.equal(await q('post').inputValue(),proposal);
    assert.equal(await p.evaluate(()=>window.saved),saved);
    assert((await chart()).equals(warningChart));
    await writer.click();
    await suggest();
    assert.equal(await q('writerPreview').textContent(),proposal);
    await q('applySuggestion').click();
    assert.equal(await q('post').inputValue(),proposal,'Using the same suggestion twice must keep one opening');
    await writer.click();
    await suggest();
    await q('post').fill('Edited after preview');
    assert(await q('applySuggestion').isHidden());
    await suggest();
    await q('media').fill('');
    assert(await q('writerPreview').isHidden());
    await suggest();
    await q('includeResult').uncheck();
    assert(await q('writerPreview').isHidden());
    // Silent browser restoration must invalidate a preview at apply time, too.
    await suggest();
    await q('post').evaluate(e=>{e.value='Restored by browser';});
    await q('applySuggestion').click();
    assert.equal(await q('post').inputValue(),'Restored by browser');
    // Switch reports with a complete draft still visible in the manual-copy box.
    const prepareDraft=async()=>{
        await q('post').fill('Review this take');
        await q('includeResult').check();
        await q('recreate').check();
        await q('media').fill(storage);
        await blockCopy();
        await q('copyPost').click();
        await q('manual').waitFor();
        assert((await q('manual').inputValue()).includes(storage));
        await allowCopy();
    };
    const checkSelection=async(draft,demo)=>{
        assert(await q('fallback').isHidden());
        assert.equal(await q('manual').inputValue(),'');
        assert.equal(await q('media').inputValue(),'');
        assert.equal(await q('includeResult').isChecked(),false);
        assert.equal(await q('recreate').isChecked(),demo);
        assert(await q('warnings').isHidden());
        assert.equal(await q('post').inputValue(),draft);
        await q('copyPost').click();
        assert.equal(await p.evaluate(()=>window.saved),draft);
    };
    await prepareDraft();
    const calls=await p.evaluate(()=>{writerMock.delay=true;return writerMock.created;});
    await q('suggest').click();
    await p.waitForFunction(()=>!!writerMock.finish);
    // A second queued activation must not start another model session.
    await q('suggest').dispatchEvent('click');
    assert.equal(await p.evaluate(()=>writerMock.created),calls+1);
    // Keep only the first two matching pairs of the synthetic card.
    await labels();
    await load(Buffer.from(data.toString().split(/\r?\n/).slice(0,3).join('\r\n')),'second-report.csv');
    await q('summary').filter({hasText:'2 matched preview pairs'}).waitFor();
    assert(await p.evaluate(()=>writerMock.signal.aborted));
    await p.evaluate(()=>writerMock.finish(writerMock.answer));
    await p.waitForFunction(()=>writerMock.closed===writerMock.created);
    assert.equal(await q('writerPreview').textContent(),'');
    assert(await q('applySuggestion').isHidden());
    assert.match(await q('writerFacts').textContent(),/^2 matched preview pairs/);
    await checkSelection('VideoBench comparison\n2 matched preview pairs. B minus A clock range 0 ms. Unpaired pictures excluded.',false);
    assert.equal(new URL(await readLink()).hash,'#v1.2.0.0.0.0.0');
    const secondChart=await chart();
    assert(!secondChart.equals(warningChart));
    const secondLabels=await labels();
    assert(secondLabels.includes('2') && secondLabels.includes('0 ms'));
    await prepareDraft();
    await q('example').click();
    await checkSelection(examplePost,true);
    assert.equal(await readLink(),example);
    assert.deepEqual(await labels(),expectedLabels);
    assert(!(await chart()).equals(secondChart));
    assert.deepEqual(issues,[]);
    console.log('PASS local paired CSV, PNG, social draft, private link separation, chart round trip, warning flags, report replacement and reset, optional writing help with a mock model');
    await p.close();
},'empty');
