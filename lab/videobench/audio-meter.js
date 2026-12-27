// SPDX-License-Identifier: LGPL-2.1-or-later
// Web Audio renders at the context rate. These are sample levels on the
// selected preview, not intersample peaks, LUFS, or original codec metadata.
const DEFAULT_SECONDS = 4;
const BINS = 160;
// Bound the optional 5 ms drift trace to 8 MiB of render-thread storage.
// A long or malformed duration must never allocate an arbitrary buffer.
const MAX_SYNC_BINS = 1 << 20;
const NAME = 'videobench-preview-meter';
const db = value => value > 0 ? 20 * Math.log10(value) : -Infinity;

// Accept planar PCM in arbitrary block sizes. Store only per-bin extrema
// and sums, with independent statistics on at most the first two channels.
export function createMeter(sampleRate, duration = DEFAULT_SECONDS) {
    if (!Number.isInteger(sampleRate) || sampleRate < 8000 || sampleRate > 192000
        || !Number.isFinite(duration) || duration <= 0 || !Number.isSafeInteger(Math.floor(sampleRate * duration)))
        throw new RangeError('Unsupported audio preview format.');
    const total = Math.max(1, Math.floor(sampleRate * duration));
    const width = Math.ceil(total / BINS);
    // Keep the time step constant even at 44.1 kHz (221 frames per bin).
    const syncWidth = Math.round(sampleRate / 200);
    const syncBins = Math.ceil(total / syncWidth);
    const syncPower = new Float64Array(syncBins <= MAX_SYNC_BINS ? syncBins : 0);
    // Measure quiet intervals independently of long graph columns.
    const quietWidth = Math.min(width, Math.round(sampleRate / 40));
    let quiet = 0, pending = 0;
    const channels = [];
    let frames = 0, channelCount = 0, product = 0;
    function push(planes) {
        if (frames >= total) return true;
        if (!planes?.length || !planes[0].length) return false;
        if (!channels.length) {
            channelCount = planes.length;
            for (let k = 0; k < Math.min(2, channelCount); k++) {
                channels.push({min: new Float32Array(BINS).fill(Infinity),
                    max: new Float32Array(BINS).fill(-Infinity),
                    power: new Float64Array(BINS), quietPower: 0, sum: 0, peak: 0, hotSamples: 0});
            }
        }
        if (channelCount !== planes.length || (channelCount > 1 && planes[0].length !== planes[1].length))
            throw new RangeError('Audio channels changed during the preview.');
        const n = Math.min(planes[0].length, total - frames);
        for (let i = 0; i < n; i++, frames++) {
            const bin = Math.floor(frames / width);
            const syncBin = Math.floor(frames / syncWidth);
            for (let k = 0; k < channels.length; k++) {
                const c = channels[k], s = planes[k][i];
                if (!Number.isFinite(s)) throw new RangeError('Invalid audio sample.');
                c.min[bin] = Math.min(c.min[bin], s);
                c.max[bin] = Math.max(c.max[bin], s);
                c.power[bin] += s * s;
                c.quietPower += s * s;
                if (syncPower.length) syncPower[syncBin] += s * s;
                c.sum += s * s;
                c.peak = Math.max(c.peak, Math.abs(s));
                if (Math.abs(s) >= 1) c.hotSamples++;
            }
            if (channels.length === 2) product += planes[0][i] * planes[1][i];
            if (++pending === quietWidth) {
                if (channels.every(c => c.quietPower < 1e-6 * pending)) quiet += pending;
                for (const c of channels) c.quietPower = 0;
                pending = 0;
            }
        }
        return frames >= total;
    }
    function result() {
        if (!frames) return null;
        const bins = Math.ceil(frames / width);
        const count = i => Math.min(width, frames - i * width);
        const data = channels.map(c => ({
            peakDb: db(c.peak), rmsDb: db(Math.sqrt(c.sum / frames)), hotSamples: c.hotSamples,
            min: c.min.slice(0, bins), max: c.max.slice(0, bins),
            rms: Float32Array.from(c.power.subarray(0, bins), (v, i) => Math.sqrt(v / count(i)))
        }));
        const tail = channels.every(c => c.quietPower < 1e-6 * pending) ? pending : 0;
        const scale = channels.length === 2 ? Math.sqrt(channels[0].sum * channels[1].sum) : 0;
        const syncEnvelope = Float32Array.from(syncPower.subarray(0, Math.ceil(frames / syncWidth)),
            (v, i) => Math.sqrt(v / (Math.min(syncWidth, frames - i * syncWidth) * channels.length)));
        return {
            sampleRate, frames, duration: frames / sampleRate, channelCount, channels: data, bins, binFrames: width,
            syncEnvelope, syncStepMs: syncWidth * 1000 / sampleRate,
            peakDb: Math.max(...data.map(c => c.peakDb)),
            rmsDb: db(Math.sqrt(channels.reduce((s, c) => s + c.sum, 0) / (frames * channels.length))),
            hotSamples: data.reduce((s, c) => s + c.hotSamples, 0),
            silencePct: (quiet + tail) / frames * 100,
            correlation: scale ? Math.max(-1, Math.min(1, product / scale)) : null
        };
    }
    return {push, result};
}

