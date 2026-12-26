// SPDX-License-Identifier: LGPL-2.1-or-later
// Use TAPEDECK=/absolute/path/to/tapedeck with a build supporting reviews.
// No archive, accounts, external requests or existing recordings required.
const assert=require('node:assert/strict');
const {execFileSync}=require('node:child_process');
const fs=require('node:fs'), path=require('node:path');
const run=require('./local-player.cjs');
run(async(page,file)=>{
    const q=id=>page.locator('#'+id);
    const shelf=async()=>{
        await q('show-tapes').click();
    };
    const lib=file('library');
    const cli=(cmd,...args)=>JSON.parse(execFileSync(process.env.TAPEDECK||'tapedeck',[cmd,lib,...args]));
    const read=(folder,name)=>JSON.parse(fs.readFileSync(path.join(folder,name)));
    const write=(folder,name,value)=>fs.writeFileSync(path.join(folder,name),JSON.stringify(value));
    const initial=cli('add','Generated review',file('a.mp4'),file('b.mp4'));
    const input=file('pair');
    cli('open',initial.id,'VB01',input);
    const doc=read(input,'Tape.json');
    doc.settings.preview={timesUs:[[0,41667,83333],[0,41667,83333]],pairs:[[0,0],[2,2]],
        skipped:[true,false],partial:[false,false],truncated:[false,false],seek:false};
    write(input,'Tape.json',doc);
    const first=cli('record',initial.id,'VB01',input);
    doc.settings.preview.skipped[0]=false;
    doc.settings.preview.pairs.splice(1,0,[1,1]);
    write(input,'Tape.json',doc);
    const last=cli('record',first.id,'VB01',input);
    const rows=cli('reviews',last.id,'VB01');
    const earlier=file('earlier'),latest=file('latest');
    cli('open',last.id,'VB01',earlier,'--review',rows[0].review_id);
    cli('open',last.id,'VB01',latest);
    const files=(folder,names=['A.mp4','B.mp4','Tape.json','Review.json'])=>names.map(n=>path.join(folder,n));
    async function open(folder,position) {
        await shelf();
        await q('library-files').setInputFiles(files(folder));
        await q('tape-window').waitFor({state:'hidden'});
        await q('tape-review').locator('summary').click();
        const card=await q('tape-review').innerText();
        assert(card.includes(position),card);
        return card;
    }
    const previous=await open(earlier,'Review 1 of 2 · Earlier result');
    assert.match(previous,/skipped on A/);
    const pin=q('tape-review').getByRole('button',{name:'Pin for comparison'});
    const grid=q('tape-review').locator('.revision-table');
    await pin.click();
    await q('tape-review').getByText(/Pinned. Open a second/).waitFor();
    page.once('dialog',d=>d.accept());
    await open(latest,'Review 2 of 2 · Latest');
    assert.equal(await grid.count(),1);
    const cells=async key=>grid.locator('tr').filter({has:page.getByText(key,{exact:true})}).locator('td').allTextContents();
    assert.deepEqual(await cells('Pairs'),['2','3']);
    assert.deepEqual(await cells('Unpaired A / B'),['1 / 1','0 / 0']);
    assert.deepEqual(await cells('Capture'),['Capture warning A','No flags']);
    assert.match(await q('tape-review').innerText(),/Same A and B files/);
    assert(await grid.evaluate(t=>t.scrollWidth<=t.clientWidth+1));
    await q('tape-review').getByRole('button',{name:'Unpin review'}).click();
    assert.equal(await grid.count(),0);
    await page.reload();
    await open(earlier,'Review 1 of 2 · Earlier result');
    await shelf();
    const receipt=read(earlier,'Review.json');
    receipt.selected_review_id=rows[1].review_id;
    write(input,'Review.json',receipt);
    await q('library-files').setInputFiles([...files(earlier,['A.mp4','B.mp4','Tape.json']),path.join(input,'Review.json')]);
    await q('tape-message').filter({hasText:/Could not open/}).waitFor();
    await q('close-tapes').click();
    assert.equal(await q('tape-review').innerText(),previous);
    await page.reload();
    const current=await open(latest,'Review 2 of 2 · Latest');
    assert.doesNotMatch(current,/skipped on A/);
    const sample=read(latest,'Review.json');
    const recipe={schema:'videobench.sweep.v1',start_seconds:0,seconds:1,variants:[{crf:28,preset:'fast'}]};
    const show=async()=>{
        await q('tape-review').locator('[data-replay=recipe]').click({timeout:4000});
        await q('encoder-view').waitFor({timeout:4000});
    };
    sample.recipe=recipe;
    write(latest,'Review.json',sample);
    await page.reload();
    await open(latest,'Review 2 of 2 · Latest');
    await show();
    assert.match(await q('encoder-view').innerText(),/CRF 28/);
    assert(await q('encoder-run').isHidden());
    assert(await q('trial-export').isVisible());
    await q('encoder-close').click();
    sample.recipe={schema:'videobench.sweep.v1',seconds:'end',
        variants:[{preset:'fast',bitrate_kbps:1500,width:320,height:180}]};
    write(latest,'Review.json',sample);
    await page.reload();
    await open(latest,'Review 2 of 2 · Latest');
    await show();
    assert(await q('encoder-run').isVisible());
    assert.match(await q('encoder-view').innerText(),/Record in browser → Replace B/);
    if (await page.evaluate(()=>typeof VideoEncoder==='function' && typeof VideoDecoder==='function')) {
        await q('encoder-run').click();
        await q('encoder-status').filter({hasText:/Copy ready in B|Encoding stopped/}).waitFor({timeout:25000});
        assert.match(await q('encoder-status').innerText(),/Copy ready in B/);
        const browser=q('encoder-view').locator('.encoder-check');
        await browser.locator('summary').click();
        assert.equal(await browser.locator('dt').count(),6);
        assert.match(await browser.innerText(),/No text track · Embedded timing unverified/);
        assert.match(await browser.innerText(),/48 frames · Timestamps match/);
        assert.doesNotMatch(await browser.innerText(),/FFmpeg|CRF/);
        const download=page.waitForEvent('download');
        await q('encoder-view').getByRole('button',{name:'Save MP4',exact:true}).click();
        await (await download).saveAs(file('rerun.mp4'));
        const probe=JSON.parse(execFileSync('ffprobe',['-v','error','-select_streams','v:0','-count_frames',
            '-show_entries','stream=codec_name,width,height,nb_read_frames','-of','json',file('rerun.mp4')]));
        assert.deepEqual(probe.streams,[{codec_name:'h264',width:320,height:180,nb_read_frames:'48'}]);
        console.log('PASS browser confirmation produced a 320 × 180 H.264 file with 48 of 48 frames');
    } else console.log('SKIP browser encode without WebCodecs');

    await q('encoder-close').click();
    console.log('PASS browser offers export for CRF and asks before reusing bitrate and size');
    await page.addInitScript(()=>{
        window.requests=[];
        window.webkit={messageHandlers:{videoBenchCapture:{async postMessage(m) {
            if (m.op==='compareTape') return window.otherTape;
            if (m.op==='encode') {window.requests.push(m.settings);return {token:'replay',files:[window.encoded]};}
            if (m.op==='cancelEncode') return true;
            if (m.op!=='select') throw Error('Unexpected operation '+m.op);
            return true;
        }}}};
    });
    await page.reload();
    await q('native-tape-input').waitFor({state:'attached'});
    const transfer=read(earlier,'Tape.json');
    delete transfer.review_id;
    transfer.reviewRecipe=recipe;
    transfer.reviewSelection={number:1,count:2};
    assert(await page.evaluate(text=>window.groovyTape.prepare(text),JSON.stringify(transfer)));
    await q('native-tape-input').setInputFiles(files(earlier,['A.mp4','B.mp4']));
    await q('status').filter({hasText:/Review 1 of 2 · Earlier result/}).waitFor({state:'attached'});
    assert.match(await q('status').textContent(),/2 pairs.*Capture warning on A/);
    await q('tape-review').locator('summary').click({timeout:4000});
    const other=read(latest,'Tape.json');
    other.reviewSelection={number:2,count:2};
    other.reviewRecipe=sample.recipe;
    const compare=q('tape-review').getByRole('button',{name:'Compare with tape…'});
    const use=async value=>{
        await page.evaluate(data=>{window.otherTape=data;},value);
        await compare.click();
    };
    await use(JSON.stringify(other));
    await grid.waitFor();
    assert.deepEqual(await cells('Pairs'),['2','3']);
    assert.deepEqual(await cells('Target'),['CRF 28','1500 kb/s']);
    assert.deepEqual(await cells('Capture'),['Capture warning A','No flags']);
    await use(false);
    await q('tape-review').getByText(/Cancelled/).waitFor();
    other.settings.preview.pairs[0][1]=999;
    await use(JSON.stringify(other));
    await q('tape-review').getByText(/Could not compare/).waitFor();
    assert.deepEqual(await cells('Pairs'),['2','3']);
    await q('tape-review').getByRole('button',{name:'Close comparison'}).click();
    assert.equal(await grid.count(),0);
    console.log('PASS read-only side-by-side comparison, recipes, gaps, native chooser, cancel and stale-data rejection');
    await show();
    assert(await q('encoder-run').isVisible());
    const bytes=fs.readFileSync(file('b.mp4'));
    const encoded={name:'Replayed.mp4',size:bytes.length,modified:1,base64:bytes.toString('base64'),
        receipt:require('./encode-receipt.cjs')()};
    await page.evaluate(f=>{window.encoded=f;window.encoded.receipt.rows[0].option='Unknown';},encoded);
    const before=await q('name-b').textContent();
    await q('encoder-run').click();
    await q('encoder-status').filter({hasText:'B is unchanged'}).waitFor();
    assert.equal(await q('name-b').textContent(),before);
    const beforeA=await q('name-a').textContent();
    const beforeReview=await q('tape-review').textContent();
    assert.match(beforeReview,/Earlier result/);
    await page.evaluate(f=>{window.encoded=f;},
        {...encoded,base64:Buffer.alloc(bytes.length).toString('base64')});
    await q('encoder-run').click();
    await q('encoder-stop').waitFor({state:'hidden',timeout:20000});
    assert.match(await q('encoder-status').textContent(),/player.*B is unchanged/i);
    assert.equal(await q('name-a').textContent(),beforeA);
    assert.equal(await q('name-b').textContent(),before);
    assert.equal(await q('tape-review').textContent(),beforeReview);
    console.log('PASS unreadable native replay preserved both original decks and the open review');
    await page.evaluate(f=>{window.requests=[];window.encoded=f;},encoded);
    assert.deepEqual(await page.evaluate(()=>window.requests),[]);
    await q('encoder-run').click();
    await page.waitForFunction(()=>window.requests.length===1,null,{timeout:5000});
    assert.deepEqual(await page.evaluate(()=>window.requests[0]),recipe);
    const panel=q('encoder-view').locator('.encoder-check');
    await panel.waitFor();
    assert.match(await panel.innerText(),/CRF 28/);
    assert.match(await panel.innerText(),/-crf 28/);
    assert.match(await panel.innerText(),/312.5 kb.s file average/);
    assert(await panel.evaluate(el=>el.scrollWidth<=el.clientWidth+1));
    console.log('PASS simulated Mac encoder confirms the original recipe, rejects a malformed receipt and shows output details');
    console.log('PASS browser opens earlier and latest Rust exports, keeps the current view on mismatch and shows Mac bridge selection');
},'video');
