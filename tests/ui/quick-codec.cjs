// node tests/ui/quick-codec.cjs · Playwright + Chrome, ffmpeg with libx264, ffprobe.
// Only generated test media and intercepted local module routes are available.
'use strict';
const {chromium} = require('playwright');
const assert = require('node:assert/strict');
const {execFileSync} = require('node:child_process');
const {mkdtempSync, readFileSync, rmSync, writeFileSync} = require('node:fs');
const {tmpdir} = require('node:os');
const {resolve, join} = require('node:path');

const lab = resolve(__dirname,'../../lab/videobench');
const probe = path => JSON.parse(execFileSync('ffprobe',['-v','error','-show_entries',
    'format_tags=major_brand,compatible_brands:stream=codec_type,codec_name,profile,bit_rate,pix_fmt,width,height,time_base,duration_ts,has_b_frames,color_range,color_space,color_transfer,color_primaries:frame=media_type,pts',
    '-of','json',path],{encoding:'utf8'}));
// Compare every compressed packet, including encoder priming and tail trimming.
// ffprobe also reconstructs the timeline from the MP4 edit list and sample tables.
const audio = path => JSON.parse(execFileSync('ffprobe',['-v','error','-select_streams','a',
    '-show_data_hash','sha256','-show_entries',
    'stream=codec_name,profile,sample_rate,channels,time_base,start_pts,duration_ts:' +
    'packet=pts,dts,duration,size,data_hash:packet_side_data=side_data_type,skip_samples,discard_padding',
    '-of','json',path],{encoding:'utf8'}));
