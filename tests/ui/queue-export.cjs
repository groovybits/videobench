// Use the generated interruption fixture from tests/ui/queue-review.cjs.
// node tests/ui/queue-export.cjs /tmp/vb-recovery
// Set VIDEOBENCH_WEBKIT=1 for the mobile layout.
const assert=require('node:assert/strict');
const fs=require('node:fs'), path=require('node:path');
const run=require('./local-player.cjs');
const root=path.resolve(process.argv[2]);
const folder=path.join(root,'export');
const receipt=JSON.parse(fs.readFileSync(path.join(root,'receipt.json')));
assert.equal(receipt.jobs.length,4);
assert.match(receipt.sha256,/^[a-f0-9]{64}$/);

run(async p=>{
    const q=id=>p.locator('#'+id);
    p.setDefaultTimeout(15000);
    const open=async()=>{
        await (await q('show-tapes').isVisible()?q('show-tapes'):q('quick-tapes')).click();
        await q('tape-window').waitFor();
    };
    const check=async i=>{
        const id=receipt.jobs[i].id;
        assert.equal(await q('start-a').inputValue(),'1');
        assert.equal(await q('start-b').inputValue(),'0');
        assert.equal(await q('span').inputValue(),'5');
        assert.equal(await q('variant').inputValue(),String(i));
        const card=await q('tape-review').innerText();
        assert(card.includes(id+' · open') && card.includes(receipt.sha256),card);
        assert(card.includes('4 variants') && card.includes('2 attempts'),card);
        assert(card.includes('Checked against supplied SHA-256'),card);
    };
    const measure=async()=>{
        await q('compare').click();
        await q('results').waitFor({timeout:45000});
        await q('tab-report').click();
        assert.equal(await q('count').textContent(),'120');
        assert.match(await q('status').textContent(),/Local FFmpeg decoder/);
    };
    await open();
    await p.locator('#library-open summary').click();
    await q('library-pin').fill('0'.repeat(64));
    await q('library-folder').setInputFiles(folder);
    await q('tape-message').filter({hasText:/differs from the supplied export/}).waitFor();
    await q('library-pin').fill(receipt.sha256);
    await q('library-folder').setInputFiles(folder);
    await q('tape-window').waitFor({state:'hidden'});
    await q('tape-review').locator('summary').click();
    assert.equal(await q('variant').locator('option').count(),4);
    await check(0);
    await measure();
    await q('timeline').fill('41');
    const position=await q('position').innerText();
    await q('variant').selectOption('1');
    await check(1);
    assert(await q('results').isHidden());
    await measure();
    await q('variant').selectOption('0');
    await q('results').waitFor();
    await check(0);
    assert.equal(await q('count').textContent(),'120');
    assert.equal(await q('timeline').inputValue(),'41');
    assert.equal(await q('position').innerText(),position);
    // Same-name, same-length substitution in the inactive slot. Supply only
    // in-memory copies so neither the original recordings nor their pin change.
    await open();
    const files=fs.readdirSync(folder).map(name=>{
        const buffer=fs.readFileSync(path.join(folder,name));
        if(name==='VB02.mp4')buffer[20]^=1;
        return {name,buffer,mimeType:name.endsWith('.mp4')?'video/mp4':'application/json'};
    });
    await q('library-files').setInputFiles(files);
    await q('tape-message').filter({hasText:/VB02 has changed/}).waitFor();
    await q('close-tapes').click();
    await check(0);
    assert.equal(await q('timeline').inputValue(),'41');
    assert.equal(await q('count').textContent(),'120');
    await q('variant').selectOption('1');
    await q('results').waitFor();
    await check(1);
    assert.equal(await q('count').textContent(),'120');
    await q('variant').selectOption('2');
    await check(2);
    await q('start-b').fill('0.5');
    await q('variant').selectOption('3');
    await check(3);
    await q('variant').selectOption('2');
    assert.equal(await q('start-b').inputValue(),'0.5');
    await q('variant').selectOption('0');
    await q('results').waitFor();
    await check(0);
    assert.equal(await q('timeline').inputValue(),'41');

    // A fresh page must re-verify the export before restoring its review.
    // The selected encode, wipe and cursors must survive independently.
    const reopen=async()=>{
        await p.reload();
        await open();
        if (!await q('library-pin').isVisible()) await p.locator('#library-open summary').click();
        await q('library-pin').fill(receipt.sha256);
        await q('library-folder').setInputFiles(folder);
        await q('tape-window').waitFor({state:'hidden'});
        await q('tape-review').locator('summary').waitFor();
    };
    await q('variant').selectOption('1');
    await q('results').waitFor();
    await check(1);
    await q('timeline').fill('73');
    await q('split').fill('64');
    await open();
    await q('queue-review-save').click();
    await q('tape-message').filter({hasText:'Review saved'}).waitFor();
    await q('close-tapes').click();
    await reopen();
    await check(1);
    assert.equal(await q('split').inputValue(),'64');
    assert(await q('results').isHidden());
    assert.match(await q('tape-review').innerText(),/120 pairs/);
    assert.match(await q('tape-review').innerText(),/pair 73\b/i);
    await q('variant').selectOption('2');
    assert.equal(await q('start-b').inputValue(),'0.5');
    await q('variant').selectOption('0');
    await check(0);
    assert(await q('results').isHidden());
    assert.match(await q('tape-review').innerText(),/120 pairs/);
    assert.match(await q('tape-review').innerText(),/pair 41\b/i);
    await measure();
    assert.equal(await q('timeline').inputValue(),'41');
    assert.equal(await q('position').innerText(),position);
    // A new cue changes the comparison. Do not jump to B2's old cursor.
    await q('variant').selectOption('1');
    await check(1);
    assert(await q('results').isHidden());
    await q('start-b').fill('0.5');
    await q('compare').click();
    await q('results').waitFor({timeout:45000});
    // A later B cue legitimately starts with unpaired pictures on A.
    assert.equal(await q('timeline').inputValue(),'0');
    assert.equal(await q('review-timeline').inputValue(),'1');
    assert(await q('gap-badge').isVisible());
    await q('review-timeline').fill('3');
    assert(await q('gap-badge').isVisible());
    await open();
    await q('queue-review-save').click();
    await q('tape-message').filter({hasText:'Review saved'}).waitFor();
    await q('close-tapes').click();
    await reopen();
    assert.equal(await q('start-b').inputValue(),'0.5');
    assert.match(await q('tape-review').innerText(),/unpaired picture at step 3/i);
    await q('compare').click();
    await q('results').waitFor({timeout:45000});
    assert.equal(await q('review-timeline').inputValue(),'3');
    assert.equal(await q('timeline').inputValue(),'0');
    assert(await q('gap-badge').isVisible());
    await open();
    await q('queue-review-forget').click();
    await q('tape-message').filter({hasText:'Review removed'}).waitFor();
    await q('close-tapes').click();
    await reopen();
    await q('tape-review').locator('summary').click();
    await check(0);
    assert(await q('results').isHidden());
    assert.doesNotMatch(await q('tape-review').innerText(),/120 pairs|pair (41|73)\b/i);
    await q('variant').selectOption('2');
    await check(2);
    console.log('PASS queue restart · B2 selection, split, independent cues and cursors · measurements require compare · changed cue starts fresh · removal survives reload');
    await q('clear').click();
    assert(await q('tape-review').isHidden());
    // Reuse the exact files via the desktop bridge contract. Select B by its
    // verified slot even when the OS picker supplies the files out of order.
    await p.addInitScript(()=>{
        window.grants=[];
        window.webkit={messageHandlers:{videoBenchCapture:{async postMessage(m) {
            if (m.op==='loadQueueReview') return null;
            if (m.op!=='select') throw Error('Opening a folder cannot start '+m.op);
            if (m.name) window.grants.push([m.side,m.name,m.slot??null]);
            return true;
        }}}};
    });
    await p.reload();
    await q('native-tape-input').waitFor({state:'attached'});
    const read=name=>JSON.parse(fs.readFileSync(path.join(folder,name)));
    const tape=read('Tape.json');
    tape.queue={variant:'VB01',history:[],recipe:read('sweep.json'),queue_sha256:receipt.sha256,
        tracks:read('Queue.json').variants};
    assert(await p.evaluate(text=>window.groovyTape.prepare(text),JSON.stringify(tape)));
    const nativeFiles=['VB03.mp4','B.mp4','A.mp4','VB04.mp4','VB02.mp4'];
    await q('native-tape-input').setInputFiles(nativeFiles.map(f=>path.join(folder,f)));
    await q('tape-review').locator('summary').click();
    assert.equal(await q('variant').locator('option').count(),4);
    for (const i of [1,3,2,0]) {
        await q('variant').selectOption(String(i));
        const details=await q('tape-review').innerText();
        assert(details.includes(receipt.jobs[i].id+' · open') && details.includes(receipt.sha256),details);
        assert.equal(await q('start-a').inputValue(),'1');
        assert.equal(await q('span').inputValue(),'5');
    }
    assert.deepEqual(await p.evaluate(()=>window.grants),[
        ['b','B.mp4',0],['a','A.mp4',null],['b','VB02.mp4',1],
        ['b','VB04.mp4',3],['b','VB03.mp4',2],['b','B.mp4',0]]);
    console.log('PASS Mac bridge simulation · four verified slots and cues in the shared player');
    console.log('PASS queue export · 4 encodes · VB01 and VB02 120 pairs each · both reports, position and cues restored · wrong pin and altered VB02 rejected');
});