// Each request is independent. Decode up to eight preceding AAC-LC packets
// again to prime the decoder, then count only the selected source samples.
export async function measurePackets(track,{start,duration,signal,progress},decode) {
    const {hz,channels,sizes,bytes,edit}=track;
    const first=Math.round(start*hz)+(edit?.start??0);
    let count=Math.floor(duration*hz);
    // The preview extrapolates two rounded PTS. Check it against the
    // original video end (within 2 us). A 44.1 kHz edit may end between
    // milliseconds. Require the unique nearest sample to an integer ms
    // and the exact microsecond rounding of that sample. Reject ties.
    const available=track.duration-first, endUs=track.wholeMovieEndUs;
    const endMs=Math.round(track.span/1000), latestUs=Math.max(endUs,track.videoSpan);
    const onGrid=track.span%1000===0 && track.span*hz===available*1e6;
    const nearest=hz===44100 && Number.isSafeInteger(available) &&
        Math.abs(available*1000-endMs*hz)<500 &&
        track.span===Math.round(available*1e6/hz) && latestUs-endMs*1000<=500 &&
        // Compare the actual sample end before rounding it to microseconds.
        (latestUs-500)*hz<=available*1e6;
    if (start===0 && Number.isSafeInteger(endUs) && track.movieHz===1e6 && duration===track.videoSpan/1e6 &&
        Math.abs(endUs-track.videoSpan)<=2 && latestUs-track.span<=500 &&
        edit?.span===track.span && (onGrid || nearest) &&
        count>available && first+count<=sizes.length*1024) {
        count=available;
        duration=count/hz;
    }
    const end=first+count;
    const unavailable=()=>new Error('Could not measure the selected AAC interval.');
    if (edit?.delay || !Number.isSafeInteger(first) || first<0 || count<1 ||
        end>sizes.length*1024 || end>track.duration+1 ||
        first-(edit?.start??0)+count>Math.round(track.span*hz/track.movieHz)+1) throw unavailable();
    // The meter floors its input. Keep the exact sample count even when
    // converting an integer through seconds would round just below it.
    const meter=createMeter(hz,(count+.5)/hz);
    const offsets=new Uint32Array(sizes.length+1);
    for (let i=0;i<sizes.length;++i) offsets[i+1]=offsets[i]+sizes[i];
    if (offsets.at(-1)!==bytes.length) throw unavailable();
    for (let cursor=first;cursor<end;) {
        signal.throwIfAborted();
        const from=Math.max(0,Math.floor(cursor/1024)-8);
        const to=Math.min(Math.ceil(end/1024),from+64);
        const last=Math.min(end,to*1024);
        let data='';
        for (let i=offsets[from];i<offsets[to];i+=8192)
            data+=String.fromCharCode(...bytes.subarray(i,Math.min(i+8192,offsets[to])));
        const planes=await decode({rate:hz,channels,sizes:sizes.slice(from,to),bytes:btoa(data)});
        signal.throwIfAborted();
        if (!Array.isArray(planes) || planes.length!==channels) throw unavailable();
        meter.push(planes.map(encoded=>{
            const raw=atob(encoded);
            if (raw.length!==(to-from)*4096) throw unavailable();
            const buffer=new Uint8Array(raw.length);
            for (let i=0;i<raw.length;i++) buffer[i]=raw.charCodeAt(i);
            return new Float32Array(buffer.buffer,(cursor-from*1024)*4,last-cursor);
        }));
        cursor=last;
        progress?.((cursor-first)/hz,duration);
    }
    const levels=meter.result();
    if (levels?.frames!==count) throw unavailable();
    return {...levels,start};
}

