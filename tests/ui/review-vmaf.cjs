// SPDX-License-Identifier: LGPL-2.1-or-later
// Generated, offline media. TAPEDECK must support immutable measured reviews.
const assert=require('node:assert/strict');
const {execFileSync}=require('node:child_process');
const fs=require('node:fs'), path=require('node:path');
const run=require('./local-player.cjs');
run(async(page,file)=>{
    // Count actual scoring workers across reloads. The two explicit runs
    // below also serve as a positive control for this observation.
    let scoringRuns=0;
    page.on('worker',worker=>{
        if (new URL(worker.url()).pathname.endsWith('/quality-worker.js')) scoringRuns++;
    });
    const q=id=>page.locator('#'+id);
    const shelf=()=>q('show-tapes').click();
    const download=async(button,where)=>{
        const [job]=await Promise.all([page.waitForEvent('download'),button.click()]);
        await job.saveAs(where);
        const text=fs.readFileSync(where,'utf8');
        return where.endsWith('.csv')?text.trimEnd().split(/\r?\n/).map(line=>line.split(',')):JSON.parse(text);
    };
    const cli=(cmd,...args)=>JSON.parse(execFileSync(process.env.TAPEDECK||'tapedeck',
        [cmd,file('library'),...args]));
    const initial=cli('add','Generated measurement',file('a.mp4'),file('b.mp4'));
    const pair=file('pair');
    cli('open',initial.id,'VB01',pair);
    for(const side of ['a','b'])await q(side).setInputFiles(file(side+'.mp4'));
    const save=async(label)=>{
        await q('tape-title').fill(label);
        await q('save-tape').click();
        const card=q('local-tapes').locator('article').filter({hasText:label});
        await card.waitFor().catch(async e=>{console.log(await q('tape-message').textContent());throw e;});
        return card;
    };
    const score=async(bookmark=false)=>{
        await q('tab-vmaf').click();
        await q('vmaf-inspect').click();
        if (!await q('vmaf-assume').isVisible()) await q('vmaf-options').locator('summary').click();
        await q('vmaf-assume').check();
        await q('vmaf-run').click();
        await page.locator('#vmaf-feedback:is([data-state=success],[data-state=error])').waitFor({timeout:90000});
        assert.match(await q('vmaf-state').innerText(),/Both file digests match/);
        const report=await download(q('vmaf-json'),file('score.json'));
        if (bookmark) {
            await q('vmaf-readings').getByLabel('Quality metric').selectOption('1');
            await q('vmaf-readings').locator('.vm-position').fill('31');
        }
        await q('vmaf-close').click();
        await q('tab-report').click();
        return report;
    };
    // The preview stops a second early. Check the saved full-file graph
    // through the deliberate A 15 gap and beyond the end of that preview.
    async function checkGraph(source,expectedRuns,metric='0',row=0) {
        await q('tape-review').getByRole('button',{name:'View saved graphs'}).click();
        const readings=q('vmaf-readings');
        await readings.locator('canvas.vm-trace').waitFor();
        const slider=readings.locator('.vm-position');
        const {pairs}=source.alignment;
        assert.equal(await slider.inputValue(),String(row));
        const picker=readings.getByLabel('Quality metric');
        assert.equal(await picker.inputValue(),metric);
        assert.deepEqual((await readings.locator('.vm-readout b').allTextContents()).slice(0,3),
            [row,...pairs[row].slice(0,2)].map(String));
        await picker.selectOption('0');
        const after=pairs.findIndex(([a])=>a>15);
        assert(after>0);
        assert.equal(await slider.getAttribute('max'),String(pairs.length-1));
        for (const i of [after-1,after,pairs.length-1]) {
            await slider.fill(String(i));
            const expected=[i,...pairs[i].slice(0,2)].map(String);
            expected.push(source.frames[i].metrics.neg.toFixed(2));
            assert.deepEqual(await readings.locator('.vm-readout b').allTextContents(),expected);
        }
        const [cols,...rows]=await download(q('vmaf-csv'),file('restored.csv'));
        assert.deepEqual(cols.slice(0,4),['pair','reference_frame','encode_frame','distance']);
        for (const model of ['neg','v1','legacy']) assert(cols.includes(model));
        assert.equal(rows.length,pairs.length);
        rows.forEach((row,i)=>assert.deepEqual(row.map(Number),
            [i,...pairs[i],...cols.slice(4).map(k=>source.frames[i].metrics[k])]));
        await q('vmaf-close').click();
        assert.equal(scoringRuns,expectedRuns,'Restoring the graph started another score');
    }
    // Score before running Compare. The archived score must not invent
    // a preview or a 0-pair failed comparison.
    const first=await score();
    assert.equal(scoringRuns,1);
    await shelf();
    const only=await save('Score only');
    assert.match(await q('tape-message').innerText(),/Full-file VMAF saved/);
    assert.doesNotMatch(await only.innerText(),/preview|pairs/);
    const single=file('single');
    cli('open',initial.id,'VB01',single);
    const standalone=await download(only.getByRole('button',{name:/Tape.json/}),path.join(single,'Tape.json'));
    assert.equal(standalone.settings.preview,null);
    assert.equal(standalone.settings.vmaf_graph.schema,'videobench.vmaf-graph.v1');
    assert.deepEqual(standalone.settings.vmaf.source_sha256,first.source_sha256);
    assert.equal(standalone.settings.vmaf.scored,first.frames.length);
    const checkOnly=async()=>{
        await q('tape-window').waitFor({state:'hidden'});
        const details=q('tape-review').locator('details[open]');
        await details.waitFor();
        const text=await details.innerText();
        assert.match(text,/Saved VMAF · Full files/);
        assert(text.includes((standalone.settings.vmaf.mean_milli.neg/1000).toFixed(3)));
        assert.doesNotMatch(text,/no saved comparison|0 pairs|preview pairs/);
    };
    await page.reload();
    await shelf();
    await only.getByRole('button',{name:'Load',exact:true}).click();
    await checkOnly();
    await checkGraph(first,1);
    console.log('PASS VMAF-only → shelf → reload → interactive graph without rescoring');
    await page.reload();
    for(const side of ['a','b'])await q(side).setInputFiles(file(side+'.mp4'));
    // Keep the preview deliberately shorter than the two complete VMAF inputs.
    await q('span').evaluate(el=>{el.value='1';el.dispatchEvent(new Event('input'));});
    await q('compare').click();
    await page.waitForFunction(()=>!document.getElementById('show-tapes').disabled,null,{timeout:30000});
    assert(Number(await q('count').textContent())>0,await q('status').textContent());
    if (await q('show-gaps').isVisible()) await q('show-gaps').uncheck();
    await q('timeline').fill('4');
    await q('tab-ratings').click();
    assert(await q('ratings').locator('.ratings-scale').isVisible());
    await q('ratings').locator('.ratings-scale button').nth(4).click();
    await q('tab-report').click();
    const report=await score(true);
    assert.equal(scoringRuns,2);
    await shelf();
    const row=await save('Original measurement');
    assert.match(await row.innerText(),/Saved VMAF/);
    const tape=await download(row.getByRole('button',{name:/Tape.json/}),path.join(pair,'Tape.json'));
    const {settings:{vmaf:v,preview,lengthMs}}=tape;
    assert.deepEqual(tape.settings.selection,{previewPair:3,quality:{row:31,metric:'v1'}});
    assert.deepEqual(tape.settings.ratings,[{type:'overall',score:5,pair:4}]);
    assert.equal(tape.settings.readings.length,preview.pairs.length);
    assert.equal(lengthMs,1000);
    assert.equal(tape.settings.vmaf_graph.rows.length,report.frames.length);
    assert(preview.timesUs[0].length<48);
    assert.deepEqual(v.counts,[48,47]);
    assert.equal(v.scored,report.frames.length);
    assert(v.scored>0 && v.scored<=47);
    assert.equal(v.scope,'full-files');
    assert.equal(v.engine,report.engine);
    assert.equal(v.version,report.version);
    assert.deepEqual(v.source_sha256,report.source_sha256);
    assert.deepEqual(v.assumed709,[true,true]);
    assert.deepEqual(v.models,report.models);
    for (const k of ['neg','legacy','v1'])assert.equal(v.mean_milli[k],
        Math.round(report.frames.reduce((sum,f)=>sum+f.metrics[k],0)/v.scored*1000));
    assert(report.alignment.pairs.every(([a,b])=>a===b+Number(b>=15)));
    console.log('PASS 1 s preview',preview.pairs.length,'pairs, separate full-file measurement',
        v.scored+' of 48/47, verified means',v.mean_milli);
    const saved=cli('record',initial.id,'VB01',pair);
    const rows=cli('reviews',saved.id,'VB01');
    assert.deepEqual(rows[0].summary.vmaf.mean_milli,v.mean_milli);
    const folder=file('verified');
    cli('open',saved.id,'VB01',folder,'--review',rows[0].review_id);
    const result=JSON.parse(fs.readFileSync(path.join(folder,'Tape.json')));
    assert.deepEqual(result.settings,tape.settings);
    await q('close-tapes').click();
    // Even a report with matching files must not impersonate a local run.
    await q('tab-vmaf').click();
    await q('vmaf-inspect').click();
    const imported={...report,frames:report.frames.map(f=>({...f,metrics:{...f.metrics,neg:0,vmaf:0}}))};
    fs.writeFileSync(file('import.json'),JSON.stringify(imported));
    await q('vmaf-file').setInputFiles(file('import.json'));
    await q('vmaf-readings').locator('.vm-models b').first().filter({hasText:/^0\.00$/}).waitFor();
    await q('vmaf-close').click();
    await shelf();
    const other=await save('Report import');
    assert.doesNotMatch(await other.innerText(),/Saved VMAF/);
    const inspect=async()=>{
        await q('tape-window').waitFor({state:'hidden'});
        await q('tape-review').locator('details[open]').waitFor();
        const card=await q('tape-review').innerText();
        assert(card.includes('Full files · A '+v.scored+'/48 · B '+v.scored+'/47 scored'),card);
        assert(card.includes((v.mean_milli.neg/1000).toFixed(3)));
        assert(card.includes('assumed for A and B') && card.includes('libvmaf '+v.version));
        assert(!card.includes(v.source_sha256[0]));
        assert(await q('tape-review').evaluate(el=>el.scrollWidth<=el.clientWidth+1));
    };
    await page.reload();
    await shelf();
    await row.getByRole('button',{name:'Load',exact:true}).click();
    await inspect();
    assert.match(await q('tape-review').innerText(),/Saved preview · Pair 4 of/);
    await checkGraph(report,2,'1',31);
    console.log('PASS 1 s preview and full-file graph after reload without rescoring');
    await page.reload();
    await shelf();
    await q('library-files').setInputFiles(['A.mp4','B.mp4','Tape.json','Review.json'].map(n=>path.join(folder,n)));
    await inspect();
    await checkGraph(report,2,'1',31);
    // Two immutable reviews with identical media, measurements and counts.
    // Change only the saved cursors, then open both without resetting the tab.
    tape.settings.selection={previewPair:1,quality:{row:0,metric:'legacy'}};
    tape.settings.ratings=[{type:'motion',score:3,pair:2}];
    fs.writeFileSync(path.join(pair,'Tape.json'),JSON.stringify(tape));
    const newer=cli('record',saved.id,'VB01',pair);
    const latest=file('latest-selection'),earlier=file('earlier-selection');
    cli('open',newer.id,'VB01',latest);
    cli('open',newer.id,'VB01',earlier,'--review',rows[0].review_id);
    for (const [dir,pos,metric,index] of [[latest,2,'2',0],[earlier,4,'1',31]]) {
        await shelf();
        page.once('dialog',d=>d.accept());
        await q('library-files').setInputFiles(['A.mp4','B.mp4','Tape.json','Review.json'].map(n=>path.join(dir,n)));
        await inspect();
        assert((await q('tape-review').innerText()).includes('Saved preview · Pair '+pos+' of'));
        assert.equal(await q('tape-review').getByLabel('Saved preview pair').inputValue(),String(pos));
        await q('tape-review').getByText('Saved personal ratings · 1').click();
        const votes=await q('tape-review').locator('.ratings-history').innerText();
        assert(votes.includes(pos===2?'Motion · 3/5':'Overall · 5/5'),votes);
        await checkGraph(report,2,metric,index);
    }
    console.log('PASS earlier and latest reviews keep separate preview pairs, scored rows and metrics');
    console.log('PASS Web VMAF → shelf → Rust record → selected review → Report. Imported scores excluded.');
    // Same recording bytes with a known transport marker are not an
    // original file. Also check a genuine change to the deck identities.
    const before=await q('tape-review').innerText();
    await shelf();
    // Swap two different NEG values. Counts, means, byte length and source
    // digests stay identical, so only binding the graph itself detects this.
    for(const change of ['quality','proxy','swap']) {
        const storage=await page.evaluate(async change=>{
            const {tapeTransaction,loadTapeMedia}=await import('./result-store.js');
            const cards=await tapeTransaction('readonly',s=>s.getAll());
            const {id}=cards.find(c=>c.title===(change==='quality'?'Score only':'Original measurement'));
            const raw=await tapeTransaction('readonly',(_,s)=>s.get(id));
            const members=raw.members||raw;
            if (change==='quality') {
                const {quality}=await loadTapeMedia(id);
                const graph=JSON.parse(await quality.text());
                const k=3+graph.columns.indexOf('neg');
                const [a]=graph.rows,b=graph.rows.find(row=>row[k]!==a[k]);
                if (k<3 || !b) throw Error('Missing distinct NEG scores');
                [a[k],b[k]]=[b[k],a[k]];
                const edited=new File([JSON.stringify(graph)],quality.name,
                    {type:quality.type,lastModified:quality.lastModified});
                if (edited.size!==quality.size) throw Error('Modified graph changed size');
                if (raw.members) members.quality.data=await edited.arrayBuffer();
                else members.quality=edited;
            } else if (change==='proxy') {
                const {a,b}=await loadTapeMedia(id);
                if (a.name!=='a.mp4'||b.name!=='b.mp4') throw Error('File metadata changed');
                const name='sample (TS preview).mp4';
                if (raw.members) members.a.name=name;
                else members.a=new File([a],name,{type:a.type});
            } else {
                if (raw.members) members.a.name='a.mp4';
                else members.a=new File([members.a],'a.mp4',{type:members.a.type});
                [members.a,members.b]=[members.b,members.a];
            }
            await tapeTransaction('readwrite',(_,s)=>s.put(raw,id));
            return raw.format||'File';
        },change);
        const target=change==='quality'?only:row;
        await target.getByRole('button',{name:'Load',exact:true}).click();
        await q('tape-message').filter({hasText:/does not match/}).waitFor();
        await target.getByRole('button',{name:/Tape.json/}).click();
        await q('tape-message').filter({hasText:/Could not verify/}).waitFor();
        console.log('PASS',storage,change,'blocked on restore and export');
    }
    await q('close-tapes').click();
    assert.equal(await q('tape-review').innerText(),before);
    const fresh=cli('record',initial.id,'VB01',single);
    const [review]=cli('reviews',fresh.id,'VB01');
    assert.equal(review.pairs,0);
    assert.deepEqual(review.summary.vmaf.mean_milli,standalone.settings.vmaf.mean_milli);
    const output=file('only-verified');
    cli('open',fresh.id,'VB01',output,'--review',review.review_id);
    await page.reload();
    await shelf();
    await q('library-files').setInputFiles(['A.mp4','B.mp4','Tape.json','Review.json'].map(n=>path.join(output,n)));
    await checkOnly();
    await checkGraph(first,2);
    assert.equal(scoringRuns,2,'Restoring or inspecting a tape reran VMAF');
    console.log('PASS VMAF-only → Rust record → selected review → verified visible summary');
},'video');