const pts = p => p.frames.filter(f => f.media_type === 'video').map(f => f.pts);
async function run() {
    const dir = mkdtempSync(join(tmpdir(),'quick-codec-'));
    let browser;
    try {
        const files = new Map(['/quick-encode.js','/engine/avc-clock.js'].map(s => [s,join(lab,s)]));
        function generate(name, ...extra) {
            const target = join(dir,name + '.mp4');
            const source = name === 'hd' ? 'size=1920x1080:rate=30000/1001:duration=1.2' : 'size=320x180:rate=24000/1001:duration=3';
            execFileSync('ffmpeg',['-v','error','-f','lavfi','-i','testsrc2=' + source,
                '-f','lavfi','-i',name === 'hd' ? 'anullsrc=r=48000:cl=stereo:d=1.2' : 'anullsrc=r=44100:cl=mono:d=3',
                '-metadata','comment=private-test-marker','-c:a','aac','-c:v','libx264','-pix_fmt','yuv420p','-g','24','-bf','2',
                ...extra, target]);
            files.set('/' + name + '.mp4',target);
            return probe(target);
        }
        const input = generate('control','-vf',"select='not(between(n,7,9))',setparams=range=tv:color_primaries=bt709:color_trc=bt709:colorspace=bt709",'-fps_mode','vfr',
            '-color_range','tv','-color_primaries','bt709','-color_trc','bt709','-colorspace','bt709');
        const untagged = generate('plain','-movflags','+faststart');
        const sourcePath = files.get('/control.mp4');
        assert.ok(readFileSync(sourcePath).includes('private-test-marker'));
        for (const [name, maps] of [['silent',[]],['multiple',['-map','0:a','-map','0:a']]]) {
            const target = join(dir,name+'.mp4');
            execFileSync('ffmpeg',['-v','error','-i',sourcePath,'-map','0:v',...maps,'-c','copy',target]);
            files.set('/'+name+'.mp4',target);
        }
        // First audio chunk points at an MP4 header outside the media payload.
        const broken = readFileSync(sourcePath);
        const offsets = broken.lastIndexOf('stco');
        assert.ok(offsets > broken.indexOf('stco') && offsets > broken.indexOf('soun'));
        broken.writeUInt32BE(4,offsets+12);
        files.set('/invalid.mp4',join(dir,'invalid.mp4'));
        writeFileSync(files.get('/invalid.mp4'),broken);
        const hd = generate('hd','-vf','setparams=range=tv:color_primaries=bt709:color_trc=bt709:colorspace=bt709');
        assert.equal(untagged.streams[0].color_space, undefined);
        generate('fields','-vf','setparams=range=tv:color_primaries=bt709:color_trc=bt709:colorspace=bt709',
            '-flags','+ilme+ildct','-x264-params','tff=1');
        generate('full','-vf','setparams=range=pc:color_primaries=bt709:color_trc=bt709:colorspace=bt709','-color_range','pc');
        generate('fragment','-movflags','frag_keyframe+empty_moov');
        const hdr = generate('hdr','-vf','setparams=range=tv:color_primaries=bt2020:color_trc=smpte2084:colorspace=bt2020nc');
        assert.equal(hdr.streams[0].color_transfer,'smpte2084');
        assert.equal(input.streams[0].color_space,'bt709');
        assert.ok(input.streams[0].has_b_frames && input.streams[1].codec_type === 'audio');
        assert.equal(pts(input)[7] - pts(input)[6], 4 * (pts(input)[1] - pts(input)[0]));

        browser = await chromium.launch({headless:true,...(process.env.CHROME_PATH ? {executablePath:process.env.CHROME_PATH} : {channel:'chrome'}),
            args:['--disable-background-networking','--disable-extensions','--mute-audio','--host-resolver-rules=MAP * ~NOTFOUND']});
        const context = await browser.newContext({offline:true,serviceWorkers:'block'});
        await context.route('**/*',route => {
            const u = new URL(route.request().url());
            if (u.origin !== 'https://fixture.invalid') return route.abort();
            if (u.pathname === '/') return route.fulfill({contentType:'text/html',body:'<!doctype html><title>Local encode test</title>'});
            const path = files.get(u.pathname);
            return path ? route.fulfill({path,contentType:path.endsWith('.js') ? 'text/javascript' : 'video/mp4'}) : route.abort();
        });
        const page = await context.newPage();
        await page.goto('https://fixture.invalid/');
        const result = await page.evaluate(async () => {
            const {encodeBrowser,checkScoringFile,renditionMetadata} = await import('/quick-encode.js');
            const {readTrack,decodeWindow} = await import('/engine/avc-clock.js?v=studio1814');
            const open = async name => new File([await (await fetch('/' + name + '.mp4')).blob()], name + '.mp4',{type:'video/mp4'});
            const control = await open('control');
            const options = {kbps:500};
            const require = (ok,msg) => { if (!ok) throw Error(msg); };
            async function reject(fn,match) {
                try { await fn(); } catch(e) { if (match.test(e.name + ' ' + e.message)) return; throw e; }
                throw Error('Expected rejection ' + match);
            }
            async function score(name) {
                const file = await open(name);
                return checkScoringFile(file,await readTrack(file));
            }
            await score('hd');
            await reject(() => score('plain'),/Missing color tags/);
            await reject(() => score('fields'),/Deinterlace/);
            await reject(() => score('full'),/limited-range/);
            await reject(() => encodeBrowser(control,{kbps:0}),/bitrate/);
            await reject(() => encodeBrowser(control,{...options,container:'webm'}),/MOV/);
            await reject(() => encodeBrowser(control,{...options,profile:'high10'}),/Baseline/);
            await reject(() => encodeBrowser(control,{...options,width:100}),/even/);
            await reject(() => encodeBrowser(control,{...options,width:159,height:90}),/even/);
            await reject(async () => encodeBrowser(await open('fragment'),options),/fragment/);
            await reject(async () => encodeBrowser(await open('hdr'),options),/SDR/);
            await reject(() => encodeBrowser(control,options,AbortSignal.abort()),/AbortError/);
            const ac = new AbortController();
            await reject(() => encodeBrowser(control,options,ac.signal,n => {if(n === 3) ac.abort();}), /AbortError/);
            async function check(file, settings, expected='copied') {
                const source = await readTrack(file);
                const order = source.rows.map(r => r.us).sort((a,b) => a-b);
                let last = -1;
                const statuses = [];
                let receipt;
                const container=settings.container??'mp4';
                const output = await encodeBrowser(file,{...settings,onAudio:info=>statuses.push(info.status),
                    onVerified:info=>{receipt=info;}},undefined,(done,total) => {
                    require(total === order.length && done > last && done <= total, 'Progress');
                    last = done;
                });
                require(last === order.length && output instanceof File && output.name.endsWith('.'+container) &&
                    output.type === (container==='mov'?'video/quicktime':'video/mp4'), 'File');
                require(receipt.container===container && (!settings.profile || settings.profile===receipt.profile),'Recording settings');
                await reject(()=>renditionMetadata(output,undefined,container==='mov'?'mp4':'mov'),/container/);
                require(statuses.length===1 && statuses[0]===expected, file.name+' expected '+expected+', got '+statuses);
                require((await renditionMetadata(output)).hasAudio===(expected==='copied'),file.name+' track presence');
                const track = await readTrack(output);
                if (file.name !== 'plain.mp4') await checkScoringFile(output,track);
                else await reject(() => checkScoringFile(output,track),/Missing color tags/);
                const decoded = await decodeWindow(output,track,0,order.at(-1)+1,frame => frame.timestamp);
                require(decoded.result.length === order.length && decoded.result.every((t,i) => t === order[i]), 'Decoded timestamps');
                const player = document.createElement('video');
                player.muted = true;
                const url = URL.createObjectURL(output);
                try {
                    await new Promise((resolve,reject) => {
                        const limit = setTimeout(() => reject(Error('HTML video seek timeout')),10000);
                        player.onerror = () => reject(Error('HTML video decode failed'));
                        player.onloadeddata = () => { player.currentTime = 1; };
                        player.onseeked = () => {clearTimeout(limit); resolve();};
                        player.src = url;
                    });
                    require(player.videoWidth === (settings.width || source.config.codedWidth) && player.videoHeight === (settings.height || source.config.codedHeight), 'Geometry');
                } finally { player.removeAttribute('src'); player.load(); URL.revokeObjectURL(url); }
                const bytes = Array.from(new Uint8Array(await output.arrayBuffer()));
                return {name:file.name,kbps:settings.kbps,expected,bytes,receipt};
            }
            return [await check(control,options),await check(await open('plain'),{...options,width:160,height:90}),
                await check(await open('hd'),{kbps:1500}),await check(control,{kbps:1100}),
                await check(control,{...options,copyAudio:false},'disabled'),await check(await open('silent'),options,'absent'),
                await check(await open('multiple'),options,'unsupported'),await check(await open('invalid'),options,'unsupported'),
                await check(control,{...options,container:'mov',profile:'main'}),
                await check(await open('hd'),{kbps:1500,container:'mov',profile:'high'}),
                await check(control,{...options,container:'mov',profile:'baseline',copyAudio:false},'disabled')];
        });
        for (const {name,kbps,expected,bytes,receipt} of result) {
            const path = join(dir,expected + '-' + kbps + '-' + name.replace(/mp4$/,receipt.container));
            writeFileSync(path,Buffer.from(bytes));
            const p = probe(path), s = p.streams[0];
            const source = name==='plain.mp4' ? untagged : name==='hd.mp4' ? hd : input;
            const mov=receipt.container==='mov';
            assert.equal(p.format.tags.major_brand,mov?'qt  ':'isom');
            if (mov) {
                assert.equal(p.format.tags.compatible_brands,'qt  ');
                for (const marker of ['mhlrvide','dhlrurl ',...(expected==='copied'?['mhlrsoun','wave','frmamp4a']:[])])
                    assert(Buffer.from(bytes).includes(marker),'Missing QuickTime structure '+marker);
            }
            assert.equal(s.profile.toLowerCase().replace(/^constrained /,''),receipt.profile);
            assert.equal(Math.round(s.bit_rate/1000),receipt.videoKbps);
            assert.equal(p.streams.length,expected==='copied' ? 2 : 1);
            assert.ok(!Buffer.from(bytes).includes('private-test-marker'),'Source metadata leaked');
            if (expected==='copied') {
                const original = audio(files.get('/'+name));
                assert.equal(receipt.audioHz,Number(original.streams[0].sample_rate));
                assert.equal(receipt.channels,original.streams[0].channels);
                assert.equal(original.streams[0].codec_name,'aac');
                assert.ok(original.packets[0].pts < 0 && original.packets.every(p=>p.data_hash));
                assert.deepEqual(audio(path),original,'AAC packets or timing changed for '+name+' at '+kbps+' kb/s');
            }
            assert.equal(s.codec_name,'h264');
            assert.equal(s.pix_fmt,'yuv420p');
            assert.equal(s.time_base,source.streams[0].time_base);
            assert.equal(s.duration_ts,source.streams[0].duration_ts);
            assert.deepEqual(pts(p),pts(source));
            assert.deepEqual([s.width,s.height],source===untagged ? [160,90] : [source.streams[0].width,source.streams[0].height]);
            if (source !== untagged) for (const k of ['color_range','color_space','color_transfer','color_primaries']) assert.equal(s[k],source.streams[0][k], k);
            // WebCodecs may apply its own defaults in the H.264 VUI. The writer
            // must not author a BT.709 container tag when the source has none.
            if (source === untagged) assert.ok(!Buffer.from(bytes).includes(Buffer.from('nclx')), 'No invented color box');
            console.log(receipt.container,s.profile,pts(p).length + ' frames verified',s.width + 'x' + s.height,s.time_base,s.duration_ts,'ticks',s.color_space || 'unspecified');
        }
        console.log('PASS AAC copies at both rates, 44.1/48 kHz, priming, no audio, opt-out and unsupported tracks');
        console.log('PASS offline AVC export, gap, seek, scale, cancellation and rejection checks');
    } finally {
        await browser?.close();
        rmSync(dir,{recursive:true,force:true});
    }
}
run().catch(e => {console.error(e); process.exitCode = 1;});
