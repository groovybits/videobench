// Preview measurements use only the bounded, scaled RGBA samples already in memory.
// Keep source samples that were rejected for quality scoring visible in the traces.
function scan(samples) {
    const intervals = samples.slice(1).map((s,i) => s.timeUs - samples[i].timeUs)
        .filter(d => d > 0).sort((a,b) => a-b);
    const middle = Math.floor(intervals.length / 2);
    const median = intervals.length % 2 ? intervals[middle]
        : intervals.length ? (intervals[middle - 1] + intervals[middle]) / 2 : null;
    let still = 0;
    return samples.map(({timeUs,image}, i) => {
        const data = image.data, prev = samples[i-1]?.image.data;
        const count = data.length / 4;
        const dt = i ? timeUs - samples[i-1].timeUs : 0;
        const irregular = dt > 0 && Math.abs(dt - median) > median * .2;
        let r = 0, g = 0, b = 0, dark = 0, difference = 0;
        for (let k = 0; k < data.length; k += 4) {
            const x = data[k], y = data[k+1], z = data[k+2];
            r += x; g += y; b += z;
            if (x <= 16 && y <= 16 && z <= 16) ++dark;
            if (prev) difference += Math.abs(x-prev[k]) + Math.abs(y-prev[k+1]) + Math.abs(z-prev[k+2]);
        }
        // A missed presentation cannot be used to extend a still interval.
        still = dt > 0 && !irregular && difference <= 3*count ? still + dt : 0;
        return {number:i+1, timeUs, rgb:[r/count,g/count,b/count], black:100*dark/count,
            still:still/1e6, step:dt > 0 ? dt/1000 : null, irregular};
    });
}

export function previewSeries({sequences, pairs}) {
    const a = scan(sequences[0]);
    const b = sequences[1] === sequences[0] ? a : scan(sequences[1]);
    const columns = [], matched = [];
    let i = 0, j = 0;
    function extras(x, y) {
        // Never imply correspondence between unmatched material from the two decks.
        while (i < x) columns.push({a:a[i++]});
        while (j < y) columns.push({b:b[j++]});
    }
    for (const [pair, {reference,candidate,mse}] of pairs.entries()) {
        extras(reference, candidate);
        const left = a[i++], right = b[j++];
        matched.push(columns.length);
        columns.push({a:left, b:right, pair,
            psnr:mse === 0 ? Infinity : 10*Math.log10(255*255/mse),
            shift:right.rgb.map((value,k) => value - left.rgb[k]),
            offset:(right.timeUs - left.timeUs)/1000});
    }
    extras(a.length,b.length);
    return {columns, matched};
}

const mint = '#90fbd5', amber = '#ffb57a';
const lanes = (key, decimals, alert) => ['a', 'b'].map((id,n) => ({
    label:id.toUpperCase(), color:n ? amber : mint, dashed:!!n,
    read:c => c[id]?.[key], warn:c => c[id] && alert(c[id]), decimals,
}));
const cards = [
    {title:'RGB PSNR', unit:'dB', floor:0, ceiling:60, lines:[
        {label:'',color:mint,read:c => c.psnr,decimals:2}]},
    {title:'Color shift', unit:'B − A', symmetric:true, lines:
        ['R','G','B'].map((label,i) => ({label, color:['#ff988e','#99f1b0','#82c5ff'][i],
            read:c => c.shift?.[i], decimals:1}))},
    {title:'Time offset', unit:'ms', symmetric:true, lines:[
        {label:'B − A',color:'#c3adff',read:c => c.offset,decimals:1}]},
    {title:'Near black', unit:'%', floor:0, ceiling:100, lines:lanes('black', 1, s => s.black >= 98)},
    {title:'Still run', unit:'s', floor:0, ceiling:.5, lines:lanes('still', 2, s => s.still >= .5)},
    {title:'Cadence', unit:'ms', floor:0, ceiling:1, lines:lanes('step', 1, s => s.irregular)},
];

function add(parent, tag, cls, text) {
    const node = document.createElement(tag);
    if (cls) node.className = cls;
    if (text) node.textContent = text;
    parent.append(node);
    return node;
}
const valid = v => Number.isFinite(v) || v === Infinity;
const labelFor = (v, digits) => v === Infinity ? '∞' : valid(v) ? v.toFixed(digits) : '—';

