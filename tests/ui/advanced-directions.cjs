// SPDX-License-Identifier: LGPL-2.1-or-later
// Browser MP4 across all routes. Add --hevc or --av1 on a supported encoder. No external encoder, playback or automatic analysis in the player.
const assert=require('node:assert/strict');
const {execFileSync}=require('node:child_process');
const {readFileSync}=require('node:fs');
const codec=process.argv.includes('--hevc')?'hevc':process.argv.includes('--av1')?'av1':'h264';
const masters={a:{color:'red',frames:24,fps:24,hz:440},b:{color:'blue',frames:30,fps:30,hz:880}};
function make(path,{color,frames,fps,hz}) {
    const d=frames/fps;
    execFileSync('ffmpeg',['-nostdin','-v','error','-n','-f','lavfi','-i','color=c='+color+':size=320x192:rate='+fps+':duration='+d+
        ',setparams=range=limited:color_primaries=bt709:color_trc=bt709:colorspace=bt709',
        '-f','lavfi','-i','sine=f='+hz+':r=48000:d='+d,'-threads','1','-bf','0','-g','60','-c:v','libx264','-pix_fmt','yuv420p',
        '-color_range','tv','-colorspace','bt709','-color_primaries','bt709','-color_trc','bt709','-c:a','aac',path]);
    return readFileSync(path);
}
function inspect(path,{color,frames:count,fps:original,hz},gop,rate) {
    const fps=rate || original,duration=count/original,frames=duration*fps;
    const probe=(...args)=>JSON.parse(execFileSync('ffprobe',['-v','error','-of','json',...args,path]));
    const {streams}=probe('-count_frames','-show_streams');
    assert.deepEqual(streams.map(s=>s.codec_name),[codec,'aac']);
    if(codec!=='h264') assert.equal(streams[0].profile,'Main');
    assert.equal(+streams[0].nb_read_frames,frames);
    assert.deepEqual([streams[0].width,streams[0].height],[160,96]);
    const [num,den]=streams[0].avg_frame_rate.split('/').map(Number);
    assert(Math.abs(num/den-fps)<0.01,'Unexpected frame rate '+streams[0].avg_frame_rate);
    assert(Math.abs(Number(streams[0].duration)-duration)<0.001,'Changed picture duration '+streams[0].duration);
    assert(Math.abs(Number(streams[1].duration)-duration)<=1024/48000+0.001,'Changed AAC duration '+streams[1].duration);
    const pictures=probe('-select_streams','v:0','-show_frames','-show_entries','frame=key_frame').frames;
    const keys=pictures.flatMap((p,i)=>p.key_frame?[i]:[]);
    for(let i=0;i<frames;i+=gop) assert(keys.includes(i),'Missing requested key picture '+i+' in '+keys);
    const read=(...args)=>execFileSync('ffmpeg',['-nostdin','-v','error','-i',path,...args,'-']);
    const [r,g,b]=read('-frames:v','1','-vf','scale=1:1','-f','rawvideo','-pix_fmt','rgb24');
    assert(g<60 && (color==='red'?r>180 && b<60:b>180 && r<60),'Wrong picture '+[r,g,b]);
    const pcm=read('-map','0:a:0','-ss','0.2','-t','0.5','-ar','48000','-ac','1','-f','s16le');
    assert.equal(pcm.length,48000);
    let crossings=0;
    for(let i=2;i<pcm.length;i+=2) if(pcm.readInt16LE(i-2)<=0 && pcm.readInt16LE(i)>0) crossings++;
    assert(Math.abs(crossings*2-hz)<=4,'Wrong audio '+crossings*2+' Hz');
    return {frames,fps,video:streams[0].duration,audio:streams[1].duration,color,keys,hz:crossings*2};
}
require('./local-player.cjs')(async(page,file)=>{
    const q=id=>page.locator('#'+id),from=q('encoder-from'),to=q('encoder-to'),run=q('delivery-to-b');
    const names=()=>Promise.all(['a','b'].map(s=>q('name-'+s).textContent()));
    const keys=['auto-preview','auto-audio','auto-vmaf','auto-mux','auto-ai'];
    const input={a:file('a.mp4'),b:file('b.mp4')};
    const bytes={a:make(input.a,masters.a),b:make(input.b,masters.b)};
    let downloads=0,approve=false;
    const prompts=[];
    page.on('download',()=>downloads++);
    page.on('dialog',async dialog=>{
        prompts.push([dialog.type(),dialog.message()]);
        if(approve) await dialog.accept();
        else await dialog.dismiss();
    });
    async function fields(s,t) {
        assert.deepEqual([await from.inputValue(),await to.inputValue()],[s,t]);
        assert(await from.isEnabled() && await to.isEnabled(),'Routing must remain editable');
        for(const id of ['out-container','out-codec','out-size','out-bitrate','out-profile','out-fps'])
            assert(await q(id).isVisible(),s+' to '+t+' should show '+id+' without opening a disclosure');
        assert(await q('delivery-copy-command').isHidden(),'External commands should start folded');
        await q('encoder-preflight[data-state=ready]').waitFor({timeout:15000});
        assert(await q('encoder-view').evaluate(el=>el.scrollWidth<=el.clientWidth+1),'Encoder overflow '+s+' to '+t);
    }
    async function route(s,t,width,gop,rate) {
        const label=s.toUpperCase()+' → '+t.toUpperCase()+' '+masters[s].fps+' → '+(rate || 'source');
        await page.setViewportSize({width,height:800});
        await page.reload();
        await q('options-open').click();
        for(const id of keys) {await q(id).uncheck();await q(id).dispatchEvent('change');}
        await q('options-close').click();
        for(const side of ['a','b']) await q(side).setInputFiles(input[side]);
        const otherCue=q(t==='a'?'start-b':'start-a');
        if(s===t) await otherCue.fill('0.5');
        const before=await names();
        assert.deepEqual(before,['a.mp4','b.mp4']);
        await q(s==='a'?'encoder-open':'encoder-open-b').click();
        await fields('a','b');
        if(s==='b') await from.selectOption('b');
        await fields(s,'b');
        if(process.env.ENCODER_SHOTS && width===320) await page.screenshot({path:process.env.ENCODER_SHOTS+'/'+s+'-controls.png'});
        await from.selectOption(s==='a'?'b':'a');
        await fields(s==='a'?'b':'a','b');
        await from.selectOption(s);
        await to.selectOption(t);
        await fields(s,t);
        await q('encoder-source').filter({hasText:s+'.mp4'}).waitFor();
        assert.equal(await q('out-codec').inputValue(),'h264');
        await q('out-container').selectOption('mp4');
        assert.equal(await q('out-fps').inputValue(),'source');
        if(codec!=='h264'){
            await q('delivery-preset').selectOption(codec==='hevc'?'16':'17');
            assert.equal(await q('out-codec').inputValue(),codec);
            assert.equal(await q('out-fps').inputValue(),'source');
        }
        if(rate) {
            assert.ok(await q('out-fps').locator('option[value="'+rate+'"]').isEnabled());
            await q('out-fps').selectOption(String(rate));
            await to.selectOption(t==='a'?'b':'a');
            await to.selectOption(t);
            assert.equal(await q('out-fps').inputValue(),String(rate),'Changing destination erased the frame rate');
        }
        await q('out-size').selectOption('custom');
        await q('out-width').fill('160');
        await q('out-height').fill('96');
        await q('out-bitrate').fill('1250');
        for(const [id,group] of [['audio','sound'],['gop','coding']]) {
            if(!await q('out-'+id).isVisible()) await q('delivery-'+group).locator('summary').click();
        }
        await q('out-audio').selectOption('aac');
        await q('out-gop').fill(String(gop));
        await q('out-gop').press('Tab');
        assert.equal(await q('out-fps').inputValue(),rate?String(rate):'source');
        await q('encoder-preflight[data-state=ready]').waitFor({timeout:15000}).catch(async e=>{
            throw Error(label+' · '+await q('encoder-preflight').textContent()+' · '+await q('delivery-b-help').textContent(),{cause:e});
        });
        assert.equal(await q('out-codec').inputValue(),codec);
        await q('delivery-to-b:enabled').waitFor({timeout:15000});
        assert.match(await run.innerText(),new RegExp('\\b'+t.toUpperCase()+'\\b'));
        if(process.env.ENCODER_SHOTS) {
            await q('out-fps').evaluate(el=>el.scrollIntoView({block:'center'}));
            await page.screenshot({path:process.env.ENCODER_SHOTS+'/'+s+t+(rate || '')+'.png'});
        }
        assert(await q('encoder-view').evaluate(el=>el.scrollWidth<=el.clientWidth+1),'Encoder overflow after editing '+label);
        const start=downloads;
        prompts.length=0;
        if(s===t) {
            approve=false;
            await run.click();
            assert.equal(prompts.length,1,label+' needs a replacement prompt');
            assert.equal(prompts[0][0],'confirm');
            assert.match(prompts[0][1],new RegExp('\\b'+t.toUpperCase()+'\\b'));
            assert.deepEqual(await names(),before);
            assert.equal(await otherCue.inputValue(),'0.5','Cancelling must preserve the other cue');
            assert(await q('record-handoff').isHidden());
            await q('delivery-to-b:enabled').waitFor();
            assert.equal(await q('out-gop').inputValue(),String(gop));
            prompts.length=0;
        }
        // Losing support between preflight and commit cannot silently switch
        // to the source rate, another codec or a different destination.
        if(codec!=='h264' && s==='b' && t==='b' && rate===24) {
            await page.evaluate(()=>{
                const check=VideoEncoder.isConfigSupported.bind(VideoEncoder);
                window.restoreEncoder=()=>{VideoEncoder.isConfigSupported=check;};
                VideoEncoder.isConfigSupported=config=>config.framerate===24 && /^(av01|hvc1)[.]/.test(config.codec)?
                    check({...config,framerate:30}):check(config);
            });
            approve=true;
            await run.click();
            await q('delivery-feedback').filter({hasText:/24 fps.*Both decks are unchanged/}).waitFor({timeout:8000})
                .catch(async err=>{throw Error(await q('encoder-view').innerText().then(t=>t.slice(-550)),{cause:err});});
            assert.deepEqual(await names(),before);
            assert.equal(await otherCue.inputValue(),'0.5');
            assert.equal(downloads,start);
            assert(await q('record-handoff').isHidden());
            assert.equal(await q('out-codec').inputValue(),codec);
            assert.equal(await q('out-fps').inputValue(),'24');
            await page.evaluate(()=>window.restoreEncoder());
            await q('out-fps').selectOption('source');
            await q('encoder-preflight[data-state=ready]').waitFor();
            await q('out-fps option[value="24"]:enabled').waitFor({state:'attached'});
            await q('out-fps').selectOption('24');
            await q('encoder-preflight[data-state=ready]').waitFor();
            await q('delivery-to-b:enabled').waitFor();
            prompts.length=0;
        }
        approve=true;
        await run.click();
        const save=q('encoder-view').getByRole('button',{name:codec==='av1'?'Save AV1 MP4':'Save MP4',exact:true});
        await save.waitFor({timeout:20000}).catch(async e=>{
            throw Error(label+': '+await q('delivery-feedback').textContent()+' '+await q('encoder-status').textContent(),{cause:e});
        });
        if(s===t) assert.equal(prompts.length,1,'Confirm once only');
        assert.equal(downloads,start,'No implicit download');
        const [item]=await Promise.all([page.waitForEvent('download'),save.click()]);
        const saved=file(s+t+(rate || '')+'.mp4');
        await item.saveAs(saved);
        const expected=before.slice();
        expected[t==='a'?0:1]=item.suggestedFilename();
        assert.notDeepEqual(expected,before);
        assert.deepEqual(await names(),expected);
        if(s===t) assert.equal(await otherCue.inputValue(),'0.5','Same-deck replacement changed the other cue');
        assert.equal(downloads,start+1);
        for(const side of ['a','b']) assert(readFileSync(input[side]).equals(bytes[side]));
        await q('encoder-close').click();
        await q('encoder-view').waitFor({state:'hidden'});
        console.log('PASS',label,width,JSON.stringify(inspect(saved,masters[s],gop,rate)));
    }
    if(codec==='h264'){
        await route('b','b',320,10);
        await route('b','a',1200,15);
        await route('a','a',390,8);
        await route('a','b',1200,12);
    }
    await route('b','b',390,12,24);
    await route('a','b',320,10,30);
    await route('b','a',390,15,60);
    await route('a','a',1200,5,25);
},'empty');
