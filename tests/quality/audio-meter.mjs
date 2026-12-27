// SPDX-License-Identifier: LGPL-2.1-or-later
import assert from 'node:assert/strict';
import {createMeter, analyzeAudio, measurePackets} from '../../lab/videobench/audio-meter.js';

const close = (v, expected) => assert.ok(Math.abs(v - expected) < 1e-6, `${v} vs ${expected}`);
const plane = (count, value = 0) => new Float32Array(count).fill(value);
const mono = createMeter(48000);
assert.equal(mono.result(), null);
assert.equal(mono.push([]), false);
assert.equal(mono.push([plane(240)]), false);
assert.equal(mono.result().silencePct, 100);
assert.equal(mono.result().peakDb, -Infinity);
assert.equal(mono.result().rmsDb, -Infinity);
assert.equal(mono.result().correlation, null);
assert.equal(mono.push([plane(48000 * 4, .5)]), true);
const wave = mono.result();
assert.equal(wave.channels.length, 1);
assert.equal(wave.frames, 48000 * 4);
assert.equal(wave.duration, 4);
assert.equal(wave.syncStepMs, 5);
assert.equal(wave.syncEnvelope.length, 800);
assert.equal(wave.syncEnvelope[0], 0);
assert.ok(wave.syncEnvelope.subarray(1).every(v => v === .5));
assert.equal(wave.bins, 160);
assert.equal(wave.binFrames, 1200);
assert.equal(wave.channels[0].min[0], 0);
assert.equal(wave.channels[0].max[0], .5);
close(wave.channels[0].rms[0], Math.sqrt(.2));
assert.equal(mono.push([plane(48000, 2)]), true);
assert.deepEqual(mono.result(), wave);

// Same samples in either one call or arbitrary render blocks. Only the
// first two channels contribute, and opposite phases must not cancel RMS.
const left = plane(44100, .5), right = plane(44100, -.25), rear = plane(44100, 1);
const whole = createMeter(44100, 1), blocks = createMeter(44100, 1);
whole.push([left, right, rear]);
for (let i = 0; i < left.length; i += 128)
    blocks.push([left, right, rear].map(channel => channel.subarray(i, i + 128)));
const data = blocks.result();
assert.deepEqual(data, whole.result());
assert.equal(data.channelCount, 3);
assert.equal(data.channels.length, 2);
assert.equal(data.silencePct, 0);
assert.equal(data.correlation, -1);
assert.equal(data.hotSamples, 0);
close(data.channels[0].peakDb, 20 * Math.log10(.5));
close(data.channels[1].rmsDb, 20 * Math.log10(.25));
close(data.rmsDb, 10 * Math.log10(.15625));
close(data.syncStepMs, 221 / 44.1);
assert.equal(data.syncEnvelope.length, 200);
for (const sample of data.syncEnvelope) close(sample, Math.sqrt(.15625));

const hot = createMeter(8000, .01);
hot.push([plane(40), plane(40)]);
hot.push([plane(40, 1), plane(40, 1.25)]);
const levels = hot.result();
assert.equal(levels.correlation, 1);
assert.equal(levels.hotSamples, 80);
assert.equal(levels.channels[1].hotSamples, 40);
close(levels.peakDb, 20 * Math.log10(1.25));
assert.equal(levels.silencePct, 50);
assert.equal(levels.syncEnvelope[0], 0);
close(levels.syncEnvelope[1], Math.sqrt((1 + 1.25 ** 2) / 2));

const quiet = createMeter(8000, .04);
quiet.push([plane(160, .0009), plane(160)]);
quiet.push([plane(160, .0011), plane(160)]);
assert.equal(quiet.result().silencePct, 50);
assert.equal(quiet.result().correlation, null);
const unrelated = createMeter(8000, .01);
unrelated.push([Float32Array.of(1, -1), Float32Array.of(1, 1)]);
assert.equal(unrelated.result().correlation, 0);
assert.throws(() => unrelated.push([plane(1)]), RangeError);
assert.throws(() => createMeter(48000).push([plane(1, NaN)]), RangeError);
// A full local scan keeps the tail and counts quiet intervals independently
// of the 160 display columns. Keep PCM blocks small as in the actual worklet.
const long = createMeter(8000, 125);
const block = plane(8000);
for (let i=0; i<125; i++) {
    if (i===124) block.fill(.25);
    assert.equal(long.push([block]),i===124);
}
const complete = long.result();
assert.equal(complete.duration,125);
assert.equal(complete.bins,160);
assert.equal(complete.syncEnvelope.length,25000);
assert.equal(complete.syncEnvelope.at(-1),.25);
assert.equal(complete.channels[0].max.at(-1),.25);
close(complete.silencePct,124/125*100);
const oversized = createMeter(48000,1e7);
oversized.push([plane(100,.5)]);
assert.equal(oversized.result().syncEnvelope.length,0);
close(oversized.result().peakDb,20*Math.log10(.5));
for (const invalid of [0,-1,NaN,Infinity,Number.MAX_VALUE])
    assert.throws(() => createMeter(48000,invalid),RangeError);
