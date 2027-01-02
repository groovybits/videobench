// SPDX-License-Identifier: LGPL-2.1-or-later
// Generated MPEG-2 TS only. Run with --fixtures-only without launching a browser.
'use strict';
const assert=require('node:assert/strict');
const {execFileSync}=require('node:child_process');
const {mkdtempSync,rmSync}=require('node:fs');
const {tmpdir}=require('node:os');
const {join}=require('node:path');
const run=(cmd,args)=>execFileSync(cmd,args,{timeout:30000,maxBuffer:8*1024*1024});
const ff=(...args)=>run('ffmpeg',['-nostdin','-v','error','-threads','1',...args]);

function generate(file) {
    // Both decks have the same 48 source pictures. Their small corner markers
    // and audio differ; the hard cut is between pictures 23 and 24 (zero based).
    for(const [name,color,tone] of [['tape-red.ts','red',440],['tape-blue.ts','blue',880]]) {
        ff('-n','-f','lavfi','-i','testsrc2=size=320x180:rate=24:duration=1',
            '-f','lavfi','-i','smptebars=size=320x180:rate=24:duration=1',
            '-f','lavfi','-i',`sine=frequency=${tone}:sample_rate=48000:duration=2`,
            '-filter_complex',`[1:v]scroll=horizontal=0.01[move];[0:v][move]concat=n=2:v=1:a=0,drawbox=x=4:y=4:w=18:h=18:color=${color}:t=fill[v]`,
            '-map','[v]','-map','2:a','-c:v','mpeg2video','-pix_fmt','yuv420p','-g','12','-bf','2',
            '-flags','+cgop','-sc_threshold','1000000000','-b:v','1500k',
            '-color_primaries','bt709','-color_trc','bt709','-colorspace','bt709',
            '-c:a','mp2','-b:a','128k','-f','mpegts',file(name));
    }
}
function verify(file) {
    for(const name of ['tape-red.ts','tape-blue.ts']) {
        const path=file(name);
        const data=JSON.parse(run('ffprobe',['-v','error','-select_streams','v:0','-show_entries',
            'stream=codec_name,field_order,has_b_frames,width,height:frame=pict_type,interlaced_frame',
            '-show_frames','-of','json',path]));
        const s=data.streams[0], frames=data.frames;
        assert.equal(s.codec_name,'mpeg2video');
        assert.equal(s.field_order,'progressive');
        assert.deepEqual([s.width,s.height,frames.length],[320,180,48]);
        assert(frames.every(f=>f.interlaced_frame===0));
        assert(frames.some(f=>f.pict_type==='B'));
        const hashes=ff('-i',path,'-map','0:v:0','-f','framemd5','-').toString().split('\n')
            .filter(line=>line && !line.startsWith('#')).map(line=>line.split(',').at(-1).trim());
        assert.equal(hashes.length,48);
        for(const [a,b] of [[0,1],[22,23],[23,24],[24,25]]) assert.notEqual(hashes[a],hashes[b],`${name} frames ${a},${b}`);
        const audio=ff('-i',path,'-map','0:a:0','-t','1','-ac','1','-ar','8000','-f','s16le','-');
        let crossings=0;
        for(let i=2;i<audio.length;i+=2) if(audio.readInt16LE(i-2)<0 && audio.readInt16LE(i)>=0) crossings++;
        const expected=name.includes('red')?440:880;
        assert(Math.abs(crossings-expected)<15,`${name}: ${crossings} Hz`);
        console.log('Fixture verified:',name,'48 progressive pictures, B pictures, moving scenes, cut, tone ~'+crossings+' Hz');
    }
}
if(process.argv.includes('--fixtures-only')) {
    const dir=mkdtempSync(join(tmpdir(),'mpeg2-pair-'));
    try { const file=name=>join(dir,name); generate(file); verify(file); }
    finally { rmSync(dir,{recursive:true,force:true}); }
} else {
    require('./local-player.cjs')(async(page,file)=>{
        generate(file); verify(file);
        const q=id=>page.locator('#'+id);
        await q('options-open').click();
        for(const id of ['auto-preview','auto-audio','auto-ai','auto-vmaf']) await q(id).uncheck();
        await q('options-close').click();
        async function load(a,b) {
            for(const [side,name] of [['a',a],['b',b]]) {
                await q(side).setInputFiles(file(name));
                await q('name-'+side).filter({hasText:name}).waitFor({timeout:15000});
            }
            await page.waitForFunction(()=>!document.getElementById('compare').disabled,null,{timeout:15000});
            await q('compare').click();
            await page.waitForFunction(()=>!document.getElementById('show-tapes').disabled,null,{timeout:60000});
            await q('tab-report').click();
            assert(Number(await q('count').textContent())>0,await q('status').innerText());
        }
        async function review() {
            // Gaps is offered only when there are unpaired pictures. Exercise
            // the normal matched-pair controls even when that option is hidden.
            if(await q('show-gaps').isVisible()) await q('show-gaps').uncheck();
            const timeline=q('timeline');
            assert(await timeline.isVisible() && await timeline.isEnabled(),'matched timeline must be usable');
            console.log('Reviewing matched pairs:',await q('count').textContent());
            // Sample source pictures on both sides of the cut. Both clocks must
            // identify the same known presentation picture, not merely a score.
            for(const frame of [20,23,24,27]) {
                await timeline.fill(String(frame+1));
                for(const side of ['a','b']) assert((await q('clock-'+side).textContent()).includes((frame/24).toFixed(3)+' s'),
                    `picture ${frame} deck ${side}: `+await q('clock-'+side).textContent());
            }
            await timeline.fill('23');
            await q('next').click(); assert.equal(await timeline.inputValue(),'24');
            await q('next').click(); assert.equal(await timeline.inputValue(),'25');
            await q('prev').click(); assert.equal(await timeline.inputValue(),'24');
            await q('mode-wipe').click();
            assert.equal(await q('mode-wipe').getAttribute('aria-pressed'),'true');
            const wipes=[];
            for(const value of ['0','50','100']) {
                await q('split').fill(value);
                assert.equal(await q('split').inputValue(),value);
                wipes.push(await q('image').evaluate(canvas=>canvas.toDataURL()));
            }
            assert.notEqual(wipes[0],wipes[2],'opposite wipe endpoints must show distinct deck markers');
        }
        await load('tape-red.ts','tape-blue.ts');
        await review();
        console.log('VMAF not tested; both deck orders remain independently checkable.');
        await q('clear').click();
        await load('tape-blue.ts','tape-red.ts');
        await review();
        console.log('PASS MPEG-2 pair, both deck orders, cut, stepping and wipe');
    },'empty');
}
