import { inspectPrefix } from './fragment-prefix.mjs';

// The caller obtains an immutable, committed Blob snapshot independently of the
// writer. A storage implementation that invalidates snapshots on writes must
// provide another snapshot mechanism; failures propagate and may be retried.
export async function previewPrefix(snapshot, { signal, destination } = {}) {
    if (!(snapshot instanceof Blob) || !signal || typeof signal.throwIfAborted !== 'function' ||
        !destination || typeof destination.createWritable !== 'function' || typeof destination.getFile !== 'function')
        throw new TypeError('A Blob snapshot, separate destination and AbortSignal are required');
    signal.throwIfAborted();
    if (snapshot.size > 64 * 1024 * 1024) throw new RangeError('Snapshot exceeds 64 MiB');
    const segments = [];
    let metadata = 0;
    async function read(start, end) {
        signal.throwIfAborted();
        const data = new Uint8Array(await snapshot.slice(start, end).arrayBuffer());
        signal.throwIfAborted();
        if (data.length !== end - start) throw Error('Snapshot changed');
        metadata += data.length;
        if (metadata > 8 * 1024 * 1024) throw new RangeError('Metadata exceeds 8 MiB');
        segments.push({ start, data });
        return data;
    }
    for (let pos = 0; pos < snapshot.size;) {
        const header = await read(pos, Math.min(pos + 16, snapshot.size));
        if (header.length < 8) break;
        const view = new DataView(header.buffer, header.byteOffset, header.byteLength);
        let size = view.getUint32(0), headerSize = 8;
        if (size === 1) {
            if (header.length < 16) break;
            const large = view.getBigUint64(8);
            if (large > BigInt(64 * 1024 * 1024)) throw Error('Unverified fragmented MP4');
            size = Number(large); headerSize = 16;
        }
        if (size < headerSize || size > 64 * 1024 * 1024) throw Error('Unverified fragmented MP4');
        const type = String.fromCharCode(...header.subarray(4, 8));
        if (size > snapshot.size - pos) break;
        if (type !== 'mdat') {
            if (size > 1024 * 1024) throw new RangeError('Metadata box exceeds 1 MiB');
            if (size > header.length) await read(pos + header.length, pos + size);
        }
        pos += size;
        if (segments.length > 16384) throw new RangeError('Too many boxes');
    }
    // Binary search avoids a linear scan over all preceding fragment headers.
    function byte(offset) {
        let lo = 0, hi = segments.length;
        while (lo < hi) { const mid = (lo + hi) >>> 1; if (segments[mid].start <= offset) lo = mid + 1; else hi = mid; }
        const part = segments[lo - 1];
        if (!part || offset - part.start >= part.data.length) throw Error('Missing metadata');
        return part.data[offset - part.start];
    }
    const u = p => (byte(p) * 0x1000000 + (byte(p + 1) << 16) + (byte(p + 2) << 8) + byte(p + 3)) >>> 0;
    const boundary = inspectPrefix(snapshot.size, byte, u, p => u(p) | 0,
        p => (BigInt(u(p)) << 32n) | BigInt(u(p + 4)));
    signal.throwIfAborted();
    // Destination must be a new, separate temporary file, never the recording.
    const output = await destination.createWritable();
    try {
        for (let pos = 0; pos < boundary; pos += 1024 * 1024) {
            signal.throwIfAborted();
            const end = Math.min(pos + 1024 * 1024, boundary);
            const chunk = await snapshot.slice(pos, end).arrayBuffer();
            signal.throwIfAborted();
            if (chunk.byteLength !== end - pos) throw Error('Snapshot changed');
            await output.write(chunk);
        }
        signal.throwIfAborted();
        await output.close();
    } catch (error) {
        await output.abort().catch(() => {});
        throw error;
    }
    signal.throwIfAborted();
    return destination.getFile();
}