// Draw once per comparison. During playback only the cursor and numerical values move.
function trace(grid, card, columns, seek) {
    const el = add(grid, 'div', 'pv-channel');
    const heading = add(el, 'div', 'pv-title', card.title);
    add(heading, 'span', '', card.unit);
    const chart = add(el, 'div', 'pv-chart');
    const screen = add(chart, 'canvas');
    screen.setAttribute('aria-hidden','true');
    const w = screen.width = 960, h = screen.height = 156;
    const ctx = screen.getContext('2d');
    // A low-memory browser may deny a new canvas even after decode succeeds.
    if (!ctx) {
        const values = add(el, 'div', 'pv-values');
        chart.textContent = 'Readout only';
        return column => {
            values.textContent = card.lines.map(line =>
                line.label + ' ' + labelFor(line.read(column),line.decimals)).join(' · ');
        };
    }
    const step = w/columns.length;
    columns.forEach((c,i) => {
        if (c.pair === undefined && !c.independent) {
            ctx.fillStyle = '#ffba7630';
            ctx.fillRect(i*step,0,step,h);
        }
    });
    const values = card.lines.flatMap(line => columns.map(line.read)).filter(Number.isFinite);
    const hi = card.symmetric ? Math.max(1, ...values.map(Math.abs)) : Math.max(card.ceiling, ...values);
    const lo = card.symmetric ? -hi : card.floor;
    const y = v => 11 + (h-22)*(hi-Math.min(v,hi))/(hi-lo);
    ctx.strokeStyle = '#7ebaa780'; ctx.lineWidth = 2;
    ctx.beginPath(); ctx.moveTo(0,y(0)); ctx.lineTo(w,y(0)); ctx.stroke();
    const display = add(el, 'div', 'pv-values');
    const counters = card.lines.map(line => {
        const counter = add(display, 'span');
        counter.style.color = line.color;
        ctx.lineWidth = 4; ctx.strokeStyle = line.color; ctx.fillStyle = line.color;
        ctx.setLineDash(line.dashed ? [10,7] : []);
        let linked = false;
        ctx.beginPath();
        columns.forEach((column,i) => {
            const value = line.read(column);
            if (!valid(value)) { linked = false; return; }
            const x = (i+.5)*step;
            if (linked) ctx.lineTo(x,y(value));
            else ctx.moveTo(x,y(value));
            if (!linked || line.warn?.(column)) ctx.fillRect(x-3,y(value)-3,6,6);
            if (line.warn?.(column)) ctx.fillRect(i*step, h-6, step, 6);
            linked = true;
        });
        ctx.stroke();
        return counter;
    });
    const scale = add(chart, 'span', 'pv-scale');
    scale.textContent = labelFor(hi, hi < 10 ? 1 : 0);
    function scrub(e) {
        const bounds = chart.getBoundingClientRect();
        const i = Math.floor((e.clientX-bounds.left) * columns.length / bounds.width);
        seek(Math.max(0, Math.min(i,columns.length-1)));
    }
    chart.onpointerdown = e => {
        if (!e.isPrimary || e.button !== 0) return;
        chart.setPointerCapture(e.pointerId);
        scrub(e);
    };
    chart.onpointermove = e => {
        if (chart.hasPointerCapture(e.pointerId)) scrub(e);
    };
    return column => card.lines.forEach((line,i) => {
        const value = line.read(column);
        counters[i].textContent = (line.label ? line.label + ' ' : '') + labelFor(value,line.decimals);
        counters[i].classList.toggle('pv-warn', !!line.warn?.(column));
    });
}

