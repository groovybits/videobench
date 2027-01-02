// Checks a deliberately narrow, contiguous fMP4 dialect. The caller must supply
// the original consecutive bytes; this cannot detect bytes removed within mdat.
// It validates container structure and sample ranges, not codec decodability,
// random access, or integrity of the recorded sample bytes.
export function fragmentPrefix(bytes) {
    if (!(bytes instanceof Uint8Array)) throw Error('Unverified fragmented MP4');
    const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
    return inspectPrefix(bytes.length, p => bytes[p], p => view.getUint32(p),
        p => view.getInt32(p), p => view.getBigUint64(p));
}

// Read functions must expose the original bytes at every metadata offset accessed.
export function inspectPrefix(length, byte, u, int32, uint64) {
    const bad = () => { throw Error('Unverified fragmented MP4'); };
    if (length > 64 * 1024 * 1024) return bad();
    const type = p => String.fromCharCode(byte(p), byte(p + 1), byte(p + 2), byte(p + 3));
    function box(p, end, partial = false) {
        if (end - p < 8) return partial ? null : bad();
        let size = u(p), header = 8;
        if (size === 1) {
            if (end - p < 16) return partial ? null : bad();
            const n = uint64(p + 8);
            if (n > BigInt(64 * 1024 * 1024)) return bad();
            size = Number(n); header = 16;
        }
        if (size < header || size > 64 * 1024 * 1024) return bad();
        if (size > end - p) return partial ? null : bad();
        return { type: type(p + 4), start: p, body: p + header, end: p + size };
    }
    function children(parent) {
        const out = [];
        for (let p = parent.body; p < parent.end;) {
            const b = box(p, parent.end); out.push(b); p = b.end;
            if (out.length > 16384) return bad();
        }
        return out;
    }
    function one(list, name) {
        const matches = list.filter(x => x.type === name);
        if (matches.length !== 1) return bad();
        return matches[0];
    }
    function need(b, p, n) { if (p < b.body || n > b.end - p) return bad(); }
    let pos = 0;
    const ftyp = box(pos, length); if (ftyp.type !== 'ftyp' || ftyp.end - ftyp.body < 8) return bad();
    pos = ftyp.end;
    const moov = box(pos, length); if (moov.type !== 'moov') return bad();
    pos = moov.end;
    const movie = children(moov), tracks = new Set();
    for (const trak of movie.filter(x => x.type === 'trak')) {
        const tkhd = one(children(trak), 'tkhd'); need(tkhd, tkhd.body, 4);
        const version = byte(tkhd.body); if (version > 1) return bad();
        const idAt = tkhd.body + (version ? 20 : 12); need(tkhd, idAt, 4);
        const id = u(idAt); if (!id || tracks.has(id)) return bad(); tracks.add(id);
    }
    if (!tracks.size || tracks.size > 32) return bad();
    const defaults = new Map();
    for (const trex of children(one(movie, 'mvex')).filter(x => x.type === 'trex')) {
        need(trex, trex.body, 24); const id = u(trex.body + 4);
        if (u(trex.body) !== 0 || !tracks.has(id) || defaults.has(id)) return bad();
        defaults.set(id, { duration: u(trex.body + 12), size: u(trex.body + 16) });
    }
    if (defaults.size !== tracks.size) return bad();
    let boundary = 0, sequence = null, fragments = 0;
    const clocks = new Map();
    while (pos < length) {
        // An unfinished tail is only accepted at the expected next box.
        if (length - pos >= 8 && type(pos + 4) !== 'moof') return bad();
        const moof = box(pos, length, true);
        if (!moof) break;
        if (moof.type !== 'moof' || moof.end - moof.start > 1024 * 1024) return bad();
        const parts = children(moof), mfhd = one(parts, 'mfhd');
        need(mfhd, mfhd.body, 8);
        if (mfhd.end - mfhd.body !== 8 || u(mfhd.body) !== 0) return bad();
        const seq = u(mfhd.body + 4);
        if (sequence === null ? seq !== 1 : (sequence === 0xffffffff || seq !== sequence + 1)) return bad();
        const trafs = parts.filter(x => x.type === 'traf');
        if (!trafs.length || parts.length !== trafs.length + 1) return bad();
        const spans = [], seen = new Set(), nextClocks = new Map(clocks);
        for (const traf of trafs) {
            const fields = children(traf), tfhd = one(fields, 'tfhd'), tfdt = one(fields, 'tfdt');
            need(tfhd, tfhd.body, 8); const flags = u(tfhd.body), id = u(tfhd.body + 4);
            if ((flags & ~0x02003a) || !(flags & 0x020000) || !defaults.has(id) || seen.has(id)) return bad();
            seen.add(id); let p = tfhd.body + 8;
            if (flags & 2) { need(tfhd, p, 4); p += 4; }
            let duration = defaults.get(id).duration, size = defaults.get(id).size;
            if (flags & 8) { need(tfhd, p, 4); duration = u(p); p += 4; }
            if (flags & 16) { need(tfhd, p, 4); size = u(p); p += 4; }
            if (flags & 32) { need(tfhd, p, 4); p += 4; }
            if (p !== tfhd.end) return bad();
            need(tfdt, tfdt.body, 8); const version = u(tfdt.body);
            if (version !== 0 && version !== 0x01000000) return bad();
            need(tfdt, tfdt.body + 4, version ? 8 : 4);
            if (tfdt.end !== tfdt.body + (version ? 12 : 8)) return bad();
            let clock = version ? uint64(tfdt.body + 4) : BigInt(u(tfdt.body + 4));
            // Chromium records at variable cadence. Its last nominal sample duration
            // may not predict the next fragment's actual start. For display only,
            // require increasing sample timestamps and leave any gap intact.
            if (clocks.has(id) && clocks.get(id) >= clock) return bad();
            let lastSample;
            const runs = fields.filter(x => x.type === 'trun');
            if (!runs.length || fields.length !== runs.length + 2) return bad();
            for (const run of runs) {
                need(run, run.body, 12); const layout = u(run.body), count = u(run.body + 4);
                if ((layout & ~0x01000f05) || !(layout & 1) || !count || count > 65536) return bad();
                let offset = int32(run.body + 8), q = run.body + 12;
                if (layout & 4) { need(run, q, 4); q += 4; }
                const start = offset;
                for (let i = 0; i < count; i++) {
                    let d = duration, s = size;
                    if (layout & 0x100) { need(run, q, 4); d = u(q); q += 4; }
                    if (layout & 0x200) { need(run, q, 4); s = u(q); q += 4; }
                    if (layout & 0x400) { need(run, q, 4); q += 4; }
                    if (layout & 0x800) { need(run, q, 4); q += 4; }
                    if (!d || !s || offset + s > 64 * 1024 * 1024) return bad();
                    lastSample = clock; offset += s; clock += BigInt(d);
                }
                if (q !== run.end) return bad();
                spans.push({ start, end: offset });
            }
            if (lastSample === undefined) return bad();
            nextClocks.set(id, lastSample);
        }
        if (!fragments && seen.size !== tracks.size) return bad();
        pos = moof.end;
        if (length - pos >= 8 && type(pos + 4) !== 'mdat') return bad();
        const mdat = box(pos, length, true);
        if (!mdat) break;
        if (mdat.type !== 'mdat') return bad();
        spans.sort((a, b) => a.start - b.start);
        let expected = mdat.body - moof.start;
        for (const span of spans) { if (span.start !== expected) return bad(); expected = span.end; }
        if (expected !== mdat.end - moof.start) return bad();
        clocks.clear(); for (const [id, clock] of nextClocks) clocks.set(id, clock);
        sequence = seq; boundary = mdat.end; pos = boundary;
        if (++fragments > 4096) return bad();
    }
    if (!boundary) return bad();
    return boundary;
}
