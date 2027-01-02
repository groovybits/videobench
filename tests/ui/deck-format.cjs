// Read the source header on load. Never use presentation callbacks as source FPS.
const assert=require('node:assert/strict');
const {execFileSync}=require('node:child_process');
require('./local-player.cjs')(async (p,fixture)=>{
    const q=id=>p.locator('#'+id);
    const click=id=>q(id).click();
    const ff=(...args)=>execFileSync('ffmpeg',['-nostdin','-n','-v','error',...args]);
    const rotated=fixture('portrait.mov'), small=fixture('smaller.mp4'), webm=fixture('small.webm');
    ff('-display_rotation:v:0','90','-i',fixture('sound-a.mp4'),'-c','copy',rotated);
    ff('-i',fixture('a.mp4'),'-vf','scale=320:180,fps=30000/1001','-c:v','libx264','-threads','1',small);
    ff('-i',small,'-an','-c:v','libvpx-vp9','-threads','1','-speed','6',webm);
    await click('options-open');
    await q('auto-preview').uncheck();
    await click('options-close');
    await q('a').setInputFiles(rotated);
    await q('b').setInputFiles([small,fixture('sound-b.mp4')]);
    async function read(side,pattern){
        const el=q('format-'+side);
        await el.filter({hasText:pattern}).waitFor({timeout:3000}).catch(async err=>{throw new Error(err.message+' '+await el.textContent());});
        assert.match(await el.textContent(),/\d+.*[kM]b\/s/);
    }
    await read('a',/360×640.*24 fps.*H\.264/);
    await read('b',/320×180.*29\.97 fps.*H\.264/);
    await click('format-a');
    const info=await q('format-fields').textContent();
    assert.match(info,/QuickTime MOV.*Coded size640×360.*audio #2.*kHz/i);
    await click('format-close');
    await q('variant').selectOption('1');
    await read('b',/640×360.*24 fps.*H\.264/);
    await q('variant').selectOption('0');
    await read('b',/320×180.*29\.97 fps.*H\.264/);
    for (const [width,height] of [[1440,900],[1280,720],[390,844],[320,640]]) {
        await p.setViewportSize({width,height});
        await p.evaluate(()=>new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(r))));
        for(const side of ['a','b']) {
            assert(await q('format-'+side).evaluate(b=>[...b.children].every(s=>s.scrollWidth<=s.clientWidth+1)),width+' '+side);
        }
    }
    await q('b').setInputFiles(webm);
    await read('b',/320×180.*fps.*VP9/);
    await click('eject-b');
    assert(await q('format-b').isHidden());
    assert.equal(await q('format-b').textContent(),'');
    await read('a',/360×640/);
    console.log('PASS tape formats, rotation, timing, stream sheet, variants, WebM and eject');
});
