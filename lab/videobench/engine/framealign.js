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

// Activity is a display signal only. Port of the bundled FrameAlign mean64.rs
// for independent previews, including decks that never invoke the match worker.
// The DCT is separable. Round coefficients and their mean exactly at Rust's
// f32 boundaries. Only constant basis weights survive a call.
const BASIS = Float64Array.from({length: 8 * 32}, (_, i) => {
    const k = i >> 5;
    return Math.sqrt((k ? 2 : 1) / 32) * Math.cos(Math.PI * ((i % 32) + 0.5) * k / 32);
});

function mean64(luma, rows, band) {
    for (let y = 0; y < 32; y++) {
        for (let u = 0; u < 8; u++) {
            const baseline = u ? luma[y * 32] : 0;
            let sum = 0;
            for (let x = 0; x < 32; x++) sum += (luma[y * 32 + x] - baseline) * BASIS[u * 32 + x];
            rows[y * 8 + u] = sum;
        }
    }
    let total = 0, energy = 0;
    // The zeroed DC coefficient still takes part in the mean and bit count.
    for (let i = 1; i < 64; i++) {
        const u = i % 8, v = i >> 3;
        const baseline = v ? rows[u] : 0;
        let sum = 0;
        for (let y = 0; y < 32; y++) sum += (rows[y * 8 + u] - baseline) * BASIS[v * 32 + y];
        band[i] = sum;
        total += band[i];
        energy += band[i] * band[i];
    }
    if (energy < 4 * PIXELS) return null;
    const mean = Math.fround(total / 64);
    let high = 0, low = 0;
    // Frequency row zero occupies the high byte. Pack in 32-bit chunks.
    for (let i = 0; i < 32; i++) {
        const mask = 1 << ((3 - (i >> 3)) * 8 + i % 8);
        if (band[i] > mean) high |= mask;
        if (band[i + 32] > mean) low |= mask;
    }
    return (BigInt(high >>> 0) << 32n) | BigInt(low >>> 0);
}

// Exact box integration over a 96 × 96 grid, including fractional edges.
// Integrate thousandths of RGB-derived gray in units of 1/96 source pixel.
// The 32 × 32 whole-picture view can then sum 3 × 3 cells before rounding.
function activityGrid(data, width, height) {
    const grid = new Float64Array(96 * 96);
    const prefix = new Float64Array(width + 1);
    const line = new Float64Array(96);
    for (let y = 0; y < height; y++) {
        for (let x = 0, j = y * width * 4; x < width; x++, j += 4) {
            prefix[x + 1] = prefix[x] + 299 * data[j] + 587 * data[j + 1] + 114 * data[j + 2];
        }
        let previous = 0;
        for (let i = 1; i <= 96; i++) {
            const edge = i * width;
            const x = Math.floor((edge - 1) / 96);
            const integral = 96 * prefix[x] + (edge - 96 * x) * (prefix[x + 1] - prefix[x]);
            line[i - 1] = integral - previous;
            previous = integral;
        }
        for (let top = y * 96; top < (y + 1) * 96;) {
            const row = Math.floor(top / height);
            const bottom = Math.min((row + 1) * height, (y + 1) * 96);
            for (let i = 0; i < 96; i++) grid[96 * row + i] += (bottom - top) * line[i];
            top = bottom;
        }
    }
    return grid;
}

// Return [whole, top-left, top-center, ..., bottom-right]. A null entry
// has too little contrast for a reliable comparison with the next picture.
export function activityHashes(image) {
    const {width, height, data} = image ?? {};
    if (!Number.isInteger(width) || !Number.isInteger(height) ||
        width < 1 || height < 1 || width > 4096 || height > 4096 || width * height > 320 * 180 ||
        !(data instanceof Uint8ClampedArray || data instanceof Uint8Array) ||
        data.length !== width * height * 4) {
        throw new TypeError("Expected a complete RGBA preview of at most 57,600 pixels.");
    }
    const grid = activityGrid(data, width, height);
    const area = width * height * 1000;
    const luma = new Uint8Array(PIXELS), rows = new Float64Array(32 * 8), band = new Float32Array(64);
    for (let y = 0; y < 32; y++) {
        for (let x = 0; x < 32; x++) {
            const i = 3 * (96 * y + x);
            const sum = grid[i] + grid[i + 1] + grid[i + 2] +
                        grid[i + 96] + grid[i + 97] + grid[i + 98] +
                        grid[i + 192] + grid[i + 193] + grid[i + 194];
            luma[32 * y + x] = Math.round(sum / (9 * area));
        }
    }
    const result = [mean64(luma, rows, band)];
    for (let region = 0; region < 9; region++) {
        const offset = 32 * (Math.floor(region / 3) * 96 + region % 3);
        for (let y = 0; y < 32; y++) {
            for (let x = 0; x < 32; x++) {
                luma[32 * y + x] = Math.round(grid[offset + 96 * y + x] / area);
            }
        }
        result.push(mean64(luma, rows, band));
    }
    return result;
}

function cancelled() {
    return new DOMException("Comparison cancelled.", "AbortError");
}

// Each comparison owns its worker and WASM memory. Await one window at a
// time, then close the session in finally, even if capture stops between calls.
const sessions = new WeakMap();

export function createSession() {
    const state = {worker: null, abort: null};
    const session = {
        close() {
            if (!sessions.delete(session)) return;
            state.abort?.();
            state.worker?.terminate();
            state.worker = null;
        }
    };
    sessions.set(session, state);
    return session;
}

// Keep files, names and full-resolution pixels out of the matcher. Only packed
// thumbnails and microsecond clocks cross the disposable worker boundary.
// rateMap is for unscored file review only. The slower clock may reuse a frame.
export async function align(reference, candidate, { signal, session, rateMap = false } = {}) {
    if (signal?.aborted) throw cancelled();
    if (typeof rateMap !== "boolean") throw new TypeError("Expected a boolean rateMap option.");
    const owner = session ?? createSession();
    const state = sessions.get(owner);
    if (!state) throw new Error("The comparison session is closed.");
    if (state.abort) throw new Error("A comparison window is already running.");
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
        const worker = state.worker ??= new Worker(new URL("./worker.js?v=studio0718", import.meta.url), {type: "module"});
        const finish = (settle, value) => {
            if (state.abort !== abort) return;
            state.abort = null;
            clearTimeout(timer);
            signal?.removeEventListener("abort", abort);
            worker.onerror = worker.onmessageerror = worker.onmessage = null;
            // Never reuse a failed worker. A late reply must not reach a new window.
            if (!session || settle === reject) owner.close();
            settle(value);
        };
        const abort = () => finish(reject, cancelled());
        state.abort = abort;
        const timer = setTimeout(() => finish(reject, new Error("Comparison timed out. Try a shorter clip.")), 12000);
        const fail = () => finish(reject, new Error("FrameAlign could not run. Try a shorter sample or a browser with WebAssembly enabled."));
        worker.onerror = worker.onmessageerror = fail;
        worker.onmessage = ({data}) => {
            if (!Array.isArray(data)) return fail();
            finish(resolve, data);
        };
        try {
            signal?.addEventListener("abort", abort, {once: true});
            worker.postMessage({na: reference.length, nb: candidate.length, pixels, clocks, rateMap},
                               [pixels.buffer, clocks.buffer]);
        } catch (err) {
            finish(reject, err);
        }
    });
}