// The same static module runs in a worklet. The output remains zero. Only
// summaries cross the port, never raw audio or file information.
if (typeof AudioWorkletProcessor !== 'undefined') {
    registerProcessor(NAME, class extends AudioWorkletProcessor {
        constructor(options) {
            super();
            this.meter = createMeter(sampleRate, options.processorOptions.duration);
            this.started = false;
            this.port.onmessage = ({data}) => {
                if (data === 'start') this.started = true;
                if (data === 'end') this.finish();
            };
        }
        finish() {
            if (this.meter) this.port.postMessage(this.meter.result());
            this.meter = null;
        }
        process(input) {
            if (this.started && this.meter && this.meter.push(input[0])) this.finish();
            return !!this.meter;
        }
    });
}

// A manual click owns a fresh context. Automatic scans borrow the context
// activated by Compare or Analyze. Each call owns its nodes and media URL.
// Do not read the entire file into memory or request a microphone.
export function analyzeAudio(file, {start = 0, duration = DEFAULT_SECONDS, signal, progress, context} = {}) {
    return new Promise((resolve, reject) => {
        if (signal?.aborted) return reject(signal.reason || new DOMException('Cancelled', 'AbortError'));
        if (!(file instanceof Blob) || !file.size
            || !Number.isFinite(start) || start < 0 || !Number.isFinite(duration) || duration <= 0)
            return reject(new Error('Choose a loaded clip and a valid start.'));
        if (!globalThis.AudioContext || !globalThis.AudioWorkletNode)
            return reject(new Error('Audio meters require Web Audio in a secure browser context.'));
        const audio = document.createElement('audio');
        let ctx, url, source, meter, mute, poll, finished = false, playing = false;
        let timer, last = start;
        function armWatchdog() {
            clearTimeout(timer);
            timer = setTimeout(() => fail('Audio preview timed out. Try another clip.'), 14000);
        }
        armWatchdog();
        function finish(error, data) {
            if (finished) return;
            finished = true;
            clearTimeout(timer);
            clearTimeout(poll);
            signal?.removeEventListener('abort', cancel);
            document.removeEventListener('visibilitychange', hidden);
            audio.onerror = audio.onended = audio.onplaying = audio.onwaiting = audio.onloadedmetadata = audio.ontimeupdate = null;
            audio.pause();
            audio.removeAttribute('src');
            audio.load();
            if (meter) {
                meter.onprocessorerror = meter.port.onmessage = null;
                meter.port.close();
            }
            for (const node of [source, meter, mute]) node?.disconnect();
            if (!context) ctx?.close().catch(() => {});
            // Play or Inspect can interrupt a new audio scan before metadata
            // arrives. WebKit needs time to cancel pending Blob range reads
            // after detaching the source. The player and meter stop immediately.
            if (url && signal?.aborted) setTimeout(()=>URL.revokeObjectURL(url),500);
            else if (url) URL.revokeObjectURL(url);
            if (error) reject(error);
            else resolve(data);
        }
        function fail(message) { finish(new Error(message)); }
        function cancel() { finish(signal.reason || new DOMException('Cancelled', 'AbortError')); }
        function hidden() { if (document.hidden) fail('Keep VideoBench visible while measuring sound.'); }
        function unavailable() { fail('No playable audio track detected.'); }
        signal?.addEventListener('abort', cancel, {once:true});
        document.addEventListener('visibilitychange', hidden);
        try {
            ctx = context ?? new AudioContext();
            if (!ctx.audioWorklet) return fail('Audio meters are unavailable in this browser.');
            source = ctx.createMediaElementSource(audio);
            mute = ctx.createGain();
            mute.gain.value = 0;
            mute.connect(ctx.destination);
            audio.disableRemotePlayback = true;
            audio.preload = 'metadata';
            audio.onerror = unavailable;
            const metadata = new Promise(ready => { audio.onloadedmetadata = ready; });
            const setup = Promise.all([ctx.resume(), ctx.audioWorklet.addModule(import.meta.url), metadata]);
            setup.then(() => {
                if (finished) return;
                if (!Number.isFinite(audio.duration) || start >= audio.duration)
                    return fail('Choose a start before the end of the clip.');
                const span = Math.min(duration, audio.duration - start);
                // WebKit can signal playing while its decoder still supplies
                // half a second of zeros. An explicit nonzero seek primes it.
                const seek = Math.max(start, Math.min(.001, span / 2));
                meter = new AudioWorkletNode(ctx, NAME, {
                    numberOfInputs:1, numberOfOutputs:1, outputChannelCount:[1],
                    channelCountMode:'max', channelInterpretation:'discrete', processorOptions:{duration:span}
                });
                source.connect(meter).connect(mute);
                meter.onprocessorerror = () => fail('Unable to measure this audio format.');
                meter.port.onmessage = ({data}) => {
                    if (finished) return;
                    // Track lists may be empty at loadedmetadata, and Firefox
                    // supplies no counters even for valid silent AAC tracks.
                    if (!data || (data.peakDb === -Infinity && (audio.audioTracks?.length === 0
                        || audio.webkitAudioDecodedByteCount === 0 || audio.mozHasAudio === false)))
                        return unavailable();
                    if (data.duration + .12 < span) return fail('Audio preview ended early. Please retry.');
                    finish(null, {...data, start});
                };
                function waitForClock() {
                    if (finished || playing) return;
                    if (audio.seeking || audio.currentTime <= seek || audio.readyState < 2) {
                        poll = setTimeout(waitForClock, 4);
                        return;
                    }
                    playing = true;
                    meter.port.postMessage('start');
                }
                audio.onplaying = () => {
                    clearTimeout(poll);
                    waitForClock();
                };
                audio.onended = () => meter.port.postMessage('end');
                audio.ontimeupdate = () => {
                    if (!playing || finished || audio.currentTime <= last || last >= start + span) return;
                    last = audio.currentTime;
                    armWatchdog();
                    progress?.(Math.min(span, last - start), span);
                };
                audio.onwaiting = () => { if (playing) fail('Audio preview stalled. Please retry.'); };
                audio.currentTime = seek;
                return audio.play();
            }).catch(() => fail('Unable to start audio analysis. Tap to retry or try another browser.'));
            url = URL.createObjectURL(file);
            audio.src = url;
        } catch { fail('Unable to start an audio preview in this browser.'); }
    });
}

