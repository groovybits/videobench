// Local H.264 export for short, trusted, unfragmented AVC controls. No URL,
// canvas, server, or audio path. Keep the source clock even when frames vary.
import {readTrack} from './engine/avc-clock.js?v=beta10';

const MiB = 1024 * 1024;
const cap = 64 * MiB;
function check(ok, message) {
    if (!ok) throw new RangeError(message);
}

// readTrack validates offsets, edits, sample order and zero origin. The
// original media timescale and last sample duration aren't in its public API.
// Read only metadata, then cross-check both clocks before starting WebCodecs.
const badClock = 'Use an untrimmed AVC MP4 with one continuous video track.';
function header(view, offset, limit) {
    const size = view.getUint32(offset);
    const prefix = size === 1 ? 16 : 8;
    const length = size === 1 ? Number(view.getBigUint64(offset + 8)) : size;
    check(length >= prefix && length <= limit - offset, badClock);
    const type = String.fromCharCode(...new Uint8Array(view.buffer, view.byteOffset + offset + 4, 4));
    return {type, start:offset + prefix, end:offset + length};
}
function boxes(view, name, start = 0) {
    const matches = [];
    for (let i = start, n = 0; i < view.byteLength; n++) {
        check(n < 512, badClock);
        const box = header(view, i, view.byteLength);
        if (box.type === name) matches.push(new DataView(view.buffer, view.byteOffset + box.start, box.end - box.start));
        i = box.end;
    }
    return matches;
}
async function videoInfo(file, signal) {
    const read = async (from, to) => {
        signal?.throwIfAborted();
        const bytes = await file.slice(from, to).arrayBuffer();
        signal?.throwIfAborted();
        return new DataView(bytes);
    };
    let moov;
    for (let i = 0, n = 0; i < file.size; n++) {
        check(n < 96, badClock);
        const box = header(await read(i, i + 16), 0, file.size - i);
        if (box.type === 'moov') {
            check(box.end - box.start <= 8 * MiB, badClock);
            moov = await read(i + box.start, i + box.end);
            break;
        }
        i += box.end;
    }
    const media = boxes(moov, 'trak').map(t => boxes(t, 'mdia')[0])
        .find(m => boxes(m, 'hdlr')[0].getUint32(8) === 0x76696465);
    const mdhd = boxes(media, 'mdhd')[0];
    const table = boxes(boxes(media, 'minf')[0], 'stbl')[0];
    const entry = boxes(boxes(table, 'stsd')[0], 'avc1', 8)[0];
    const pasp = boxes(entry, 'pasp', 78);
    check(!boxes(entry, 'clap', 78).length && pasp.length <= 1 &&
        (!pasp.length || pasp[0].getUint32(0) === pasp[0].getUint32(4)), 'Choose square pixels without cropping.');
    const tags = boxes(entry, 'colr', 78);
    let range709 = null;
    if (tags.length) {
        const c = tags[0], type = c.getUint32(0);
        check(tags.length === 1 && (type === 0x6e636c78 || type === 0x6e636c63) &&
            [1,2,5,6].includes(c.getUint16(4)) && [1,2,6,13].includes(c.getUint16(6)) &&
            [1,2,5,6].includes(c.getUint16(8)), 'Quick encode supports SDR video only.');
        if (type === 0x6e636c78 && [4,6,8].every(i => c.getUint16(i) === 1))
            range709 = Boolean(c.getUint8(10) & 128);
    }

    return {mdhd, table, entry, range709, untagged:!tags.length};
}

