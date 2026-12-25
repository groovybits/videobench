// SPDX-License-Identifier: LGPL-2.1-or-later
// Exercise two anonymous reviewers of one generated clip. The saved tape
// keeps its original snapshot while its shelf follows the ongoing votes.
const assert=require('node:assert/strict');
const fs=require('node:fs');
require('./local-player.cjs')(async(page,file)=>{
    // local-player rejects off-origin traffic. Each local analysis also
    // takes and releases a queue slot, with no body or query string.
    const writes=[];
    page.on('request',r=>{
        if (['GET','HEAD'].includes(r.method())) return;
        const {pathname,search}=new URL(r.url());
        if (r.method()==='POST' && !r.postData() && !search &&
            ['/_queue/join','/_queue/release'].includes(pathname)) return;
        writes.push(r.url());
    });
    const q=id=>page.locator('#'+id);
    const ratings=q('ratings'), live=ratings.locator('.ratings-exchange');
    const note=ratings.locator('.ratings > .ratings-note');
    const title='Ratings exchange';
    const card=q('local-tapes').locator('article').filter({hasText:title});
    const shelf=card.locator('.ratings-exchange');
    const button=(host,name)=>host.getByRole('button',{name});
    const manual=async()=>{
        await q('options-open').click();
        await q('auto-preview').uncheck();
        await q('options-close').click();
    };
    const compare=async message=>{
        await q('compare').click();
        await q('results').waitFor({timeout:30000});
        await q('tab-ratings').click();
        await note.filter({hasText:message}).waitFor({timeout:30000});
        assert(Number(await q('count').textContent())>8);
    };
    const vote=async(pair,score)=>{
        await q('timeline').fill(String(pair));
        await ratings.locator('.ratings-scale button').nth(score-1).click();
        await note.filter({hasText:'Saved on this device'}).waitFor();
    };
    const open=async host=>{
        await host.locator('summary').click();
        await host.getByRole('button',{name:/Collect ratings/,disabled:false}).waitFor();
    };
    const download=async(host,name,path)=>{
        const [job]=await Promise.all([page.waitForEvent('download'),button(host,name).click()]);
        assert.equal(job.suggestedFilename(),'TapeDeck-ratings.json');
        await job.saveAs(file(path));
        return JSON.parse(fs.readFileSync(file(path)));
    };
    const collect=async(host,path,text)=>{
        await host.locator('input[type=file]').setInputFiles(file(path));
        await host.getByRole('status').filter({hasText:text}).waitFor();
        await host.getByRole('button',{name:/Collect ratings/,disabled:false}).waitFor();
    };
    const load=async()=>{
        await button(card,/^Load$/).click();
        await q('tape-window').waitFor({state:'hidden'});
        await q('tape-review').locator('details[open]').waitFor();
    };

    await manual();
    for (const side of ['a','b']) await q(side).setInputFiles(file('a.mp4'));
    await compare('automatically');
    await vote(3,2);
    await open(live);
    const first=await download(live,/Share mine/,'first.json');
    await vote(8,4);
    const reply=await download(live,/Share mine/,'reply.json');
    assert.deepEqual(Object.keys(reply).sort(),['comparison','schema','votes']);
    assert.equal(reply.schema,'tapedeck.ratings.v1');
    assert.match(reply.comparison,/^[a-f0-9]{64}$/);
    assert.deepEqual(first,{...reply,votes:reply.votes.slice(0,1)});
    assert.deepEqual(reply.votes.map(r=>[r.type,r.score,r.pair]),[['overall',2,3],['overall',4,8]]);
    for (const row of reply.votes) {
        assert.deepEqual(Object.keys(row).sort(),['a','b','batch','pair','score','type']);
        assert.match(row.batch,/^[a-f0-9]{64}$/);
        assert.equal(row.batch,first.votes[0].batch);
        assert(Number.isSafeInteger(row.a) && row.a>=0 && row.a===row.b);
    }
    await q('show-tapes').click();
    await q('tape-title').fill(title);
    await q('save-tape').click();
    await shelf.waitFor();
    await q('close-tapes').click();
    await button(ratings,/Clear ratings/).click();
    await note.filter({hasText:'Ratings cleared. Saved on this device.'}).waitFor();

    // A fresh analysis after clearing starts a different reviewer. Opening
    // the older tape must not silently restore that reviewer's two votes.
    await page.reload();
    await manual();
    await q('show-tapes').click();
    await load();
    await compare('automatically');
    assert.equal(await ratings.locator('.ratings-history li').count(),0);
    await vote(5,5);
    await q('show-tapes').click();
    await open(shelf);
    assert.match(await card.innerText(),/2 personal ratings in this saved revision/);
    const mine=await download(shelf,/Share mine/,'mine.json');
    assert.equal(mine.comparison,reply.comparison);
    assert.notEqual(mine.votes[0].batch,reply.votes[0].batch);
    assert.deepEqual(mine.votes.map(r=>r.score),[5]);
    await collect(shelf,'first.json','Saved on this device');
    assert.match(await shelf.innerText(),/Overall 2\.00\/5 \(1\)/);
    await collect(shelf,'mine.json','Your own votes are already saved');
    await collect(shelf,'reply.json','Saved on this device');
    const totals=/1 of yours · 1 reply sets? · Collected means · Overall 3\.00\/5 \(2\)/;
    assert.match(await shelf.innerText(),totals);
    fs.writeFileSync(file('bad.json'),JSON.stringify({...reply,votes:[{...reply.votes[0],score:6}]}));
    await collect(shelf,'bad.json','Choose a TapeDeck ratings file');
    assert.match(await shelf.innerText(),totals);
    await collect(shelf,'reply.json','Saved on this device');
    assert.match(await shelf.innerText(),/2 collected/);
    assert.deepEqual(await download(shelf,/Export collection/,'collected.json'),reply);
    await q('close-tapes').click();
    await open(live);
    assert.match(await live.innerText(),totals);

    await page.reload();
    await manual();
    await q('show-tapes').click();
    await open(shelf);
    assert.match(await shelf.innerText(),totals);
    assert.deepEqual(await download(shelf,/Share mine/,'restored.json'),mine);
    await load();
    await q('span').fill('1');
    await compare('automatically');
    await open(live);
    assert.match(await live.innerText(),/0 of yours · 0 reply sets/);
    await collect(live,'reply.json','Choose a TapeDeck ratings file');
    assert(await button(live,/Export collection/).isDisabled());
    assert(await button(live,/Share mine/).isDisabled());
    assert.deepEqual(writes,[]);
    console.log('PASS TapeDeck ratings sharing, replacement, deduplication, own and invalid reply rejection, reload and range isolation');
},'video');
