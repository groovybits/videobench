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
