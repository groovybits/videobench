// Two generated encodes, distinct personal ratings, and a separate profile
// for reopening. No server-side library or scoring service.
const assert=require('node:assert/strict');
require('./local-player.cjs')(async(page,file)=>{
    const q=id=>page.locator('#'+id);
    const click=id=>q(id).click();
    const ready=()=>page.waitForFunction(()=>!document.querySelector('#show-tapes').disabled,null,{timeout:45000});
    const card=name=>q('local-tapes').locator('article').filter({hasText:name});
    const graphAction=()=>q('tape-review').getByRole('button',{name:'View saved graphs',exact:true});
    const graphPosition=()=>q('vmaf-readings').getByRole('slider',{name:'Scored pair'});
    const graphReading=()=>q('vmaf-readings').locator('.vm-readout b').allTextContents();
    const save=async name=>{
        await click('show-tapes');
        await q('tape-title').fill(name);
        await click('save-pair');
        try { await card(name).waitFor({timeout:10000}); }
        catch { throw Error(await q('tape-message').textContent()); }
        await click('close-tapes');
    };
    const measure=async (slot,grade,automatic=false)=>{
        await q('variant').selectOption(String(slot));
        // Restoring a worker export may already start comparison.
        await click('tab-report');
        if (automatic) {
            assert(await q('auto-preview').isChecked());
            await q('repeat-compare').waitFor({timeout:45000});
        } else if (await q('compare').isVisible()) await click('compare');
        else await q('report-action').filter({hasText:/^Compare clips$/}).click();
        await ready();
        assert(Number(await q('count').textContent())>0,await q('status').textContent());
        await click('tab-vmaf');
        // During an inline score Inspect focuses its progress strip. Open the
        // results dialog once the job is complete instead of starting it twice.
        await q('vmaf-cancel').waitFor({state:'hidden',timeout:45000});
        await click('vmaf-inspect');
        await q('vmaf-view').waitFor();
        // The generated source has explicit limited BT.709 tags. When the
        // measurement already exists the input controls are intentionally hidden.
        if (!await graphPosition().isVisible()) await click('vmaf-run');
        await graphPosition().or(page.locator('#vmaf-feedback[data-state=error]')).first().waitFor({timeout:45000});
        assert(await graphPosition().isVisible(),await q('vmaf-state').textContent());
        await graphPosition().fill('8');
        const reading=await graphReading();
        await graphPosition().fill(String(slot+2));
        await click('vmaf-close');
        await click('tab-ratings');
        await q('ratings').locator('.ratings-scale button').nth(grade-1).click();
        return reading;
    };
    await ready();
    await click('options-open');
    for (const id of ['auto-preview','auto-audio','auto-vmaf']) await q(id).uncheck();
    await click('options-close');
    require('node:child_process').execFileSync('ffmpeg',['-nostdin','-v','error','-n','-f','lavfi','-i',
        'testsrc2=s=640x360:r=24:d=1','-an','-vf','setparams=range=tv:color_primaries=bt709:color_trc=bt709:colorspace=bt709',
        '-c:v','libx264','-crf','12','-threads','1',file('a.mp4')]);
    await q('a').setInputFiles(file('a.mp4'));
    await click('encoder-open');
    await require('./encoder-panels.cjs').quick(page);
    await q('second-bitrate').fill('750');
    await click('encoder-run');
    await page.getByRole('button',{name:'Save both in TapeDeck…'}).waitFor({timeout:30000});
    await click('encoder-close');
    const b1Reading=await measure(0,4);
    await save('One score');
    const b2Reading=await measure(1,2);
    await save('Two scores');
    const review=async name=>page.evaluate(async name=>{
        const {tapeTransaction}=await import('./result-store.js');
        return (await tapeTransaction('readonly',c=>c.getAll())).find(c=>c.title===name);
    },name);
    const first=await review('One score'), second=await review('Two scores');
    assert(second.tapeSet?.members.some(member=>member.key==='a' && member.role==='source'));
    assert.equal(first.run.tracks[1].measurement,undefined);
    assert.deepEqual(first.run.tracks[0].measurement,second.run.tracks[0].measurement);
    assert.equal(second.run.active,1);
    for (const [i,t] of second.run.tracks.entries()) {
        assert.equal(t.measurement.slot,i);
        assert.equal(t.measurement.ratings[0].score,[4,2][i]);
        assert.deepEqual(t.measurement.vmaf.source_sha256,[second.run.sourceSHA256,t.sha256]);
        assert(t.graph.bytes>0);
    }
    assert.notEqual(second.run.tracks[0].sha256,second.run.tracks[1].sha256);
    // Move complete tape records into a blank profile without carrying any
    // vote database, live comparison, cache or retained page references.
    const payload=await page.evaluate(async ids=>{
        const {loadTapeMedia}=await import('./result-store.js');
        return Promise.all(ids.map(async id=>{
            const row={};
            for (const [key,f] of Object.entries(await loadTapeMedia(id)))
                row[key]={name:f.name,type:f.type,bytes:await new Promise(resolve=>{
                    const r=new FileReader(); r.onload=()=>resolve(r.result.split(',')[1]); r.readAsDataURL(f);
                })};
            return row;
        }));
    },[first.id,second.id]);
    const original=page;
    page=await original.context().browser().newPage({serviceWorkers:'block'});
    page.setDefaultTimeout(7000);
    const errors=[];
    page.on('pageerror',e=>errors.push(e.message));
    await page.goto(original.url());
    await ready();
    const store=(card,media,state)=>page.evaluate(async ({card,media,state})=>{
        const {saveTapeMedia,tapeTransaction}=await import('./result-store.js');
        const files={};
        for (const [key,{bytes,name,type}] of Object.entries(media))
            files[key]=new File([Uint8Array.from(atob(bytes),c=>c.charCodeAt(0))],name,{type});
        if (state==='missing') delete files.a;
        if (state==='changed') {
            const original=files.a, bytes=new Uint8Array(await original.arrayBuffer());
            bytes[bytes.length-1]^=1;
            files.a=new File([bytes],original.name,{type:original.type});
        }
        if (state==='changed' || state==='original') await tapeTransaction('readwrite',(cards,blobs)=>{
            cards.delete(card.id);
            blobs.delete(card.id);
        });
        await saveTapeMedia(card,files);
    },{card,media,state});
    await store(first,payload[0]);
    const load=async name=>{
        await click('show-tapes');
        await card(name).getByRole('button',{name:'Load',exact:true}).click();
        await q('tape-window').waitFor({state:'hidden'});
    };
    await load(first.title);
    await q('variant').selectOption('1');
    assert.match(await q('tape-review').textContent(),/B2 · No saved VMAF/);
    assert.equal(await graphAction().count(),0);
    await page.reload();
    await ready();
    const savedPair=()=>q('tape-review').getByRole('button',{name:'View saved pair',exact:true});
    for (const [state,error] of [['missing',/Incomplete tape set/],['changed',/measurement changed/]]) {
        await store(second,payload[1],state);
        await click('show-tapes');
        await card(second.title).getByRole('button',{name:'Load',exact:true}).click();
        await q('tape-message').filter({hasText:error}).waitFor();
        await click('close-tapes');
        assert(await q('tape-review').isHidden());
        assert.equal(await graphAction().count(),0);
        assert.equal(await savedPair().count(),0);
    }
    await store(second,payload[1],'original');
    await load(second.title);
    const preview=second.run.tracks[1].report;
    await q('tape-review').getByRole('slider',{name:'Saved preview pair'}).fill('2');
    await savedPair().click();
    await q('tape-review').getByRole('status').filter({hasText:'Paused at the saved times'}).waitFor();
    const videos=await q('originals').locator('video').evaluateAll(videos=>videos.map(v=>[v.paused,v.currentTime]));
    assert.equal(videos.length,2);
    for (const [i,[paused,time]] of videos.entries()) {
        assert(paused && Math.abs(time-preview.sampleTimesUs[i][preview.pairs[1][i]]/1e6)<.002);
    }
    await page.reload();
    await ready();
    await load(second.title);
    assert.equal(await q('variant').inputValue(),'1');
    // Stay on Report for both switches and follow the single current graph action.
    for (const i of [1,0,1]) {
        if (await q('variant').inputValue()!==String(i)) await q('variant').selectOption(String(i));
        assert.equal(await q('tab-report').getAttribute('aria-selected'),'true');
        const saved=await q('tape-review').textContent();
        const m=second.run.tracks[i].measurement;
        assert(saved.includes('B'+(i+1)+' · Saved VMAF'));
        assert(saved.includes('NEG '+(m.vmaf.mean_milli.neg/1000).toFixed(3)));
        assert(saved.includes(m.ratings[0].score+'/5'));
        assert.equal(await q('quality-mean').textContent(),'');
        assert.equal(await graphAction().count(),1);
        await graphAction().click();
        await graphPosition().waitFor();
        assert.equal(await graphPosition().inputValue(),String(i+2));
        await graphPosition().fill('8');
        assert.deepEqual(await graphReading(),[b1Reading,b2Reading][i]);
        await click('vmaf-close');
    }
    await click('show-tapes');
    await q('tape-title').fill('Active B2');
    await click('save-tape');
    await card('Active B2').waitFor();
    await click('close-tapes');
    const single=await review('Active B2');
    assert.deepEqual(single.vmaf,second.run.tracks[1].measurement.vmaf);
    assert.deepEqual(single.ratings,second.run.tracks[1].measurement.ratings);
    assert.deepEqual(single.quality,second.run.tracks[1].graph);
    await save('Resaved');
    assert.deepEqual((await review('Resaved')).run,second.run);
    await page.evaluate(async card=>{
        const {saveTapeMedia,loadTapeMedia}=await import('./result-store.js');
        const media=await loadTapeMedia(card.id);
        card.id=crypto.randomUUID();card.title='Damaged';
        const b=media.other, data=new Uint8Array(await b.arrayBuffer());
        data[data.length-1]^=1;
        media.other=new File([data],b.name,{type:b.type});
        await saveTapeMedia(card,media);
    },second);
    await click('show-tapes');
    await card('Damaged').getByRole('button',{name:'Load',exact:true}).click();
    await q('tape-message').filter({hasText:/measurement changed/}).waitFor();
    await click('close-tapes');
    assert.match(await q('tape-review').textContent(),/B2 · Saved VMAF/);
    await q('start-b').fill('0.25');
    assert(await q('tape-review').isHidden());
    assert.match(await q('report-run').textContent(),/Settings changed/);
    // The same pair of files in a worker export uses a separate review
    // store. Its receipt and track digests authorize the saved numbers.
    const {createHash}=require('node:crypto');
    const hash=bytes=>createHash('sha256').update(bytes).digest('hex');
    const clip=(name,k)=>({name,mimeType:'video/mp4',buffer:Buffer.from(payload[1][k].bytes,'base64')});
    const json=(name,value)=>({name,mimeType:'application/json',buffer:Buffer.from(JSON.stringify(value))});
    const master=clip('A.mp4','a'), encodes=[clip('B.mp4','other'),clip('VB02.mp4','b')];
    const describe=({buffer})=>({bytes:buffer.length,sha256:hash(buffer)});
    const recipe=json('sweep.json',{schema:'videobench.sweep.v1',seconds:'end',
        variants:second.run.tracks.map(t=>({preset:'fast',bitrate_kbps:t.targetKbps}))});
    const queue={schema:'videobench.queue-tape.v1',source:describe(master),sweep_sha256:hash(recipe.buffer),
        variants:encodes.map((media,i)=>({...describe(media),id:'VB0'+(i+1),codec:'h264',attempts:1,
            width:640,height:360,frames:24,manifest_sha256:hash(String(i))}))};
    const tape=json('Tape.json',{format:'groovy-tape/1',settings:{sides:['a','b'],startMs:[0,0],lengthMs:null,preview:null},
        decks:[{side:'a',label:'master.mp4',ext:'mp4',...describe(master)},
            {side:'b',label:'VB01.mp4',ext:'mp4',...describe(encodes[0])}]});
    const reopen=async()=>{
        await page.reload();await ready();
        await click('show-tapes');
        await q('library-files').setInputFiles([master,...encodes,tape,recipe,json('Queue.json',queue)]);
        await q('tape-window').waitFor({state:'hidden'});
    };
    await reopen();
    await measure(0,5,true);
    await q('variant').selectOption('1');
    await click('show-tapes');
    await click('queue-review-save');
    await q('tape-message').filter({hasText:/Review saved/}).waitFor();
    await click('close-tapes');
    await reopen();
    assert.equal(await q('variant').inputValue(),'1');
    await q('report-action').filter({hasText:/^Compare clips$/}).waitFor();
    assert.match(await q('tape-review').textContent(),/VB02 · No saved VMAF/);
    assert.equal(await q('tape-review').getByText('View saved graphs').count(),0);
    await q('variant').selectOption('0');
    assert.equal(await q('tape-review').getByText('View saved graphs').count(),1);
    assert.match(await q('tape-review').textContent(),/5\/5/);
    assert.deepEqual(errors,[]);
    await page.close();
    console.log('PASS B1 and B2 scores, graphs, ratings, absent result, fresh library, repeat save, one-byte change and worker review');
},'empty');
