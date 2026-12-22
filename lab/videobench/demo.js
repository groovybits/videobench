// The bundled comparison is generated from the same public illustration as Labs.
// Deliberately remove A sample 10 and renumber B timestamps to close the gap.
export async function example(signal) {
    const art = new Image();
    art.src = new URL('../workshop-small.webp', import.meta.url).href;
    await art.decode();
    if (signal.aborted) throw signal.reason;
    const make = (w, h) => {
        const el = document.createElement('canvas');
        el.width = w;
        el.height = h;
        return el.getContext('2d', { alpha: false, willReadFrequently: true });
    };
    const ctx = make(320, 180), low = make(144, 81);
    const a = [], b = [];
    const grab = list => list.push({ timeUs: list.length * 125000, image: ctx.getImageData(0, 0, 320, 180) });
    for (let n = 0; n < 24; n++) {
        ctx.drawImage(art, 63 + n * 18, 48 + 36 * Math.sin(n / 3), 576, 324, 0, 0, 320, 180);
        grab(a);
        if (n === 9) continue;
        low.drawImage(ctx.canvas, 0, 0, 144, 81);
        ctx.drawImage(low.canvas, 0, 0, 320, 180);
        grab(b);
    }
    return [a, b];
}


// Two pitches share the same varying level pattern. Keep the sound continuous
// across B's missing picture, so the estimator can measure the timing change.
// Generate once per run. Both the graph and the speakers use these samples.
export function demoTones(sequences) {
    const sampleRate = 24000;
    return sequences.map((frames,i) => {
        const frequency = i ? 600 : 400;
        const samples = new Float32Array(frames.length * sampleRate / 8);
        const step = sampleRate / 40;
        let seed = 19, level = 0;
        for (let n = 0; n < samples.length; n++) {
            // 25 ms steps start on zero crossings at either pitch.
            if (n % step === 0) {
                seed = (Math.imul(1664525,seed) + 1013904223) >>> 0;
                level = .04 + .62 * (seed / 4294967296) ** 3;
            }
            samples[n] = level * Math.sin(2 * Math.PI * frequency * n / sampleRate);
        }
        return {samples,sampleRate,frequency};
    });
}
