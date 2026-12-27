// SPDX-License-Identifier: LGPL-2.1-or-later
// node tests/ui/export-broadcast-signals.mjs NEW_DIRECTORY
// Requires FFmpeg (libx264 and AAC) and FFprobe. No source media needed.
import {mkdirSync,readFileSync,writeFileSync} from 'node:fs';
import {join} from 'node:path';
import {execFileSync} from 'node:child_process';
import {gunzipSync} from 'node:zlib';
import {createHash} from 'node:crypto';
import assert from 'node:assert/strict';
import {captionMultiplex} from '../../lab/videobench/demo-caption-mpts.js';
import * as flash from '../../lab/videobench/demo-flash.js';
import * as teletext from '../../lab/videobench/demo-teletext.js';
import * as damage from '../../lab/videobench/demo-damaged.js';

const dir=process.argv[2];
assert(dir && process.argv.length===3,'Supply one new folder');
mkdirSync(dir);
const sha=data=>createHash('sha256').update(data).digest('hex');
const save=(name,bytes)=>writeFileSync(join(dir,name),bytes,{flag:'wx'});
const expected=new Map();
for (const [module,prefix] of [[flash,'flash'],[teletext,'pages'],[damage,'damage']]) {
    const packed=gunzipSync(Buffer.from(module.default,'base64'));
    const decks=module.report ? JSON.parse(module.report).decks :
        module.sizes.map((bytes,i)=>({bytes,sha256:module.sha256[i]}));
    for (const [i,deck] of decks.entries()) {
        const blocks=[];
        for (let n=i*8192;n<packed.length;n+=16384) blocks.push(packed.subarray(n,n+8192));
        const bytes=Buffer.concat(blocks).subarray(0,deck.bytes);
        assert.equal(sha(bytes),deck.sha256);
        const name=prefix+'-'+'AB'[i]+'.ts';
        save(name,bytes);
        expected.set(name,1);
    }
}
save('caption-mpts.ts',await captionMultiplex());
expected.set('caption-mpts.ts',2);
function make(name,...args) {
    execFileSync('ffmpeg',['-nostdin','-v','error','-n',...args,'-map_metadata','-1',
        '-metadata','service_provider=Ensomnia Labs','-metadata','service_name='+name,
        '-mpegts_service_id','101','-f','mpegts',join(dir,name)],{timeout:60000});
    expected.set(name,1);
}
const input=spec=>['-f','lavfi','-i',spec];
const motion=input('testsrc2=size=640x360:rate=30:duration=6');
const tone=hz=>input('sine=frequency='+hz+':sample_rate=48000:duration=6');
const video=['-map','0:v','-c:v','libx264','-threads','2','-pix_fmt','yuv420p','-preset','veryfast',
    '-crf','21','-g','30','-color_range','tv','-colorspace','bt709','-color_primaries','bt709','-color_trc','bt709'];
for (const dual of [true,false]) {
    make(dual?'audio-A.ts':'audio-B.ts',...motion,...tone(440),...(dual?tone(880):[]),...video,
        '-map','1:a','-metadata:s:a:0','language=eng',
        ...(dual?['-map','2:a','-metadata:s:a:1','language=spa']:[]),
        '-c:a','aac','-b:a','96k','-muxrate','4000000');
}
make('interlaced.ts',...input('testsrc2=size=720x480:rate=60000/1001:duration=6'),...tone(660),
    '-vf','tinterlace=mode=interleave_top,setfield=tff','-c:v','mpeg2video','-threads','2','-flags','+ildct+ilme',
    '-g','15','-b:v','3500k','-maxrate','4500k','-bufsize','1835008','-c:a','mp2','-b:a','192k');
const digests=[];
for (const [name,count] of expected) {
    const path=join(dir,name),bytes=readFileSync(path);
    assert(bytes.length>0 && bytes.length%188===0);
    for (let i=0;i<bytes.length;i+=188) assert.equal(bytes[i],0x47);
    const {programs}=JSON.parse(execFileSync('ffprobe',['-v','error','-protocol_whitelist','file',
        '-f','mpegts','-show_programs','-of','json',path]));
    assert.equal(programs.length,count);
    const streams=programs[0].streams;
    if (name.startsWith('audio-')) {
        assert.deepEqual(streams.filter(s=>s.codec_type==='audio').map(s=>s.tags.language),
            name==='audio-A.ts'?['eng','spa']:['eng']);
        assert(bytes.some((_,i)=>i%188===0 && (bytes[i+1]&31)===31 && bytes[i+2]===255));
    }
    if (name==='interlaced.ts') {
        assert.equal(streams[0].field_order,'tt');
        assert.equal(streams[0].r_frame_rate,'30000/1001');
    }
    digests.push(sha(bytes)+'  '+name);
    console.log(name,bytes.length,programs.map(p=>p.streams.map(s=>s.codec_name).join('/')).join(' + '));
}
save('SHA256SUMS',digests.join('\n')+'\n');
save('START-HERE.txt',`Perception Studio | Broadcast test signals
These generated files contain test tones and flashes. Start with low volume.

Open https://ensomnia.net/lab/videobench/ and choose a local file for each deck.
Under MPEG-TS, open Captions to select a service and step between changes.

caption-mpts.ts
Open this same file on both decks. Select program 101 on A and 202 on B.
Both carry CC1 and 708 service 1. Only 101 carries teletext pages 888 and 889.

flash-A.ts and flash-B.ts
Look at 1.000 s and 1.500 s. B starts its captions 500 ms later than A.

pages-A.ts and pages-B.ts
Select teletext page 888. Watch B lose a page at 5 s and then recover.
For a clean control, open pages-A.ts on both decks.

damage-A.ts and damage-B.ts
Select 708 service 1. B has a sequence gap. Inspect packets and captions only.
The small video is below the player preview size limit.

audio-A.ts and audio-B.ts
Use MPEG-TS to inspect the PIDs and null stuffing. The 4 Mb/s multiplex carries
440 Hz on both sides. Only A has the second 880 Hz track. Language codes eng
and spa serve as test labels. These are tones with no speech.

interlaced.ts
Inspect 720 x 480 MPEG-2 video, top field first, 30000/1001 fps, with MP2 audio.
Use the transport inspector if the device cannot play the original codec.
This signal is for field and packet inspection. Skip progressive-only scoring.

All media is synthetic. No personal footage or external stream is needed.
`);
