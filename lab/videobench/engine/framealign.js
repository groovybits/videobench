// SPDX-License-Identifier: LGPL-2.1-or-later
// VideoBench · Ensomnia Labs. See NOTICE.txt for sources and linking instructions.
export const MAX_FRAMES = 300;
const PIXELS = 32 * 32;
const FRAME_BYTES = 3 * PIXELS;

// Both sides use the same canvas colour space and scaling. This conversion
// approximates the CLI's gray + limited-range Cb and Cr planes. The browser
// decode and scaling are not guaranteed to be numerically identical to FFmpeg.
export function thumbnail(input) {
    const p = input?.data ?? input;
    if (!(p instanceof Uint8ClampedArray || p instanceof Uint8Array) ||
        p.length !== 4 * PIXELS || (input?.data && (input.width !== 32 || input.height !== 32))) {
        throw new TypeError("Expected 32 × 32 RGBA pixels.");
    }
    const out = new Uint8Array(FRAME_BYTES);
    for (let i = 0; i < PIXELS; i++) {
        const r = p[4 * i], g = p[4 * i + 1], b = p[4 * i + 2];
        const y = 0.299 * r + 0.587 * g + 0.114 * b;
        out[i] = Math.round(y);
        out[PIXELS + i] = Math.round(128 + (b - y) * 112 / (255 * 0.886));
        out[2 * PIXELS + i] = Math.round(128 + (r - y) * 112 / (255 * 0.701));
    }
    return out;
}

function cancelled() {
    return new DOMException("Comparison cancelled.", "AbortError");
}

// Keep files, names and full-resolution pixels out of the matcher. Only packed
// thumbnails and microsecond clocks cross the disposable worker boundary.
export async function align(reference, candidate, { signal } = {}) {
    if (signal?.aborted) throw cancelled();
    for (const side of [reference, candidate]) {
        if (!Array.isArray(side) || side.length < 1 || side.length > MAX_FRAMES) {
            throw new RangeError("Each clip must have 1 to 300 samples.");
        }
    }
    const n = reference.length + candidate.length;
    const pixels = new Uint8Array(n * FRAME_BYTES);
    const clocks = new Uint32Array(n);
    let position = 0;
    for (const side of [reference, candidate]) {
        for (const item of side) {
            if (!(item?.thumbnail instanceof Uint8Array) || item.thumbnail.length !== FRAME_BYTES) {
                throw new TypeError("A frame thumbnail is missing or incomplete.");
            }
            if (!Number.isSafeInteger(item.timeUs) || item.timeUs < 0 || item.timeUs > 60_000_000) {
                throw new RangeError("A sample timestamp is outside the supported window.");
            }
            pixels.set(item.thumbnail, position * FRAME_BYTES);
            clocks[position++] = item.timeUs;
        }
    }
    return new Promise((resolve, reject) => {
        const worker = new Worker(new URL("./worker.js", import.meta.url), {type: "module"});
        const finish = (settle, value) => {
            clearTimeout(timer);
            signal?.removeEventListener("abort", abort);
            worker.terminate();
            settle(value);
        };
        const abort = () => finish(reject, cancelled());
        const timer = setTimeout(() => finish(reject, new Error("Comparison timed out. Try a shorter clip.")), 12000);
        const fail = () => finish(reject, new Error("FrameAlign could not run. Try a shorter sample or a browser with WebAssembly enabled."));
        worker.onerror = worker.onmessageerror = fail;
        worker.onmessage = ({data}) => {
            if (!Array.isArray(data)) return fail();
            finish(resolve, data);
        };
        signal?.addEventListener("abort", abort, {once: true});
        try {
            worker.postMessage({na: reference.length, nb: candidate.length, pixels, clocks},
                               [pixels.buffer, clocks.buffer]);
        } catch (err) {
            finish(reject, err);
        }
    });
}