// Inspect frame_mbs_only_flag in each AVC SPS. Decoder output alone cannot
// distinguish progressive video from automatically deinterlaced fields.
function checkProgressive(sps) {
    const message = 'Cannot verify progressive H.264 for VMAF.';
    check((sps[0] & 0x9f) === 7, message);
    const bytes = [];
    for (let i = 1; i < sps.length; i++) {
        if (sps[i] === 3 && sps[i-1] === 0 && sps[i-2] === 0) continue;
        bytes.push(sps[i]);
    }
    let pos = 0;
    function read(n = 1) {
        check(pos + n <= bytes.length * 8, message);
        let value = 0;
        while (n-- > 0) {
            value = value * 2 + ((bytes[pos >> 3] >>> (7 - (pos & 7))) & 1);
            pos++;
        }
        return value;
    }
    function ue() {
        let n = 0;
        while (!read()) check(++n <= 31, message);
        return 2 ** n - 1 + read(n);
    }
    const profile = read(8);
    check([66,77,88,100].includes(profile), message);
    read(16); ue(); // constraints, level, SPS id
    if (profile === 100) {
        check(ue() === 1 && ue() === 0 && ue() === 0, 'VMAF needs 8-bit 4:2:0 video.');
        read(); // qpprime_y_zero_transform_bypass_flag
        if (read()) for (let i = 0; i < 8; i++) {
            if (!read()) continue;
            let next = 8;
            for (let j = 0; next && j < (i < 6 ? 16 : 64); j++) {
                const code = ue();
                const delta = code % 2 ? (code + 1) / 2 : -code / 2;
                next = (next + delta + 256) & 255;
            }
        }
    }
    ue(); // log2_max_frame_num_minus4
    const poc = ue();
    check(poc <= 2, message);
    if (poc === 0) ue();
    if (poc === 1) {
        read(); ue(); ue();
        const count = ue();
        check(count <= 255, message);
        for (let i = 0; i < count; i++) ue();
    }
    ue(); read(); ue(); ue(); // reference count, gaps flag, size in macroblocks
    check(read(), 'Deinterlace this video before measuring VMAF.');
    read(); // direct_8x8_inference_flag
    if (read()) { ue(); ue(); ue(); ue(); } // cropping
    if (!read()) return; // No VUI. Verify the container or a declared fallback.
    if (read()) {
        const sar=read(8);
        check(sar===0 || sar===1 || (sar===255 && read(16)===read(16)), 'Choose square-pixel AVC for browser VMAF.');
    }
    if (read()) read(); // overscan
    if (read()) {
        read(3);
        check(!read(), 'VMAF needs limited-range video.');
        if (read()) check([read(8),read(8),read(8)].every(v => v === 1 || v === 2),
            'The AVC color description conflicts with BT.709.');
    }
}

// Call after readTrack on the same File. Check the authored MP4 color tag,
// not a default inferred by the browser for an untagged source.
export async function checkScoringFile(file, track, assume709=false) {
    const {entry,range709,untagged} = await videoInfo(file);
    if (untagged) check(assume709, 'Missing color tags. Confirm limited BT.709 SDR only if you know the source, then retry.');
    else check(range709 === false, 'VMAF needs limited-range BT.709 SDR. Check the MP4 color tag.');
    const fields = boxes(entry, 'fiel', 78);
    check(fields.every(f => f.getUint8(0) === 1), 'Deinterlace this video before measuring VMAF.');
    const avcc = track.config.description;
    const count = avcc[5] & 31;
    check(count, 'Missing AVC sequence header for VMAF.');
    let pos = 6;
    for (let i = 0; i < count; i++) {
        const length = avcc[pos] * 256 + avcc[pos + 1];
        pos += 2;
        check(length && pos + length <= avcc.length, 'Invalid AVC sequence header for VMAF.');
        checkProgressive(avcc.subarray(pos,pos + length));
        pos += length;
    }
    return untagged;
}

async function videoClock(file, rows, signal) {
    const {mdhd,table,range709} = await videoInfo(file, signal);
    const wide = mdhd.getUint8(0) === 1;
    const hz = mdhd.getUint32(wide ? 20 : 12);
    const ticks = wide ? Number(mdhd.getBigUint64(24)) : mdhd.getUint32(16);
    check(hz && ticks > 0 && ticks < 0xffffffff, badClock);
    check(ticks <= hz * 120, 'Choose a clip of 120 seconds or less.');
    const stts = boxes(table, 'stts')[0];
    let span = 0;
    for (let i = 8; i < stts.byteLength; i += 8) span += stts.getUint32(i) * stts.getUint32(i + 4);
    check(span === ticks, badClock);

    // B pictures can be presented out of decode order. Derive each output
    // interval from adjacent presentation times, including any actual gap.
    const order = [...rows].sort((a,b) => a.us - b.us);
    const base = order[0].pts;
    const deltas = order.map((row,i) => {
        const next = order[i + 1]?.pts ?? base + ticks;
        check(next > row.pts && Math.round((row.pts - base) * 1e6 / hz) === row.us, badClock);
        return next - row.pts;
    });
    return {hz, ticks, order, deltas, range709};
}