assert.throws(() => createMeter(0), RangeError);
assert.throws(() => createMeter(Infinity), RangeError);
await assert.rejects(analyzeAudio(new Blob()), /valid start/);
await assert.rejects(analyzeAudio(new Blob(['x']), {start:-1}), /valid start/);
await assert.rejects(analyzeAudio(new Blob(['x']), {signal:AbortSignal.abort()}), {name:'AbortError'});
console.log('Audio meter passed precision, block boundaries, silence, peaks, correlation, and bounds.');

// Model a clip with priming, an unaligned cue and three decoder batches.
// A deterministic ramp makes copied preroll or a one-sample offset visible.
{
    const hz=48000, channels=2, size=160, lead=1024;
    const track={hz,channels,movieHz:hz,span:size*1024-lead,duration:size*1024,edit:{start:lead},
        sizes:Array(size).fill(2),bytes:Uint8Array.from({length:size*2},(_,i)=>Math.floor(i/2))};
    const options={start:.251,duration:3,signal:new AbortController().signal};
    const ramp=(first,n,side)=>Float32Array.from({length:n},(_,i)=>((first+i)%157-78)/(side?256:128));
    const batches=[];
    const decode=({rate,channels,sizes,bytes})=>{
        const packets=Buffer.from(bytes,'base64'), first=packets[0];
        assert.equal(rate,hz);
        assert.equal(channels,2);
        assert.ok(sizes.length<=64);
        assert.equal(packets.length,sizes.length*2);
        batches.push([first,sizes.length]);
        return [0,1].map(k=>Buffer.from(ramp(first*1024,sizes.length*1024,k).buffer).toString('base64'));
    };
    const actual=await measurePackets(track,options,decode);
    const expected=createMeter(hz,options.duration);
    expected.push([0,1].map(k=>ramp(lead+Math.round(options.start*hz),options.duration*hz,k)));
    assert.deepEqual(actual,{...expected.result(),start:options.start});
    assert.deepEqual(batches,[[4,64],[60,64],[116,38]]);
    await assert.rejects(measurePackets(track,options,()=>['','']),/AAC interval/);
    const ctl=new AbortController();
    await assert.rejects(measurePackets(track,{...options,signal:ctl.signal},payload=>{
        ctl.abort();
        return decode(payload);
    }),{name:'AbortError'});
    console.log('PASS AAC edit, cue, sample-exact batch boundaries, invalid PCM and cancellation');
}

// An estimated 47-picture preview at 24 fps asks for 94,000 frames. The
// stereo AAC edit ends on the nearest millisecond, after 93,984 frames.
{
    const hz=48000, lead=1024, signal=new AbortController().signal;
    const track={hz,channels:2,movieHz:1e6,wholeMovieEndUs:1958333,videoSpan:1958334,
        span:1958000,duration:lead+93984,edit:{start:lead,span:1958000},
        sizes:Array(93).fill(2),bytes:Uint8Array.from({length:186},(_,i)=>i>>1)};
    const options={start:0,duration:track.videoSpan/1e6,signal};
    const decode=({sizes,bytes})=>{
        const begin=Buffer.from(bytes,'base64')[0]*1024;
        return [1,-1].map(sign=>{
            const samples=Float32Array.from({length:sizes.length*1024},(_,i)=>{
                const n=begin+i;
                // Sentinel peaks just outside the edit must never reach the graph.
                return sign*(n<lead || n>=track.duration ? 1 : n===track.duration-1 ? .75 : .25);
            });
            return Buffer.from(samples.buffer).toString('base64');
        });
    };
    const data=await measurePackets(track,options,decode);
    assert.equal(data.frames,93984);
    assert.equal(data.duration,1.958);
    assert.equal(data.channels[0].max.at(-1),.75);
    assert.equal(data.channels[1].min.at(-1),-.75);
    assert.deepEqual(data,await measurePackets(track,{...options,duration:1.958},decode));
    const reject=(changes,opts={})=>assert.rejects(measurePackets({...track,...changes},{...options,...opts},
        ()=>assert.fail('Invalid interval reached decoder')),/AAC interval/);
    await reject({wholeMovieEndUs:undefined});
    await reject({wholeMovieEndUs:1958337});
    await reject({}, {start:.25,duration:options.duration-.25});
    await reject({}, {duration:1.9583});
    await reject({wholeMovieEndUs:1958501,videoSpan:1958500},{duration:1.9585});
    await reject({wholeMovieEndUs:1958500,videoSpan:1958501},{duration:1.958501});
    await reject({edit:{...track.edit,delay:1}});
    await reject({duration:track.duration-1});
    await reject({sizes:track.sizes.slice(1),bytes:track.bytes.slice(2)});
    await reject({bytes:track.bytes.slice(1)});
    await reject({span:1958125,duration:lead+93990,edit:{start:lead,span:1958125}});
    // Floating-point seconds can round a whole sample count down by one.
    const brief={...track,span:71000,videoSpan:71500,wholeMovieEndUs:71500,duration:lead+3408,edit:{start:lead,span:71000},
        sizes:track.sizes.slice(0,5),bytes:track.bytes.slice(0,10)};
    assert.equal((await measurePackets(brief,{...options,duration:.0715},decode)).frames,3408);
    console.log('PASS estimated movie end, exact AAC edit, explicit intervals, packet and sample limits');
}

