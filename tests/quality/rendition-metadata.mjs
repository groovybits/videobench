// SPDX-License-Identifier: LGPL-2.1-or-later
// node tests/quality/rendition-metadata.mjs <generated tests/ui/fixtures.sh folder>
import assert from 'node:assert/strict';
import {execFileSync} from 'node:child_process';
import {readFileSync,mkdtempSync,rmSync} from 'node:fs';
import {join,resolve} from 'node:path';
import {tmpdir} from 'node:os';
import {renditionMetadata} from '../../lab/videobench/quick-encode.js';

const folder=resolve(process.argv[2]);
const video=readFileSync(join(folder,'a.mp4'));
const asFile=bytes=>new File([bytes],'fake-1x1.mov',{type:'text/plain'});
const expected={width:640,height:360,hasAudio:false,hasCaptions:false};
assert.deepEqual(await renditionMetadata(asFile(video)),expected);
assert.deepEqual(await renditionMetadata(asFile(readFileSync(join(folder,'sound-a.mp4')))),
    {...expected,hasAudio:true});
await assert.rejects(renditionMetadata(asFile(video),AbortSignal.abort()),{name:'AbortError'});
await assert.rejects(renditionMetadata(asFile(video.subarray(0,-4))),RangeError);
await assert.rejects(renditionMetadata(asFile(readFileSync(join(folder,'init.mp4')))),RangeError);
for(const [box,offset,value] of [
    ['stco',12,0],['stsc',20,2],['url ',4,0],['elst',16,0xffffffff],
    ['stsd',8,2],['stts',16,0],['avc1',28,0],['mdat',-4,32],['moov',-4,0xffffffff]
]) {
    const data=Buffer.from(video), i=data.lastIndexOf(box);
    assert(i>=4);
    data.writeUInt32BE(value,i+offset);
    await assert.rejects(renditionMetadata(asFile(data)),RangeError,box);
}

const dir=mkdtempSync(join(tmpdir(),'rendition-'));
try {
    // The source and AAC track already exist in the repository's generated fixtures.
    const output=join(dir,'text.mp4');
    execFileSync('ffmpeg',['-v','error','-n','-protocol_whitelist','file','-f','mov','-i',join(folder,'sound-a.mp4'),
        '-f','srt','-i','pipe:0','-map','0:v','-map','0:a','-map','1:s','-c','copy','-c:s','mov_text',
        '-movflags','+faststart',output],{input:'1\n00:00:00,000 --> 00:00:01,000\nFixture\n\n'});
    assert.deepEqual(await renditionMetadata(asFile(readFileSync(output))),
        {...expected,hasAudio:true,hasCaptions:true});
    const hevc=join(dir,'small.mp4');
    execFileSync('ffmpeg',['-nostdin','-v','error','-n','-protocol_whitelist','file','-f','mov','-i',join(folder,'a.mp4'),
        '-vf','scale=320:180','-frames:v','6','-c:v','libx265','-x265-params','pools=none:frame-threads=1:log-level=error',
        '-tag:v','hvc1','-movflags','+faststart',hevc]);
    assert.deepEqual(await renditionMetadata(asFile(readFileSync(hevc))),
        {...expected,width:320,height:180});
} finally { rmSync(dir,{recursive:true,force:true}); }
console.log('PASS AVC, HEVC, AAC, separate timed text, missing tracks, cancellation and malformed MP4');
