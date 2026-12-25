// SPDX-License-Identifier: LGPL-2.1-or-later
// One worker per comparison. Fetch the same-origin module once without
// cookies. No state is shared across comparisons.
let engine;

async function loadEngine() {
    const response = await fetch(new URL("./framealign.wasm?v=studio0718", import.meta.url), {
        mode: "same-origin", credentials: "omit", redirect: "error", referrerPolicy: "no-referrer", cache: "no-cache"
    });
    if (!response.ok) throw new Error("Unable to load FrameAlign.");
    // Some static hosts serve .wasm as application/octet-stream.
    const bytes = await response.arrayBuffer();
    if (bytes.byteLength > 1024 * 1024) throw new RangeError("Unexpected module size.");
    const {instance} = await WebAssembly.instantiate(bytes, {});
    return instance.exports;
}

// Use the sample clocks to validate the direction of reuse. Counts alone
// can be misleading when the clips start or end at different instants.
function period(times) {
    if (times.length < 4 || times.some((t, i) => i && t <= times[i - 1])) return 0;
    return Math.round((times[times.length - 1] - times[0]) / (times.length - 1));
}

async function run({na, nb, pixels, clocks, rateMap = false}) {
    const valid = n => Number.isInteger(n) && n >= 1 && n <= 300;
    if (!valid(na) || !valid(nb) || typeof rateMap !== "boolean" ||
        !(pixels instanceof Uint8Array) || pixels.length !== (na + nb) * 3072 ||
        !(clocks instanceof Uint32Array) || clocks.length !== na + nb) {
        throw new RangeError("Invalid thumbnail batch.");
    }
    const e = await (engine ??= loadEngine());
    // The first buffer access and the matcher can each grow linear memory.
    // Always obtain a fresh view after those calls.
    const framePtr = e.frame_buffer(), clockPtr = e.clock_buffer();
    new Uint8Array(e.memory.buffer, framePtr, pixels.length).set(pixels);
    new Uint32Array(e.memory.buffer, clockPtr, clocks.length).set(clocks);
    const count = rateMap ? e.match_rate_frames(na, nb) : e.match_frames(na, nb);
    const left = rateMap ? period(clocks.subarray(0, na)) : 0;
    const right = rateMap ? period(clocks.subarray(na)) : 0;
    const reuseLeft = right > 0 && left > right;
    const reuseRight = left > 0 && right > left;
    const limit = reuseLeft ? nb : reuseRight ? na : Math.min(na, nb);
    if (count < 0 || count > limit) throw new RangeError("Invalid result count.");
    const ptr = e.pair_buffer();
    const map = new Uint32Array(e.memory.buffer, ptr, count * 6);
    const pairs = [];
    for (let i = 0; i < count; i++) {
        const [reference, candidate, distance, leftStep, rightStep, run] = map.subarray(i * 6, i * 6 + 6);
        const previous = pairs[i - 1];
        if (reference >= na || candidate >= nb || distance > 64 ||
            (previous && (reference < previous.reference || candidate < previous.candidate ||
                (!reuseLeft && reference === previous.reference) ||
                (!reuseRight && candidate === previous.candidate)))) {
            throw new RangeError("Invalid pair.");
        }
        pairs.push({reference, candidate, distance, leftStep, rightStep, run});
    }
    return pairs;
}

self.onmessage = async event => {
    try {
        self.postMessage(await run(event.data));
    } catch {
        self.postMessage(null);
        self.close();
    }
};
