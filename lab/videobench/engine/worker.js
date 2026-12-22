// SPDX-License-Identifier: LGPL-2.1-or-later
// One worker per comparison. Fetch the same-origin module once without
// cookies. No state is shared across comparisons.
let engine;

async function loadEngine() {
    const response = await fetch(new URL("./framealign.wasm", import.meta.url), {
        mode: "same-origin", credentials: "omit", redirect: "error", referrerPolicy: "no-referrer", cache: "no-cache"
    });
    if (!response.ok) throw new Error("Unable to load FrameAlign.");
    // Some static hosts serve .wasm as application/octet-stream.
    const bytes = await response.arrayBuffer();
    if (bytes.byteLength > 1024 * 1024) throw new RangeError("Unexpected module size.");
    const {instance} = await WebAssembly.instantiate(bytes, {});
    return instance.exports;
}

async function run({na, nb, pixels, clocks}) {
    const valid = n => Number.isInteger(n) && n >= 1 && n <= 300;
    if (!valid(na) || !valid(nb) ||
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
    const count = e.match_frames(na, nb);
    if (count < 0 || count > Math.min(na, nb)) throw new RangeError("Invalid result count.");
    const ptr = e.pair_buffer();
    const map = new Uint32Array(e.memory.buffer, ptr, count * 6);
    const pairs = [];
    for (let i = 0; i < count; i++) {
        const [reference, candidate, distance, leftStep, rightStep, run] = map.subarray(i * 6, i * 6 + 6);
        if (reference >= na || candidate >= nb || distance > 64 ||
            (i && (reference <= pairs[i - 1].reference || candidate <= pairs[i - 1].candidate))) {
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