export function mountPreview(panel) {
    let render = null;
    function clear() {
        render = null;
        panel.hidden = true;
        panel.replaceChildren();
    }
    function show(result, visit) {
        clear();
        const single = !result.pairs.length;
        const side = result.side ? 'b' : 'a';
        const name = side.toUpperCase();
        const {columns, matched} = single ? {
            columns:scan(result.sequences[result.side]).map(sample => ({[side]:sample, independent:true})), matched:[]
        } : previewSeries(result);
        const channels = single ? [
            {title:'Mean RGB',unit:'code',floor:0,ceiling:255,
             lines:['R','G','B'].map((label,i) => ({label,color:['#ff988e','#99f1b0','#82c5ff'][i],
                 read:c=>c[side].rgb[i],decimals:1}))},
            ...cards.slice(3).map(card => ({...card, lines:[card.lines[result.side]]}))
        ] : cards;
        if (!columns.length) return;
        const top = add(panel, 'div', 'pv-head');
        add(top, 'h2', '', single ? 'Deck '+name+' signals' : 'Preview signals');
        const cursor = add(top, 'span', 'pv-index');
        const grid = add(panel, 'div', 'pv-grid');
        const scrubber = add(panel, 'input', 'pv-scrub');
        scrubber.type = 'range';
        scrubber.min = '1'; scrubber.max = String(columns.length);
        scrubber.setAttribute('aria-label','Inspect preview signal samples');
        function seek(i) {
            const pair = columns[i].pair;
            if (single) visit(i);
            else if (pair !== undefined) visit(pair);
            draw(i);
        }
        scrubber.oninput = () => seek(Number(scrubber.value)-1);
        const traces = channels.map(card => trace(grid, card, columns, seek));
        function draw(i) {
            const c = columns[i];
            grid.style.setProperty('--playhead', ((i+.5)*100/columns.length) + '%');
            cursor.textContent = single ? 'Sample '+(i+1)+' · '+(c[side].timeUs/1e6).toFixed(3)+' s' : (c.pair === undefined ? 'Unpaired' : 'Pair ' + (c.pair+1)) +
                ' · A ' + (c.a?.number ?? '—') + ' / B ' + (c.b?.number ?? '—');
            scrubber.value = String(i+1);
            scrubber.setAttribute('aria-valuetext', cursor.textContent);
            for (const write of traces) write(c);
        }
        const approximate = result.seek ? 'Approximate seek timing. ' : '';
        add(panel, 'p', '', approximate + (single ? 'Drag a trace to move the monitor. These readings describe only deck '+name+'.' : 'Drag a trace to inspect samples. Paired positions move the monitor. Shaded columns show unpaired samples. A is solid and B is dashed.'));
        const notes = add(panel, 'details');
        add(notes, 'summary', '', 'How to read these signals');
        if (single) add(notes, 'p', '', 'Mean RGB shows average red, green and blue levels in each scaled browser image.');
        else add(notes, 'p', '', 'These graphs use scaled browser pictures. Vertical scales start at zero for unsigned values. For signed differences the center line is zero. Identical pictures show infinite PSNR at the top. Color shift is the change in each mean RGB code from A to B.');
        add(notes, 'p', '', 'Near black counts pixels where every RGB channel is 16 or below. A mark appears at 98%. Still runs use adjacent pictures with a mean absolute change of at most one code per channel. The marker starts at 0.5 seconds. A static scene can trigger it.');
        add(notes, 'p', '', 'Cadence shows the time between captured samples. Intervals more than 20% from the deck median are marked and interrupt still runs. Browser skips and seeking can mimic timing changes. Use source analysis to check frame rates, blocking and bit depth.');
        render = single ? draw : pair => { if (matched[pair] !== undefined) draw(matched[pair]); };
        panel.hidden = false;
        draw(matched[Number(document.getElementById('timeline')?.value || 1)-1] ?? 0);
    }
    function exportRows(result) {
        const rows = ['deck,sample,time_us,mean_r,mean_g,mean_b,near_black_pct,still_s,interval_ms,irregular,seek_preview,partial,capture_warning'];
        for (const [side,samples] of result.sequences.entries()) {
            for (const row of scan(samples)) {
                rows.push([side ? 'B' : 'A',row.number,row.timeUs,...row.rgb.map(x=>x.toFixed(3)),
                    row.black.toFixed(3),row.still,row.step,Number(row.irregular),Number(result.seek),
                    Number(result.partial[side]),Number(result.skipped[side])].join(','));
            }
        }
        return rows;
    }
    return {clear, show, exportRows, update:pair => render?.(pair)};
}