// Local, isolated audio for Streams. The movie reader validates every
// track's identity, sample tables, data references and disjoint extents
// before exposing any chunks. Never use the player's selected/mixed audio.
function requireAudio(ok) {
    if (!ok) throw new RangeError('Unavailable isolated audio');
}

function audioChild(view, offset, type) {
    let found;
    for (let i=0;offset<view.byteLength;i++) {
        const size=view.getUint32(offset), name=view.getUint32(offset+4);
        requireAudio(i<64 && size>=8 && size<=view.byteLength-offset && name!==0x73696e66); // sinf
        if (name===type) {
            requireAudio(!found);
            found=new DataView(view.buffer,view.byteOffset+offset+8,size-8);
        }
        offset+=size;
    }
    return found;
}

// Accept AAC-LC only. The sample entry can say stereo for mono AAC.
// Read the actual channel configuration from the AudioSpecificConfig.
function aacDescription(esds,hz) {
    function descriptor(view,at,tag) {
        requireAudio(view.getUint8(at++)===tag);
        let size=0;
        for (let i=0;i<4;i++) {
            const b=view.getUint8(at++);
            size=size*128+(b&127);
            if (!(b&128)) {
                requireAudio(size>0 && at+size<=view.byteLength);
                return new DataView(view.buffer,view.byteOffset+at,size);
            }
        }
        throw new RangeError('Invalid descriptor');
    }
    const es=descriptor(esds,4,3), decoder=descriptor(es,3,4);
    requireAudio(!esds.getUint32(0) && !(es.getUint8(2)&224) && decoder.getUint8(0)===64 &&
        (decoder.getUint8(1)&254)===20);
    const description=descriptor(decoder,13,5), flags=description.getUint16(0);
    const channels=(flags>>3)&15;
    requireAudio(flags>>>11===2 && !(flags&7) &&
        [96000,88200,64000,48000,44100,32000,24000,22050,16000,12000,11025,8000][(flags>>7)&15]===hz &&
        (description.byteLength===2 || (description.byteLength===5 &&
        description.getUint16(2)===0x56e5 && !description.getUint8(4))));
    return {channels,description};
}

