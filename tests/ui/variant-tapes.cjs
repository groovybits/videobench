// Two generated encodes, distinct personal ratings, and a separate profile
// for reopening. No server-side library or scoring service.
const assert=require('node:assert/strict');
require('./local-player.cjs')(async(page,file)=>{
    const q=id=>page.locator('#'+id);
    const click=id=>q(id).click();
    const ready=()=>page.waitForFunction(()=>!document.querySelector('#show-tapes').disabled,null,{timeout:45000});
    const card=name=>q('local-tapes').locator('article').filter({hasText:name});
    const save=async name=>{
        await click('show-tapes');
        await q('tape-title').fill(name);
        await click('save-pair');
        try { await card(name).waitFor({timeout:10000}); }
        catch { throw Error(await q('tape-message').textContent()); }
        await click('close-tapes');
    };
    const measure=async (slot,grade)=>{
        await q('variant').selectOption(String(slot));
        await click('compare');
        await ready();
        assert(Number(await q('count').textContent())>0,await q('status').textContent());
        await click('tab-vmaf');
        await click('vmaf-inspect');
        if (!await q('vmaf-assume').isVisible()) await q('vmaf-options').locator('summary').click();
        await q('vmaf-assume').check();
        await click('vmaf-run');
        await page.locator('#vmaf-feedback:is([data-state=success],[data-state=error])').waitFor({timeout:45000});
        assert.equal(await q('vmaf-feedback').getAttribute('data-state'),'success',await q('vmaf-state').textContent());
        await click('vmaf-close');
        await click('tab-ratings');
        await q('ratings').locator('.ratings-scale button').nth(grade-1).click();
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
    await q('encoder-help').locator('summary').click();
    await q('second-bitrate').fill('750');
    await click('encoder-run');
    await page.getByRole('button',{name:'Save both in TapeDeck…'}).waitFor({timeout:30000});
    await click('encoder-close');
    await measure(0,4);
    await save('One score');
    await measure(1,2);
    await save('Two scores');
    const review=async name=>page.evaluate(async name=>{
        const {tapeTransaction}=await import('./result-store.js');
        return (await tapeTransaction('readonly',c=>c.getAll())).find(c=>c.title===name);
    },name);
    const first=await review('One score'), second=await review('Two scores');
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
    await page.evaluate(async ({rows,payload})=>{
        const {saveTapeMedia}=await import('./result-store.js');
        for (const [i,card] of rows.entries()) {
            const files={};
            for (const [key,{bytes,name,type}] of Object.entries(payload[i]))
                files[key]=new File([Uint8Array.from(atob(bytes),c=>c.charCodeAt(0))],name,{type});
            await saveTapeMedia(card,files);
        }
    },{rows:[first,second],payload});
    const load=async name=>{
        await click('show-tapes');
        await card(name).getByRole('button',{name:'Load',exact:true}).click();
        await q('tape-window').waitFor({state:'hidden'});
    };
    await load(first.title);
    await q('variant').selectOption('1');
    assert.match(await q('tape-review').textContent(),/B2 · No saved VMAF/);
    await page.reload();
    await ready();
    await load(second.title);
    for (const i of [1,0,1]) {
        if (await q('variant').inputValue()!==String(i)) await q('variant').selectOption(String(i));
        const saved=await q('tape-review').textContent();
        const m=second.run.tracks[i].measurement;
        assert(saved.includes('B'+(i+1)+' · Saved VMAF'));
        assert(saved.includes('NEG '+(m.vmaf.mean_milli.neg/1000).toFixed(3)));
        assert(saved.includes(m.ratings[0].score+'/5'));
        assert.equal(await q('quality-mean').textContent(),'');
        await q('tape-review').getByText('View saved graphs').click();
        await q('vmaf-view').waitFor();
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
    await measure(0,5);
    await q('variant').selectOption('1');
    await click('show-tapes');
    await click('queue-review-save');
    await q('tape-message').filter({hasText:/Review saved/}).waitFor();
    await click('close-tapes');
    await reopen();
    assert.equal(await q('variant').inputValue(),'1');
    assert.match(await q('tape-review').textContent(),/VB02 · No saved VMAF/);
    assert.equal(await q('tape-review').getByText('View saved graphs').count(),0);
    await q('variant').selectOption('0');
    assert.equal(await q('tape-review').getByText('View saved graphs').count(),1);
    assert.match(await q('tape-review').textContent(),/5\/5/);
    assert.deepEqual(errors,[]);
    await page.close();
    console.log('PASS B1 and B2 scores, graphs, ratings, absent result, fresh library, repeat save, one-byte change and worker review');
},'empty');
