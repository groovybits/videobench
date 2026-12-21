import {activityHashes} from './engine/framealign.js?v=beta2';

// Thumbnails are never copied into the report. A weak key lets Clear release the
// descriptor along with its image, including single-source and identical decks.
const hashes = new WeakMap();
function descriptor(image) {
    if (!hashes.has(image)) hashes.set(image, activityHashes(image));
    return hashes.get(image);
}
export async function prepareActivity(sequences, signal) {
    let start = performance.now();
    for (const samples of new Set(sequences)) {
        for (const sample of samples) {
            if (signal.aborted) throw signal.reason;
            descriptor(sample.image);
            if (performance.now()-start >= 12) {
                await new Promise(resolve => setTimeout(resolve, 0));
                start = performance.now();
            }
        }
    }
}

function distance(x,y) {
    if (x == null || y == null) return null;
    let count = 0;
    for (let changed = x ^ y; changed; changed &= changed-1n) count++;
    return count;
}

// Compare consecutive samples on one source clock, never A against B. An
// isolated long step can be a missed sample. A sustained rate change is valid.
function transition(samples, i) {
    const sample = samples[i], prev = samples[i-1];
    const empty = {bits:null, peak:null, region:null, tiles:0};
    if (!prev) return {...empty, gap:'first'};
    const dt = sample.timeUs-prev.timeUs;
    const neighbors = [prev.timeUs-samples[i-2]?.timeUs, samples[i+1]?.timeUs-sample.timeUs]
        .filter(d => d > 0);
    if (sample.interrupted) return {...empty, gap:'capture'};
    if (!(dt > 0) || (neighbors.length && dt > 1.5*Math.max(...neighbors)))
        return {...empty, gap:'clock'};
    const a = descriptor(prev.image), b = descriptor(sample.image);
    const bits = distance(a[0],b[0]);
    let peak = null, region = null, tiles = 0;
    for (let k = 1; k <= 9; k++) {
        const d = distance(a[k], b[k]);
        if (d == null) continue;
        tiles++;
        if (peak == null || d > peak) {
            peak = d;
            region = d ? k : null;
        }
    }
    const gap = bits == null && !tiles ? 'low_contrast' : bits == null ? 'whole_invalid'
        : tiles < 9 ? 'partial_grid' : '';
    return {bits,peak,region,tiles,gap};
}
const percent = bits => bits == null ? '' : bits * 100 / 64;