// Feed raw access units with their own clock. Apply the edit exactly once
// after decoding. Reject decoders that trim, pad, resample or remix them.
async function decodeLC(bytes,sizes,description,hz,channels,signal) {
    const planes=Array.from({length:channels},()=>new Float32Array(sizes.length*1024));
    let frames=0,failed=false;
    const decoder=new AudioDecoder({
        error(){failed=true;},
        output(data) {
            try {
                requireAudio(data.sampleRate===hz && data.numberOfChannels===channels &&
                    data.numberOfFrames===1024 && Math.abs(data.timestamp-Math.round(frames*1e6/hz))<=1);
                for (let c=0;c<channels;c++)
                    data.copyTo(planes[c].subarray(frames,frames+1024),{format:'f32-planar',planeIndex:c});
                frames+=1024;
            } catch { failed=true; }
            finally { data.close(); }
        }
    });
    const close=()=>{if (decoder.state!=='closed') decoder.close();};
    signal?.addEventListener('abort',close,{once:true});
    try {
        decoder.configure({codec:'mp4a.40.2',numberOfChannels:channels,sampleRate:hz,description});
        let pos=0;
        for (let i=0;i<sizes.length;i++) {
            const end=pos+sizes[i];
            decoder.decode(new EncodedAudioChunk({type:'key',timestamp:Math.round(i*1024e6/hz),
                data:bytes.subarray(pos,end)}));
            pos=end;
            if (i%64===63) await new Promise(resolve=>setTimeout(resolve,0));
            signal?.throwIfAborted();
            requireAudio(!failed);
        }
        await decoder.flush();
        requireAudio(!failed && frames===planes[0].length);
        return planes;
    } finally {
        signal?.removeEventListener('abort',close);
        close();
    }
}

