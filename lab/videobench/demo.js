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