// One video track, one chunk, no edit list. Output is in presentation order,
// so the stts table alone represents the exact clock. Leave large sample
// buffers separate for the File constructor rather than flattening them.
function mux({width,height,bitrate}, {hz,ticks,deltas,range709}, description, samples, keys, size) {
    const zero = n => new Uint8Array(n);
    const text = s => new TextEncoder().encode(s);
    function join(...parts) {
        const result = zero(parts.reduce((n,p) => n + p.length, 0));
        let offset = 0;
        for (const part of parts) { result.set(part, offset); offset += part.length; }
        return result;
    }
    const u16 = n => Uint8Array.of(n >>> 8, n);
    const words = (...nums) => {
        const bytes = zero(nums.length * 4), view = new DataView(bytes.buffer);
        nums.forEach((n,i) => view.setUint32(i * 4, n));
        return bytes;
    };
    const box = (type,...parts) => join(words(8 + parts.reduce((n,p) => n + p.length, 0)), text(type), ...parts);
    const full = (type,flags,...parts) => box(type, words(flags), ...parts);
    const ftyp = box('ftyp', text('isom'), words(512), text('isomiso2avc1mp41'));
    const identity = words(65536,0,0,0,65536,0,0,0,0x40000000);
    const mvhd = full('mvhd', 0, words(0,0,hz,ticks,65536), u16(256), zero(10), identity, zero(24), words(2));
    const tkhd = full('tkhd', 7, words(0,0,1,0,ticks), zero(16), identity, words(width << 16,height << 16));
    const mdhd = full('mdhd', 0, words(0,0,hz,ticks), u16(0x55c4), zero(2));
    const handler = full('hdlr', 0, zero(4), text('vide'), zero(12), text('Video'), zero(1));
    const dinf = box('dinf', full('dref', 0, words(1), full('url ',1)));
    const colr = range709 === null ? zero(0) :
        box('colr', text('nclx'), u16(1), u16(1), u16(1), Uint8Array.of(range709 ? 128 : 0));
    const avc = box('avc1', zero(6), u16(1), zero(16), u16(width), u16(height), words(72 << 16,72 << 16,0),
        u16(1), zero(32), u16(24), u16(0xffff), box('avcC', description), colr);
    const runs = [];
    for (const delta of deltas) {
        if (runs.at(-1) === delta) runs[runs.length - 2]++;
        else runs.push(1, delta);
    }
    const stbl = box('stbl', full('stsd',0,words(1),avc), full('stts',0,words(runs.length / 2,...runs)),
        full('stss',0,words(keys.length,...keys)), full('stsc',0,words(1,1,samples.length,1)),
        full('stsz',0,words(0,samples.length,...samples.map(x => x.length))), full('stco',0,words(1,ftyp.length + 8)));
    const minf = box('minf', full('vmhd',1,zero(8)), dinf, stbl);
    const moov = box('moov', mvhd, box('trak', tkhd, box('mdia', mdhd, handler, minf)));
    check(ftyp.length + 8 + size + moov.length <= cap, 'Output exceeds 64 MiB. Try a lower bitrate or shorter clip.');
    return new File([ftyp, words(8 + size), text('mdat'), ...samples, moov],
        'GroovyVideoBench-' + width + 'x' + height + '-' + bitrate / 1000 + 'k.mp4', {type:'video/mp4'});
}

function dimensions(w,h) {
    return [w,h].every(n => Number.isInteger(n) && n >= 16 && n <= 1920 && !(n % 2)) && w * h <= 2073600;
}

