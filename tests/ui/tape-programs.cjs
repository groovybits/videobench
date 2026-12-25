// SPDX-License-Identifier: LGPL-2.1-or-later
// The two decks share the built-in multiplex. Saving a selected video does
// not preserve the source bytes, so check the saved chart against the reel.
const assert=require('node:assert/strict');
require('./local-player.cjs')(async page=>{
    const q=id=>page.locator('#'+id);
    const bytes=Buffer.from((await import('../../lab/videobench/demo-mpts.js')).default,'base64');
    const packets=bytes.length/188, bins=Array(96).fill(0);
    const video={256:bins.slice(),512:bins.slice()};
    for(let i=0;i<packets;i++){
        const bin=Math.floor(i*96/packets), pid=bytes.readUInt16BE(i*188+1)&8191;
        bins[bin]++;
        if (video[pid]) video[pid][bin]++;
    }
    const manual=async replay=>{
        await q('options-open').click();
        await q('auto-preview').uncheck();
        if (replay) await q('auto-mux').uncheck();
        await q('options-close').click();
    };
    const ready=async tracks=>{
        for (const [side,track] of Object.entries(tracks)) {
            await page.waitForFunction(([side,track])=>document.getElementById('ts-video-'+side).value===track &&
                document.getElementById('name-'+side).title.endsWith('Video PID '+track.split(':')[1]),[side,track]);
        }
        assert(await q('compare').isEnabled());
    };
    const row=title=>q('local-tapes').locator('article').filter({hasText:title});
    const save=async title=>{
        await q('show-tapes').click();
        await q('tape-title').fill(title);
        if (title==='Matched service') {
            const chart=row('Separate services').locator('canvas[data-ready="packets"]');
            await chart.waitFor();
        }
        await q('save-tape').click({timeout:12000});
        await row(title).waitFor();
        assert.equal(await row(title).getByRole('button',{name:/Tape.json/}).count(),0);
        await q('close-tapes').click();
    };
    const compare=async()=>{
        await q('compare').click();
        await page.waitForFunction(()=>!document.getElementById('show-tapes').disabled,null,{timeout:30000});
        assert.equal(await q('count').textContent(),'120',await q('status').textContent());
    };
    const review=q('tape-review');
    const load=async(title,tracks)=>{
        await page.reload();
        await manual(true);
        await q('show-tapes').click();
        await row(title).getByRole('button',{name:'Load',exact:true}).click();
        await q('tape-window').waitFor({state:'hidden'});
        await ready(tracks);
        await review.locator('details[open]').waitFor();
        assert.equal(await review.locator('.saved-packets').count(),2);
        for (const [side,track] of Object.entries(tracks)) {
            const [program,pid]=track.split(':');
            const graph=review.locator('.saved-packets[data-side='+side+']');
            assert((await graph.innerText()).includes('Saved original TS · Program '+program+' · Video PID '+pid));
            assert.match(await graph.innerText(),/2 programs/);
            assert.match(await q('report-mux-'+side).textContent(),/Selected video copy · 1 program/);
            assert.equal(await graph.locator('canvas').count(),2);
            const cursor=graph.getByRole('slider');
            assert.equal(await cursor.getAttribute('max'),'96');
            // The first section has no complete PCR interval. In section
            // 62 both programs have a measured two-frame interval at 24 fps.
            for(const i of [0,23,61,95]){
                await cursor.fill(String(i+1));
                const text=await cursor.getAttribute('aria-valuetext');
                assert(text.includes(video[pid][i]+'/'+bins[i]+' video packets'),text);
                assert.match(text,/0 mux errors/);
                if(i===0) assert.match(text,/No PCR interval/);
                if(i===61) assert.match(text,/83\.33 ms peak PCR spacing/);
            }
        }
        assert.equal(await q('count').textContent(),'','A saved graph is not a fresh comparison');
    };
    await manual(false);
    await require('./test-card.cjs').selectReel(page,'mpts');
    await q('demo-mpts').click();
    await q('ts-video-a').selectOption('202:512');
    await q('compare-programs').click();
    const different={a:'202:512',b:'101:256'}, same={a:'202:512',b:'202:512'};
    await ready(different);
    // Deliberately inspect a different program and audio PID on B.
    await q('tab-ts').click();
    await q('ts-tab-pids').click();
    await q('ts-side-b').click();
    await q('ts-program').selectOption('202');
    await q('ts-stream').selectOption('513');
    await ready(different);
    await save('Separate services');
    // These two demo services contain different scenes. Compare the same
    // program with itself to give this revision a known 120-pair timeline.
    await q('ts-video-b').selectOption(same.b);
    await ready(same);
    await compare();
    await q('timeline').fill('8');
    await save('Matched service');
    await load('Matched service',same);
    assert.equal(await review.getByLabel('Saved preview pair').inputValue(),'8');
    assert.match(await review.innerText(),/RGB MSE 0.00/);
    await compare();
    assert.equal(await q('timeline').inputValue(),'8','Resume only after the pair map matches');
    await load('Separate services',different);
    assert.equal(await review.getByLabel('Saved preview pair').count(),0);
    console.log('PASS MPTS program and PID isolation, original packet charts, selected copies and saved pair after reload');
},'empty');