// At 44.1 kHz, 1958 ms is 86347.8 samples. The actual edit and its
// microsecond span must describe exactly the same unique nearest sample.
{
    const hz=44100,lead=1024,signal=new AbortController().signal;
    const track={hz,channels:2,movieHz:1e6,wholeMovieEndUs:1958333,videoSpan:1958334,
        span:1958005,duration:lead+86348,edit:{start:lead,span:1958005},
        sizes:Array(86).fill(2),bytes:Uint8Array.from({length:172},(_,i)=>i>>1)};
    const capture=(t,opts={},decode=()=>assert.fail('Invalid interval reached decoder'))=>
        measurePackets(t,{start:0,duration:t.videoSpan/1e6,signal,...opts},decode);
    const accept=async t=>{
        const decoded=await capture(t,{},({sizes,bytes})=>{
            const begin=Buffer.from(bytes,'base64')[0]*1024;
            const pcm=Float32Array.from({length:sizes.length*1024},(_,i)=>{
                const n=begin+i;
                return n<lead || n>=t.duration ? 1 : n===t.duration-1 ? .75 : .25;
            });
            const raw=Buffer.from(pcm.buffer).toString('base64');
            return [raw,raw];
        });
        assert.equal(decoded.frames,t.duration-lead);
        assert.equal(decoded.duration,decoded.frames/hz);
        assert.equal(decoded.peakDb,20*Math.log10(.75));
        assert.equal(decoded.channels[1].max.at(-1),.75);
    };
    const reject=(changes,opts)=>assert.rejects(capture({...track,...changes},opts),/AAC interval/);
    const endpoint=(frames,videoSpan=1958334)=>{
        const span=Math.round(frames*1e6/hz);
        return {...track,span,edit:{start:lead,span},duration:lead+frames,videoSpan,wholeMovieEndUs:videoSpan-1};
    };
    await accept(track);
    await accept(endpoint(86348,1958500));
    await accept(endpoint(86039,1951400)); // 1951 ms, rounded down.
    // The 86,039th sample ends at 1,950,997.732... us. A rounded
    // 500 us difference would admit a gap exceeding the actual limit.
    await accept(endpoint(86039,1951497));
    await reject(endpoint(86039,1951498));
    await reject({...endpoint(86039,1951497),wholeMovieEndUs:1951498});
    await reject(endpoint(86347));
    await reject(endpoint(86349));
    await reject(endpoint(86347.9));
    await reject(endpoint(86348,1958501)); // Within 500 us of audio but beyond the nominal millisecond.
    await reject(endpoint(86039,1951500)); // Within the nominal limit but 502 us from the actual audio.
    await reject(endpoint(86215,1955400)); // 1955 ms is 86215.5 samples. No unique nearest sample.
    await reject(endpoint(86216,1955400));
    await reject({span:1958004,edit:{start:lead,span:1958004}});
    await reject({edit:{start:lead,span:1958004}});
    await reject({edit:{...track.edit,delay:1}});
    await reject({wholeMovieEndUs:undefined});
    await reject({wholeMovieEndUs:1958337});
    await reject({sizes:track.sizes.slice(1),bytes:track.bytes.slice(2)});
    await reject({},{start:.25,duration:1.708334});
    await reject({},{duration:1.9583});
    console.log('PASS unique 44.1 kHz millisecond endpoint, strict clocks, ties, packet and selection guards');
}