function verifyColor(color, range709) {
    if (!color) return;
    check([null,undefined,'bt709','bt470bg','smpte170m'].includes(color.primaries) &&
        [null,undefined,'bt709','smpte170m','iec61966-2-1'].includes(color.transfer) &&
        [null,undefined,'bt709','bt470bg','smpte170m'].includes(color.matrix), 'Quick encode supports SDR video only.');
    if (range709 !== null) check([color.primaries, color.transfer, color.matrix].every(c => c == null || c === 'bt709') &&
        (color.fullRange == null || color.fullRange === range709), 'The codec changed the color tags or range.');
}

// One operation is pending at a time. Wake it on a user cancellation, codec
// error or stalled pipeline. Never return partial output on any of these.
export async function encodeBrowser(file, {kbps,width,height}, signal, onProgress = () => {}, onStage = () => {}) {
    signal?.throwIfAborted();
    check(globalThis.isSecureContext && globalThis.VideoEncoder && globalThis.VideoDecoder && globalThis.EncodedVideoChunk,
        'This browser needs WebCodecs H.264 decoding and encoding in a secure context.');
    check(file instanceof File && file.size > 0 && file.size <= 256 * MiB, 'Choose a local AVC MP4 file up to 256 MiB.');
    check(Number.isInteger(kbps) && kbps >= 1 && kbps <= 20000, 'Choose a whole bitrate from 1 to 20,000 kb/s.');
    const controller = new AbortController();
    const stop = error => controller.abort(error);
    const aborted = () => stop(signal.reason);
    signal?.addEventListener('abort', aborted, {once:true});
    const job = controller.signal;
    let timer, wake, decoder, encoder;
    function heartbeat() {
        clearTimeout(timer);
        timer = setTimeout(() => stop(Error('The browser codec stopped responding. Try a shorter clip.')), 20000);
        wake?.();
    }
    async function wait(operation) {
        job.throwIfAborted();
        let cancel;
        try {
            const value = await new Promise((resolve,reject) => {
                cancel = () => reject(job.reason);
                job.addEventListener('abort', cancel, {once:true});
                Promise.resolve(operation()).then(resolve,reject);
            });
            job.throwIfAborted();
            return value;
        } finally { job.removeEventListener('abort', cancel); }
    }

    heartbeat();
    try {
        let track;
        try { track = await readTrack(file, job); }
        catch (error) {
            job.throwIfAborted();
            throw new RangeError('Use a non-fragmented H.264 MP4 up to 1080p. Unsupported input (' + error.message + ').');
        }
        const {rows, config, turn} = track;
        const {codedWidth:w, codedHeight:h} = config;
        check(!turn && dimensions(w,h) && [66,77,88,100].includes(config.description[1]),
            'Choose an unrotated 8-bit AVC MP4 with even dimensions up to 1080p.');
        if (width == null && height == null) { width = w; height = h; }
        check(dimensions(width,height), 'Enter two even dimensions from 16 to 1920, up to 2,073,600 pixels.');
        check(rows.length <= 3600, 'Choose a clip with at most 3,600 frames.');
        onStage('timing');
        const clock = await wait(() => videoClock(file,rows,job));
        const {order, deltas, hz, range709} = clock;
        const median = [...deltas].sort((a,b) => a-b)[Math.floor(rows.length / 2)];
        // This nominal rate is just a compressor hint. The muxer uses every
        // original frame interval, even when they vary.
        onStage('preparing');
        const settings = {codec:'avc1.42002a', width, height, bitrate:kbps * 1000,
            framerate:Math.max(1, Math.min(60, hz / median)), avc:{format:'avc'}, latencyMode:'quality'};
        check((await wait(() => VideoDecoder.isConfigSupported(config))).supported,
            'This browser cannot decode the selected H.264 clip.');
        check((await wait(() => VideoEncoder.isConfigSupported(settings))).supported,
            'This browser cannot encode H.264 with those settings.');
        const samples = [], keys = [];
        let description, size = 0, decoded = 0, lastKey = -Infinity, color;
        onProgress(0, rows.length);
        job.throwIfAborted();
        encoder = new VideoEncoder({
            error:stop,
            output(chunk, metadata) {
                if (job.aborted) return;
                try {
                    const index = samples.length;
                    check(chunk.timestamp === order[index]?.us && (index || chunk.type === 'key'),
                        'The browser encoder dropped or reordered a frame. No file was saved.');
                    const cfg = metadata?.decoderConfig;
                    if (cfg) {
                        verifyColor(cfg.colorSpace, range709);
                        const bytes = new Uint8Array(cfg.description);
                        check(bytes.length >= 7 && bytes.length <= 65536 && bytes[0] === 1 &&
                            (!description || (description.length === bytes.length && bytes.every((b,i) => b === description[i]))),
                            'The encoder changed the AVC configuration.');
                        description = bytes;
                    }
                    check(description, 'The encoder did not provide AVC headers.');
                    size += chunk.byteLength;
                    check(chunk.byteLength > 0 && chunk.byteLength <= 4 * MiB && size <= cap,
                        'The encode is too large. Try a lower bitrate or shorter clip.');
                    const data = new Uint8Array(chunk.byteLength);
                    chunk.copyTo(data);
                    samples.push(data);
                    if (chunk.type === 'key') keys.push(samples.length);
                    heartbeat();
                    if (samples.length < rows.length) onProgress(samples.length, rows.length);
                } catch (error) { stop(error); }
            }
        });
        encoder.ondequeue = () => wake?.();
        encoder.configure(settings);
        decoder = new VideoDecoder({
            error:stop,
            output(frame) {
                try {
                    if (job.aborted) return;
                    check(frame.timestamp === order[decoded]?.us && frame.displayWidth === w && frame.displayHeight === h &&
                        frame.visibleRect?.width === w && frame.visibleRect.height === h &&
                        frame.codedWidth <= Math.ceil(w / 16) * 16 && frame.codedHeight <= Math.ceil(h / 16) * 16,
                        'The decoded dimensions or timestamps changed.');
                    verifyColor(frame.colorSpace, range709);
                    const tag = JSON.stringify(frame.colorSpace);
                    check(!decoded || color === tag, 'The source color format changed mid-clip.');
                    color = tag;
                    const keyFrame = frame.timestamp - lastKey >= 2000000;
                    if (keyFrame) lastKey = frame.timestamp;
                    encoder.encode(frame, {keyFrame});
                    decoded++;
                    heartbeat();
                } catch (error) { stop(error); }
                finally { frame.close(); }
            }
        });
        decoder.configure(config);
        for (let i = 0; i < rows.length; i++) {
            // Bound both decoder lookahead for B pictures and encoder backlog.
            while (i - decoded >= 24 || encoder.encodeQueueSize >= 6 || decoded - samples.length >= 48) {
                try { await wait(() => new Promise(resolve => { wake = resolve; })); }
                finally { wake = undefined; }
            }
            const {offset, size, us, key} = rows[i];
            const data = await wait(() => file.slice(offset, offset + size).arrayBuffer());
            check(data.byteLength === size, 'The source file changed. Please reopen it.');
            decoder.decode(new EncodedVideoChunk({timestamp:us, type:key ? 'key' : 'delta', data}));
        }
        await wait(() => decoder.flush());
        check(decoded === rows.length, 'The decoder missed a frame.');
        await wait(() => encoder.flush());
        check(samples.length === rows.length, 'The encoder missed a frame.');
        onStage('checking');
        const output = mux(settings, clock, description, samples, keys, size);
        const verify = await readTrack(output, job);
        check(verify.rows.length === order.length && verify.rows.every((r,i) => r.us === order[i].us) &&
            verify.config.codedWidth === width && verify.config.codedHeight === height, 'MP4 verification failed.');
        onProgress(rows.length, rows.length);
        job.throwIfAborted();
        return output;
    } finally {
        clearTimeout(timer);
        signal?.removeEventListener('abort', aborted);
        if (decoder && decoder.state !== 'closed') decoder.close();
        if (encoder && encoder.state !== 'closed') encoder.close();
    }
}
