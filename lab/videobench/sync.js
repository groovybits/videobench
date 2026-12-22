// Relative timing only. Each deck is captured by a separate browser clock.
// Subtract the first accepted residual to remove constant startup latency.
export function videoOffsets({pairs, sequences:[a,b], starts}) {
    return pairs.map(({reference:i,candidate:j}, k) => ({
        pair:k, a:a[i].timeUs / 1000, b:b[j].timeUs / 1000,
        elapsed:(a[i].timeUs - starts.a) / 1000,
        video:(b[j].timeUs - a[i].timeUs) / 1000,
        gap:k > 0 && (i !== pairs[k-1].reference + 1 || j !== pairs[k-1].candidate + 1
            || a[i].interrupted || b[j].interrupted)
    }));
}

// Resample summaries onto a common 5 ms grid. Limit log levels to −60 dBFS.
function levels(track) {
    const {syncEnvelope:values, syncStepMs:step} = track;
    const out = new Float32Array(Math.ceil(values.length * step / 5));
    for (let i = 0; i < out.length; i++) {
        out[i] = 20 * Math.log10(Math.max(.001, values[Math.floor(i * 5 / step)]));
    }
    return out;
}

// A tapered or repeating signal can give a high correlation at many lags.
// Insist on modulation, strong correlation and separation from other peaks.
function findLag(a, b, start, expected) {
    const n = 80;
    const scores = [];
    for (let lag = expected - 60; lag <= expected + 60; lag++) {
        if (start + lag < 0 || start + lag + n > b.length) continue;
        let x=0, y=0, xx=0, yy=0, xy=0;
        for (let i=start; i<start+n; i++) {
            const u=a[i], v=b[i+lag];
            x+=u; y+=v; xx+=u*u; yy+=v*v; xy+=u*v;
        }
        const left=xx-x*x/n, right=yy-y*y/n;
        if (left < 6*n || right < 6*n) continue;
        scores.push({lag, r:Math.min(1,(xy-x*y/n)/Math.sqrt(left*right))});
    }
    scores.sort((a,b) => b.r-a.r);
    const best=scores[0];
    if (!best || best.r < .8 || Math.abs(best.lag-expected) === 60) return null;
    const next=scores.find(s => Math.abs(s.lag-best.lag) >= 4);
    return next && best.r-next.r >= .12 ? best : null;
}

export function estimateDrift(points, tracks, starts) {
    const [a,b]=tracks.map(levels);
    const origin=(starts.b-starts.a)/1000;
    const windows=[];
    // The matched timeline is ordered. Advance both endpoints monotonically
    // instead of rescanning the whole clip for each 400 ms window.
    let baseline, first=0, end=0;
    for (let i=0; i+80<=a.length; i+=50) {
        const lo=i*5;
        while (first<points.length && points[first].elapsed<lo) first++;
        end=Math.max(end,first);
        while (end<points.length && points[end].elapsed<lo+400) end++;
        const frames=points.slice(first,end);
        const center=frames.reduce((p,q)=>!p || Math.abs(q.elapsed-lo-200)<Math.abs(p.elapsed-lo-200) ? q : p, null);
        const row={time:lo+200, pair:center?.pair, video:center?.video, audio:null, r:null, drift:null};
        windows.push(row);
        if (frames.length<3 || frames.some(p=>p.gap || Math.abs(p.video-center.video)>15)
            || frames.at(-1).elapsed-frames[0].elapsed<200) continue;
        const match=findLag(a,b,i,Math.round((center.video-origin)/5));
        if (!match) continue;
        row.audio=match.lag*5+origin;
        row.r=match.r;
        const residual=row.audio-row.video;
        baseline ??= residual;
        row.drift=residual-baseline;
    }
    // Never infer a trend from an isolated match.
    if (windows.filter(w=>w.drift!==null).length<2) for (const w of windows) w.drift=null;
    return windows;
}