// Preview measurements use only the bounded, scaled RGBA samples already in memory.
// Keep source samples that were rejected for quality scoring visible in the traces.
function scan(samples) {
    const intervals = samples.slice(1).map((s,i) => s.timeUs - samples[i].timeUs)
        .filter(d => d > 0).sort((a,b) => a-b);
    const middle = Math.floor(intervals.length / 2);
    const median = intervals.length % 2 ? intervals[middle]
        : intervals.length ? (intervals[middle - 1] + intervals[middle]) / 2 : null;
    let still = 0, quiet = 0;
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
        const change = transition(samples,i);
        const steady = dt > 0 && !irregular && !samples[i].interrupted && difference <= 3*count;
        still = steady ? still + dt : 0;
        quiet = steady && change.bits === 0 && change.peak === 0 && change.tiles === 9 ? quiet + dt : 0;
        return {number:i+1, timeUs, rgb:[r/count,g/count,b/count], black:100*dark/count,
            ...change, quiet:quiet/1e6, still:still/1e6, step:dt > 0 ? dt/1000 : null, irregular};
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

const readActivity = bits => bits == null ? '—' :
    bits + (bits === 1 ? ' bit' : ' bits') + ' · ' + Number(percent(bits).toFixed(2)) + '%';
const seconds = us => (us/1e6).toFixed(3)+' s';
const missing = {first:'First sample',clock:'Clock gap',capture:'Capture gap',
    low_contrast:'Low contrast',whole_invalid:'Whole frame unavailable',partial_grid:'Partial grid'};
function activitySummary(key, samples) {
    const valid = samples.filter(s => s.bits !== null);
    const full = valid.length ? readActivity(Math.max(...valid.map(s => s.bits))) : 'unavailable';
    const tiles = samples.filter(s => s.peak !== null);
    const peak = tiles.length ? readActivity(Math.max(...tiles.map(s => s.peak))) : 'unavailable';
    const quiet = Math.max(0,...samples.map(s => s.quiet));
    return 'Deck '+key.toUpperCase()+' · Whole max '+full+' · Region max '+peak+
        ' · '+valid.length+'/'+(samples.length-1)+' whole-frame steps measured'+
        (quiet >= 0.25 ? ' · Longest quiet run '+quiet.toFixed(2)+' s' : '');
}

// Each trace has its own PTS axis. A pointer seeks the same column used by
// the other instruments, including when the selected sample was unpaired.
function activityPlots(panel, columns, seek, settings, save) {
    const root = add(panel,'section','pa');
    root.setAttribute('aria-label','Perceptual activity');
    const top = add(root,'div','pv-head');
    add(top,'h2','','Perceptual activity');
    const switches = add(top,'div','pa-controls');
    const plots = add(root,'div','pa-plots');
    const updates = [], painters = [];
    let current;
    for (const [id, label] of [['whole','Whole'],['peak','Peak 3×3'],['detail','Detail ×8']]) {
        const button = add(switches,'button','pa-'+id,label);
        button.type = 'button';
        button.setAttribute('aria-pressed',String(settings[id]));
        button.onclick = () => {
            settings[id] = !settings[id];
            button.setAttribute('aria-pressed',String(settings[id]));
            painters.forEach(paint => paint());
            updates.forEach(update => update(current));
        };
    }
    if (save) {
        const button = add(switches,'button','pa-save','Save signals ↓');
        button.type = 'button';
        button.onclick = save;
    }
    for (const key of ['a','b']) {
        const indices = columns.flatMap((c,i) => c[key] ? [i] : []);
        if (!indices.length) continue;
        const rows = indices.map(i => columns[i][key]);
        const start = rows[0].timeUs, end = rows.at(-1).timeUs;
        const position = row => end === start ? .5 : (row.timeUs-start)/(end-start);
        const el = add(plots,'div','pv-channel pa-deck');
        const title = add(el,'div','pv-title','Deck '+key.toUpperCase());
        const clock = add(title,'span');
        const chart = add(el,'div','pa-chart');
        const canvas = add(chart,'canvas');
        canvas.setAttribute('aria-hidden','true');
        const w = canvas.width = 960, h = canvas.height = 185;
        const ctx = canvas.getContext('2d');
        const scale = add(chart,'span','pv-scale');
        const readout = add(el,'div','pv-values');
        const whole = add(readout,'span','pa-whole');
        const region = add(readout,'span','pa-peak');
        const detail = add(el,'div','pa-note');
        function paint() {
            const limit = settings.detail ? 8 : 64;
            scale.textContent = !settings.whole && !settings.peak ? 'Traces off' :
                !ctx ? 'Readout only' : limit+' bits · '+percent(limit)+'%'+(settings.detail ? ' cap' : '');
            if (!ctx) return;
            ctx.clearRect(0,0,w,h);
            for (const [toggle,field,color] of [['peak','peak',amber],['whole','bits',mint]]) {
                if (!settings[toggle]) continue;
                ctx.setLineDash(toggle==='peak' ? [12,6] : []);
                ctx.strokeStyle = ctx.fillStyle = color;
                ctx.lineWidth = 4;
                let connected = false;
                ctx.beginPath();
                for (const row of rows) {
                    const v = row[field];
                    if (v == null) { connected = false; continue; }
                    const x = w*position(row), y = h-10-(h-20)*Math.min(1,v/limit);
                    if (connected) ctx.lineTo(x,y);
                    else ctx.moveTo(x,y);
                    if (!connected || v > limit) ctx.fillRect(x-4,y-4,8,8);
                    connected = true;
                }
                ctx.stroke();
            }
        }
        painters.push(paint);
        paint();
        function scrub(e) {
            const box = chart.getBoundingClientRect();
            const t = start + (end-start)*(e.clientX-box.left)/box.width;
            const nearest = rows.reduce((best,r,i) =>
                Math.abs(r.timeUs-t) < Math.abs(rows[best].timeUs-t) ? i : best, 0);
            seek(indices[nearest]);
        }
        chart.onpointerdown = e => {
            if (!e.isPrimary || e.button!==0) return;
            chart.setPointerCapture(e.pointerId);
            scrub(e);
        };
        chart.onpointermove = e => { if (chart.hasPointerCapture(e.pointerId)) scrub(e); };
        updates.push(c => {
            const row = c[key];
            chart.classList.toggle('pa-no-cursor',!row);
            if (row) chart.style.setProperty('--playhead',position(row)*100+'%');
            clock.textContent = row ? seconds(row.timeUs)+(row.step ? ' · '+row.step.toFixed(1)+' ms' : '') : 'Unpaired';
            whole.hidden = !settings.whole;
            region.hidden = !settings.peak;
            whole.textContent = 'Whole '+readActivity(row?.bits);
            region.textContent = 'Peak '+readActivity(row?.peak);
            detail.textContent = row ? [missing[row.gap],
                settings.peak && row.region ? 'Region '+row.region+' of 9' : '',
                settings.peak && row.gap === 'partial_grid' ? row.tiles+' valid' : '',
                row.quiet >= .25 ? 'Quiet '+row.quiet.toFixed(2)+' s' : ''].filter(Boolean).join(' · ') : '';
        });
    }
    add(root,'p','','Each deck uses its own clock. Solid mint tracks the whole picture. Dashed orange tracks the busiest region. Detail caps the graph at 8 bits and preserves the full readings.');
    return column => { current = column; updates.forEach(update => update(column)); };
}

export function mountPreview(panel, save) {
    const settings = {whole:true,peak:true,detail:false};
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
        const activity = activityPlots(panel, columns, seek, settings, single ? null : save);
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
            activity(c);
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
        add(notes,'p','','Activity compares each picture to the previous sample on that deck. One changed hash bit is 1.5625% of 64. Region numbers run left to right from the top. Missing steps and low-contrast hashes leave gaps. A partial grid uses only valid regions. A quiet run needs 250 ms with no hash changes across the full grid and little RGB change. Small movements can still escape detection.');
        if (single) add(notes, 'p', '', 'Mean RGB shows average red, green and blue levels in each scaled browser image.');
        else add(notes, 'p', '', 'These graphs use scaled browser pictures. Vertical scales start at zero for unsigned values. For signed differences the center line is zero. Identical pictures show infinite PSNR at the top. Color shift is the change in each mean RGB code from A to B.');
        add(notes, 'p', '', 'Near black counts pixels where every RGB channel is 16 or below. A mark appears at 98%. Still runs use adjacent pictures with a mean absolute change of at most one code per channel. The marker starts at 0.5 seconds. A static scene can trigger it.');
        add(notes, 'p', '', 'Cadence shows the time between captured samples. Intervals more than 20% from the deck median are marked and interrupt still runs. Browser skips and seeking can mimic timing changes. Use source analysis to check frame rates, blocking and bit depth.');
        render = single ? draw : pair => { if (matched[pair] !== undefined) draw(matched[pair]); };
        panel.hidden = false;
        draw(matched[Number(document.getElementById('timeline')?.value || 1)-1] ?? 0);
    }
    function exportRows(result) {
        const rows = ['deck,sample,time_us,mean_r,mean_g,mean_b,near_black_pct,still_s,interval_ms,irregular,seek_preview,partial,capture_warning,activity_bits,activity_pct,activity_peak_bits,activity_peak_pct,activity_region,activity_tiles,activity_gap,quiet_s'];
        for (const [side,samples] of result.sequences.entries()) {
            for (const row of scan(samples)) {
                rows.push([side ? 'B' : 'A',row.number,row.timeUs,...row.rgb.map(x=>x.toFixed(3)),
                    row.black.toFixed(3),row.still,row.step,Number(row.irregular),Number(result.seek),
                    Number(result.partial[side]),Number(result.skipped[side]),row.bits,percent(row.bits),
                    row.peak,percent(row.peak),row.region,row.tiles,row.gap,row.quiet].join(','));
            }
        }
        return rows;
    }
    function summary(result) {
        return result.sequences.map((samples,i) => samples.length ? activitySummary(i ? 'b':'a', scan(samples)) : '').filter(Boolean);
    }
    return {clear, show, summary, exportRows, update:pair => render?.(pair)};
}
