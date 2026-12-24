// Three seconds of a 24 fps non-drop-frame test card sampled at 8 Hz.
// Draw motion and source timecode before the copy loses detail or samples.
// This is a motion and detail example, not a calibrated test signal.
const tau = Math.PI*2;
const ink = '#04111f', mint = '#87ffcf', amber = '#ffc579';
const two = n => String(n).padStart(2,'0');

function wheel(ctx,x,y,angle,colour) {
    // Four phase-offset shutters sweep across the fixed resolution stars.
    ctx.save();
    ctx.translate(x,y);
    ctx.rotate(angle);
    ctx.beginPath();
    ctx.moveTo(0,0);
    ctx.arc(0,0,27,-tau/4,0);
    ctx.fillStyle='rgba(2,12,26,.88)';
    ctx.fill();
    ctx.beginPath();
    ctx.arc(0,0,26,-tau/4,0);
    ctx.lineTo(0,0);
    ctx.strokeStyle=colour;
    ctx.lineWidth=2;
    ctx.stroke();
    ctx.fillStyle=colour;
    ctx.beginPath();
    ctx.arc(0,0,3,0,tau);
    ctx.fill();
    ctx.restore();
}

// Render in 320×180 logical units. A higher resolution master can use
// a scaled context and every clock tick instead of the comparison stride.
export function drawTestCard(ctx,card,frame) {
    const phase=tau*(frame%72)/72;
    ctx.drawImage(card,0,0,320,180);
    wheel(ctx,36,35,phase,mint);
    wheel(ctx,283,35,Math.PI-phase,amber);
    wheel(ctx,36,144,phase*2-Math.PI/2,amber);
    wheel(ctx,283,144,Math.PI/2-phase*2,mint);

    ctx.save();
    ctx.translate(160,90);
    ctx.rotate(phase-Math.PI/2);
    ctx.beginPath();
    ctx.moveTo(-8,0);
    ctx.lineTo(51,0);
    ctx.lineWidth=4;
    ctx.strokeStyle=ink;
    ctx.stroke();
    ctx.lineWidth=2;
    ctx.strokeStyle=mint;
    ctx.stroke();
    for(const [x,r] of [[0,4],[51,6]]) {
        ctx.beginPath();ctx.arc(x,0,r,0,tau);
        ctx.fillStyle=mint;ctx.fill();
        ctx.strokeStyle=ink;ctx.stroke();
    }
    ctx.restore();

    // The stamp follows the source picture. The independent deck clocks
    // reflect playback time, including the closed-up gap in B.
    ctx.fillStyle=ink;
    ctx.fillRect(105,159,110,18);
    ctx.textAlign='center';
    ctx.fillStyle='#fffbee';
    ctx.font='bold 13px monospace';
    const second=Math.floor(frame/24);
    const stamp=[Math.floor(second/3600)%24,Math.floor(second/60)%60,second%60,frame%24];
    ctx.fillText(stamp.map(two).join(':'),160,172);
}

// Remove sample 10 from B and close up its timestamps. The resampling
// makes fine detail softer without changing the measured frame order.
export async function example(signal) {
    if(signal.aborted)throw signal.reason;
    const card = new Image();
    card.src = new URL('./lab-card.webp', import.meta.url).href;
    await card.decode();
    if(signal.aborted)throw signal.reason;
    const make = (w, h) => {
        const el = document.createElement('canvas');
        el.width = w;
        el.height = h;
        return el.getContext('2d', { alpha: false, willReadFrequently: true });
    };
    const ctx = make(320, 180), low = make(160, 90);
    ctx.imageSmoothingQuality='high';
    const a = [], b = [];
    const grab = list => list.push({ timeUs: list.length * 125000, image: ctx.getImageData(0, 0, 320, 180) });
    for (let n = 0; n < 24; n++) {
        drawTestCard(ctx,card,n*3);
        grab(a);
        if (n === 9) continue;
        // Exact 2:1 area sampling keeps the thin wedges from aliasing
        // differently across browser implementations of drawImage.
        const src=a[n].image.data, half=low.createImageData(160,90);
        const row=ctx.canvas.width*4;
        for(let y=0,k=0;y<half.height;y++) for(let x=0;x<half.width;x++) {
            const j=2*(y*row+x*4);
            for(let c=j;c<j+3;c++)half.data[k++]=(src[c]+src[c+4]+src[c+row]+src[c+row+4])/4;
            half.data[k++]=255;
        }
        low.putImageData(half,0,0);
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
