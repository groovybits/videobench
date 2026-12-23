// Reproduce the demo MP4 sizes with generated clips in a narrow browser window.
const assert = require('node:assert/strict');
const {execFileSync} = require('node:child_process');
const run = require('./local-player.cjs');

process.exitCode=1;
run(async (page,fixture)=>{
    execFileSync('ffmpeg',['-nostdin','-n','-v','error','-i',fixture('b.mp4'),
        '-vf','scale=320:180','-c:v','libx264','-threads','1',fixture('small.mp4')]);
    await page.setViewportSize({width:320,height:568});
    const el=id=>page.locator('#'+id);
    await el('a').setInputFiles(fixture('a.mp4'));
    await el('b').setInputFiles(fixture('small.mp4'));
    await el('vmaf-quick').click();
    assert.match(await el('vmaf-browser').innerText(),
        /Compare clips.*demo MP4s.*640 × 360 reference.*320 × 180 encode.*outside this VMAF profile/);
    assert.match(await el('vmaf-state').innerText(),/check both files/);
    await el('vmaf-run').click();
    await page.locator('#vmaf-feedback[data-state=error]').waitFor();
    const message=await el('vmaf-state').innerText();
    assert.match(message,/VMAF stopped.*Deck A.*640 × 360.*1920 × 1080.*Compare clips.*different sizes/);
    assert.doesNotMatch(message,/upscale|resize|1080 copy/i);
    assert(await el('vmaf-readings').isHidden());
    assert(await el('vmaf-feedback').evaluate(node=>{
        const box=node.getBoundingClientRect(), dialog=node.closest('dialog').getBoundingClientRect();
        return box.top>=dialog.top && box.bottom<=dialog.bottom+1 && node.scrollWidth<=node.clientWidth+1;
    }));
    await el('vmaf-close').click();
    assert(await el('compare').isEnabled());
    console.log('PASS  320 px VMAF guidance for different-size demo clips');
    process.exitCode=0;
});
