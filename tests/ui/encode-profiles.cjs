// SPDX-License-Identifier: LGPL-2.1-or-later
// High-profile AVC can pass the WebCodecs probe without yielding usable 8-bit 4:2:0.
const assert=require('node:assert/strict');
const {advanced:openAdvanced,quick}=require('./encoder-panels.cjs');
const {execFileSync}=require('node:child_process');

function probe(file) {
    return JSON.parse(execFileSync('ffprobe',['-v','error','-count_frames','-show_entries',
        'stream=codec_name,codec_tag_string,profile,width,height,pix_fmt,nb_read_frames,avg_frame_rate,'+
        'field_order,color_range,color_space,color_transfer,color_primaries,sample_rate,channels',
        '-of','json',file])).streams;
}

function generate(file,size,format,profile) {
    execFileSync('ffmpeg',['-v','error','-nostdin','-n',
        '-f','lavfi','-i','testsrc2=size='+size+':rate=30:duration=1',
        '-f','lavfi','-i','sine=frequency=1000:sample_rate=48000:duration=1',
        '-vf','scale=in_color_matrix=bt601:out_color_matrix=bt709:in_range=tv:out_range=tv,'+
            'format='+format+',setsar=1,setparams=field_mode=prog:range=tv:color_primaries=bt709:color_trc=bt709:colorspace=bt709',
        '-c:v','libx264','-profile:v',profile,'-pix_fmt','+'+format,'-preset','veryfast','-g','30','-crf','30',
        '-threads:v','2','-c:a','aac','-b:a','96k','-movflags','+faststart',file]);
}

require('./local-player.cjs')(async(page,fixture)=>{
    const q=id=>page.locator('#'+id);
    for (const [profile,format,label] of [
        ['high444','yuv444p','High 4:4:4'],
        ['high422','yuv422p','High 4:2:2'],
        ['high10','yuv420p10le','High 10']
    ]) for (const advanced of [true,false]) {
        const size=advanced?'1920x1080':'640x360';
        const name=profile+'-'+size+'.mp4';
        const source=fixture(name);
        generate(source,size,format,profile);
        const [original]=probe(source);
        assert(original.profile.startsWith(label),original.profile);
        assert.equal(original.pix_fmt,format);
        assert.equal(original.field_order,'progressive');
        assert.equal(original.color_range,'tv');
        for (const key of ['color_space','color_transfer','color_primaries']) assert.equal(original[key],'bt709');

        await page.reload();
        // Reproduce an optimistic decoder probe for the 1080p source profiles only.
        // Reload restores the real probe for every simple copy. Never stub the output codec.
        if (advanced) await page.evaluate(()=>{
            const native=VideoDecoder.isConfigSupported.bind(VideoDecoder);
            VideoDecoder.isConfigSupported=async config=>[110,122,244].includes(config.description?.[1]) ?
                {supported:true,config} : native(config);
        });
        await q('options-open').click();
        for (const id of ['auto-preview','auto-audio','auto-vmaf']) await q(id).uncheck();
        await q('options-close').click();
        await q('a').setInputFiles(source);
        await q('encoder-open').click();
        assert.equal(await q('encoder-from').inputValue(),'a');
        assert.equal(await q('encoder-to').inputValue(),'b');
        if (advanced) {
            await openAdvanced(page);
            await q('delivery-preset').selectOption({label:'Web MP4 · H.264 · 1080p'});
            assert.equal(await q('out-container').inputValue(),'mp4');
        } else await quick(page);
        const status=q('encoder-preflight');
        await q('encoder-preflight[data-state=ready]').waitFor().catch(async error=>{
            throw Error(name+' preflight: '+await status.textContent(),{cause:error});
        });
        const text=await status.innerText();
        assert(text.includes(label),text);
        assert.match(text,/8-bit 4:2:0/);
        const run=q(advanced?'delivery-to-b':'encoder-run');
        assert(await run.isEnabled(),text);
        await run.click();
        const save=q('encoder-view').getByRole('button',{name:'Save MP4',exact:true});
        await save.waitFor({timeout:45000}).catch(async error=>{
            throw Error(name+' encode: '+await q('encoder-status').textContent()+' '+
                await q('delivery-feedback').textContent(),{cause:error});
        });
        const [download]=await Promise.all([page.waitForEvent('download'),save.click()]);
        assert.equal(await q('name-a').textContent(),name);
        assert.equal(await q('name-b').textContent(),download.suggestedFilename());
        const [video,audio]=probe(await download.path());
        assert.equal(video.codec_name,'h264');
        assert.equal(video.codec_tag_string,'avc1');
        assert.equal(video.pix_fmt,'yuv420p');
        assert.equal(video.width+'x'+video.height,size);
        assert.equal(video.nb_read_frames,'30');
        assert.equal(video.avg_frame_rate,'30/1');
        assert.equal(audio.codec_name,'aac');
        assert.equal(audio.sample_rate,'48000');
        assert.equal(audio.channels,1);
        console.log('PASS',label,size,advanced?'Advanced':'Simple','A → B, 30 frames of 8-bit 4:2:0 H.264 and 48 kHz AAC');
    }
},'empty');
