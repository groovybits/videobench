const assert=require('node:assert/strict');
require('./local-player.cjs')(async page=>{
    const q=id=>page.locator('#'+id);
    await q('show-signals').click();
    await page.locator('#signal-grid button[value=mpts]').click();
    await q('demo-mpts').click();
    const program='program.a.202';
    await q('reading-choice').locator('option[value="'+program+'"]').waitFor({state:'attached',timeout:12000});
    await q('tab-gsi').click();
    await q('gi-model').selectOption('standard');
    await q('reading-choice').selectOption(program);
    const ask=async message=>{
        await q('gsi-question').fill(message);
        await q('gi-read').click();
        await q('gi-advice').waitFor();
        return q('gi-advice').innerText();
    };
    const response=await ask('What about the video?');
    assert.match(response,/Program 202 · A.*video PID 512/);
    assert.doesNotMatch(response,/PID 256|Program 101/);
    assert.equal(await q('reading-choice').inputValue(),program);
    assert.match(await ask('And the loudness?'),/scan measures packets/);
    assert.match(await ask('Now program 101'),/Choose that program/);
    await q('gi-clear').click();
    assert.equal(await q('reading-choice').inputValue(),'');
    console.log('PASS real multiplex narrowed to one program and video PID, persistent focus, unsupported question, clear');
},'empty');