// WebKit can decode Apple Lossless in Core Audio Format. Construct only
// the audio description, cookie, packet table and payload for this track.
// No other tracks, source metadata, URLs or edits reach the decoder.
async function decodeLossless(bytes,sizes,cookie,hz,channels,ticks) {
    const lengths=[];
    for (const n of sizes) {
        if (n>=16384) lengths.push(128|(n>>14));
        if (n>=128) lengths.push(128|((n>>7)&127));
        lengths.push(n&127);
    }
    // File header, description, cookie, packet table and data header.
    const head=new DataView(new ArrayBuffer(8+44+60+36+lengths.length+16));
    let pos=0;
    const word=n=>{head.setUint32(pos,n);pos+=4;};
    const name=s=>{for (const ch of s) head.setUint8(pos++,ch.charCodeAt(0));};
    const wide=n=>{word(0);word(n);};
    name('caff');word(65536);
    name('desc');wide(32);head.setFloat64(pos,hz);pos+=8;
    name('alac');word(0);word(0);word(4096);word(channels);word(0);
    name('kuki');wide(48);word(12);name('frma');name('alac');word(36);name('alac');
    new Uint8Array(head.buffer,pos,28).set(new Uint8Array(cookie.buffer,cookie.byteOffset,28));pos+=28;
    name('pakt');wide(24+lengths.length);wide(sizes.length);wide(ticks);word(0);word(sizes.length*4096-ticks);
    new Uint8Array(head.buffer,pos,lengths.length).set(lengths);pos+=lengths.length;
    name('data');wide(bytes.length+4);word(0);
    requireAudio(pos===head.byteLength);
    const ctx=new OfflineAudioContext(channels,1,hz);
    const pcm=await ctx.decodeAudioData(await new Blob([head,bytes]).arrayBuffer());
    requireAudio(pcm.sampleRate===hz && pcm.numberOfChannels===channels && pcm.length===ticks);
    return Array.from({length:channels},(_,c)=>pcm.getChannelData(c));
}

// Index from movie zero. Partial edge windows use only present samples.
// Null means absent. A measured zero has a level of negative infinity.
function trackWindows(samples,first,count,delay,hz) {
    const min=[],max=[],peak=[],rms=[];
    for (let i=0;i*hz/10<delay+count;i++) {
        const from=Math.max(0,i*hz/10-delay), to=Math.min(count,(i+1)*hz/10-delay);
        if (to<=from) {
            min.push(null);max.push(null);peak.push(null);rms.push(null);
            continue;
        }
        let low=Infinity,high=-Infinity,power=0;
        for (let j=first+from;j<first+to;j++) {
            const x=samples[j];
            low=Math.min(low,x);high=Math.max(high,x);power+=x*x;
        }
        requireAudio(Number.isFinite(power));
        min.push(low);max.push(high);
        peak.push(db(Math.max(-low,high)));rms.push(db(Math.sqrt(power/(to-from))));
    }
    return {min,max,peak,rms};
}

// Keep 10 ms extrema for the waveform without retaining raw audio or
// allocating the leading empty part of each track. A partial last bin is
// based solely on real samples. The 100 ms meter remains independent.
function trackEnvelope(samples,first,count,delay,hz) {
    const offset=Math.floor(100*delay/hz);
    const length=Math.ceil((delay+count)*100/hz)-offset;
    const min=new Float32Array(length),max=new Float32Array(length);
    for (let i=0;i<length;i++) {
        const from=Math.max(0,Math.ceil((i+offset)*hz/100)-delay);
        const to=Math.min(count,Math.ceil((i+offset+1)*hz/100)-delay);
        let lo=Infinity,hi=-Infinity;
        for (let j=first+from;j<first+to;j++) {
            lo=Math.min(lo,samples[j]);hi=Math.max(hi,samples[j]);
        }
        min[i]=lo;max[i]=hi;
    }
    return {offset,stepUs:10000,min,max};
}

