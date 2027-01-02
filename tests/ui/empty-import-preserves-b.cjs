// An invalid import must not discard the selected take or its comparison.
const assert = require('node:assert/strict');

require('./local-player.cjs')(async (page, fixture) => {
    const q = id => page.locator('#' + id);
    await q('options-open').click();
    await q('auto-preview').uncheck();
    await q('options-close').click();
    await q('a').setInputFiles(fixture('a.mp4'));
    await q('b').setInputFiles([fixture('b.mp4'), fixture('a.mp4')]);
    await q('compare').click();
    await q('results').waitFor({timeout: 30000});
    const name = await q('name-b').textContent();
    const count = await q('count').textContent();
    assert(Number(count) > 0);

    const empty={name:'empty.mp4', mimeType:'video/mp4', buffer:Buffer.alloc(0)};
    const source=await q('name-a').textContent();
    for (const [side,selection] of [['a',empty],['b',empty],['b',[empty,empty]],['a',{...empty,name:'empty.ts'}]]) {
        await q(side).setInputFiles(selection);
        assert.equal(await q('name-a').textContent(), source);
        assert.match(await q('status').textContent(), /nonempty/);
        assert.equal(await q('name-b').textContent(), name);
        assert.equal(await q('variant').locator('option').count(), 2);
        assert(await q('results').isVisible());
        assert.equal(await q('count').textContent(), count);
    }
    console.log('PASS empty import preserves B, take list and comparison');
});
