// SPDX-License-Identifier: LGPL-2.1-or-later
// Send identical generated mono PCM to the preview meter and the actual
// Loudness & true peak command. No microphone, recording or network.
import assert from 'node:assert/strict';
import {mkdtempSync, rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {spawnSync,execFileSync} from 'node:child_process';
import {createMeter} from '../../lab/videobench/audio-meter.js';
import {filterCommand} from '../../lab/videobench/filters.js';

const rate=48000,seconds=3;
const near=(v,target,tolerance)=>assert(Math.abs(v-target)<=tolerance,
    String(v)+' differs from '+target+' by more than '+tolerance);
function measure(samples) {
    const meter=createMeter(rate,seconds);
    for (let i=0;i<samples.length;i+=127) meter.push([samples.subarray(i,i+127)]);
    const folder=mkdtempSync(join(tmpdir(),'vb-meter-'));
    try {
        const raw=Buffer.alloc(samples.length*4);
        samples.forEach((s,i)=>raw.writeFloatLE(s,i*4));
        execFileSync('ffmpeg',['-nostdin','-v','error','-n','-f','f32le','-ar',String(rate),'-ac','1',
            '-i','pipe:0','-c:a','pcm_f32le','-f','mov','reference.mp4'],{cwd:folder,input:raw,timeout:15000});
        const result=spawnSync('/bin/sh',['-c',filterCommand('loudness')],{cwd:folder,encoding:'utf8',timeout:15000});
        assert.equal(result.status,0,result.stderr);
        const summary=result.stderr.split('Summary:').at(-1);
        const integrated=Number(/I:\s*([-\d.]+) LUFS/.exec(summary)?.[1]);
        const peak=/Peak:\s*([-\d.]+|-inf) dBFS/.exec(summary)?.[1];
        return {...meter.result(),integrated,truePeak:peak==='-inf'?-Infinity:Number(peak)};
    } finally {
        rmSync(folder,{recursive:true,force:true});
    }
}

// BS.1770-5 Annex 1 uses 997 Hz for calibration. Raising amplitude by
// 10 dB should raise both the sample and programme readings by 10 dB.
for (const level of [-20,-10]) {
    const amplitude=10**(level/20);
    const tone=measure(Float32Array.from({length:rate*seconds},(_,i)=>amplitude*Math.sin(2*Math.PI*997*i/rate)));
    near(tone.peakDb,level,1e-5);
    near(tone.rmsDb,level-10*Math.log10(2),1e-5);
    near(tone.integrated,level-10*Math.log10(2),.15);
    near(tone.truePeak,level,.15);
    console.log('997 Hz',tone.peakDb.toFixed(3),'dBFS,',tone.rmsDb.toFixed(3),'dBFS RMS,',
        tone.integrated,'LUFS,',tone.truePeak,'dBTP');
}

// Quarter-rate tone offset by 45 degrees. Samples miss the sinusoid's
// extrema by 3.0103 dB. Taper both ends to avoid a step response.
const inter=measure(Float32Array.from({length:rate*seconds},(_,i)=>
    .8*Math.min(1,i/960,(rate*seconds-1-i)/960)*Math.sin(i*Math.PI/2+Math.PI/4)));
near(inter.peakDb,20*Math.log10(.8/Math.sqrt(2)),1e-5);
near(inter.truePeak,20*Math.log10(.8),.2);
assert(inter.truePeak-inter.peakDb>2.8);
const silence=measure(new Float32Array(rate*seconds));
assert.equal(silence.silencePct,100);
assert.equal(silence.peakDb,-Infinity);
assert.equal(silence.truePeak,-Infinity);
assert.equal(silence.rmsDb,-Infinity);
console.log('PASS intersample control',inter.peakDb.toFixed(3),'dBFS,',inter.truePeak,'dBTP and silence.');