export async function trackLevels(file,signal,trackBitrates) {
    signal?.throwIfAborted();
    const tables=[],levels=[];
    const rows=await trackBitrates(file,signal,false,false,t=>tables.push(t));
    if (!rows.length) return [];
    // Process one stream at a time. Cap aggregate payload and decoded
    // sample work separately, including the padding in final packets.
    let budget=16*1024*1024,remaining=8*1024*1024;
    for (const {row,entry,hz,ticks,table,times,chunks,getEdit,mvhd,fixed,count,sizes} of tables) {
        signal?.throwIfAborted();
        try {
            const {codec,track}=row, version=entry.getUint16(8);
            const pcm=codec==='sowt' || codec==='twos', aac=codec==='mp4a';
            requireAudio((pcm || aac || codec==='alac') && version<=1 && hz>=8000 && hz<=48000 && !(hz%10) &&
                entry.getUint32(24)===hz*65536 && !table.some(b=>b.type==='ctts') &&
                row.bytes<=budget && chunks.length<=8192);
            const edit=getEdit(), movieHz=mvhd.getUint32(mvhd.getUint8(0)?20:12);
            requireAudio(edit!==null);
            // The supported edit has one continuous, full-speed run and
            // optionally one empty lead. Never round cuts to fit the PCM.
            const delay=edit?edit.start*hz/movieHz:0, first=edit?.media??0;
            const length=edit?edit.duration*hz/movieHz:ticks;
            requireAudio(Number.isSafeInteger(delay) && Number.isSafeInteger(length) &&
                delay<=hz*300 && first+length<=ticks && length>0);
            const width=pcm?1:aac?1024:4096;
            for (let p=8;p<times.byteLength;p+=8) {
                const delta=times.getUint32(p+4);
                requireAudio(delta===width || (p+8===times.byteLength && delta<width && times.getUint32(p)===1));
            }
            let channels=entry.getUint16(16), description;
            if (pcm) {
                requireAudio(entry.getUint16(18)===16 && fixed===channels*2 && !version &&
                    entry.byteLength===28 && !entry.getUint32(20));
            } else {
                const at=version?44:28, wave=audioChild(entry,at,0x77617665);
                const tag=aac?0x65736473:0x616c6163; // esds or alac
                if (wave) requireAudio(!audioChild(entry,at,tag));
                const config=audioChild(wave??entry,wave?0:at,tag);
                if (aac) {
                    ({channels,description}=aacDescription(config,hz));
                } else {
                    requireAudio(config.byteLength===28 && !config.getUint32(0) && config.getUint32(4)===4096 &&
                        !config.getUint8(8) && config.getUint8(9)===16 && config.getUint8(13)===channels &&
                        config.getUint32(24)===hz);
                    description=config;
                }
            }
            const work=count*width*channels;
            requireAudio((channels===1 || channels===2) && work<=remaining && work<=4*1024*1024);
            budget-=row.bytes;remaining-=work;
            const packets=pcm?null:Array.from({length:count},(_,i)=>fixed||sizes.getUint32(12+4*i));
            if (packets) requireAudio(packets.every(n=>n<=65536));
            const payload=new Blob(chunks.map(({start,end})=>file.slice(start,end)));
            requireAudio(payload.size===row.bytes);
            const bytes=new Uint8Array(await payload.arrayBuffer());
            signal?.throwIfAborted();
            let planes;
            if (pcm) {
                const view=new DataView(bytes.buffer);
                planes=Array.from({length:channels},(_,c)=>{
                    const samples=new Float32Array(ticks);
                    for (let i=0;i<ticks;i++) samples[i]=view.getInt16(i*fixed+2*c,codec==='sowt')/32768;
                    return samples;
                });
            } else if (aac) planes=await decodeLC(bytes,packets,description,hz,channels,signal);
            else planes=await decodeLossless(bytes,packets,description,hz,channels,ticks);
            signal?.throwIfAborted();
            levels.push({track,startUs:Math.round(delay*1e6/hz),endUs:Math.round((delay+length)*1e6/hz),
                stepUs:100000,channels:planes.map(samples=>trackWindows(samples,first,length,delay,hz)),
                envelopes:planes.map(samples=>trackEnvelope(samples,first,length,delay,hz))});
        } catch {
            // A missing decoder or unsupported track must not hide other
            // isolated streams. Cancellation discards all accumulated rows.
            signal?.throwIfAborted();
        }
    }
    return levels;
}
