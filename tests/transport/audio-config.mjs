// node tests/transport/audio-config.mjs · generated MP4s, local FFmpeg only
import assert from 'node:assert/strict';
import {execFileSync} from 'node:child_process';
import {mkdtempSync, readFileSync, rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {inspectTransportAudio} from '../../lab/videobench/quick-encode.js';

const dir=mkdtempSync(join(tmpdir(),'ts-audio-config-'));
function movie(hz,channels,language) {
    const path=join(dir,(language || 'silent')+'.mp4');
    const sound=hz?['-f','lavfi','-i','sine=frequency=440:sample_rate='+hz+':duration=0.5',
        '-c:a','aac','-ac',String(channels),'-metadata:s:a:0','language='+language]:['-an'];
    execFileSync('ffmpeg',['-nostdin','-v','error','-n','-f','lavfi','-i',
        'testsrc2=size=128x72:rate=8:duration=0.5',...sound,'-c:v','libx264','-threads:v','1',path],
        {timeout:15000});
    return readFileSync(path);
}
const inspect=data=>inspectTransportAudio(new File([data],'recording.mp4',{type:'video/mp4'}));

// Only traverse the small, ordinary boxes in these generated FFmpeg fixtures.
function children(bytes,name) {
    const found=[];
    for(let i=0;i<bytes.length;) {
        const size=bytes.readUInt32BE(i);
        assert(size>=8 && i+size<=bytes.length);
        if(bytes.toString('ascii',i+4,i+8)===name) found.push(bytes.subarray(i+8,i+size));
        i+=size;
    }
    return found;
}
function one(bytes,name) {
    const found=children(bytes,name);
    assert.equal(found.length,1,name);
    return found[0];
}

try {
    const stereo=movie(44100,2,'eng');
    assert.deepEqual(await inspect(stereo),{hz:44100,channels:2,language:'eng'});
    assert.deepEqual(await inspect(movie(48000,1,'spa')),{hz:48000,channels:1,language:'spa'});
    assert.deepEqual(await inspect(movie(32000,2,'deu')),{hz:32000,channels:2,language:'deu'});
    assert.match((await inspect(movie(24000,1,'fra'))).issue,/24 kHz AAC.*local TS needs/);
    assert.deepEqual(await inspect(movie()),{issue:'A has no audio track.'});

    const copy=Buffer.from(stereo);
    const tracks=children(one(copy,'moov'),'trak').map(track=>one(track,'mdia'));
    const audio=tracks.find(m=>one(m,'hdlr').toString('ascii',8,12)==='soun');
    const mdhd=one(audio,'mdhd');
    assert.equal(mdhd[0],0);
    assert.equal(mdhd.readUInt32BE(12),44100);
    mdhd.writeUInt32BE(48000,12);
    assert.deepEqual(await inspect(copy),{language:'eng'});

    // Even two agreeing container fields cannot overrule the AAC configuration.
    const stsd=one(one(one(audio,'minf'),'stbl'),'stsd');
    const mp4a=one(stsd.subarray(8),'mp4a');
    assert.equal(mp4a.readUInt32BE(24),44100*65536);
    mp4a.writeUInt32BE(48000*65536,24);
    assert.deepEqual(await inspect(copy),{language:'eng'});
    assert.deepEqual(await inspect(stereo),{hz:44100,channels:2,language:'eng'});
    console.log('PASS local TS preflight · 32 and 44.1 kHz stereo, 48 kHz mono, 24 kHz refusal, video only, two AAC clock conflicts and intact original');
} finally {
    rmSync(dir,{recursive:true,force:true});
}
