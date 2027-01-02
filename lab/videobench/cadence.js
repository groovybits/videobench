// SPDX-License-Identifier: LGPL-2.1-or-later
// Sample indices and pair IDs are zero-based internally. PTS always stays on
// the original deck clock, including excerpts with different start times.
const ids = ['A','B'];
const fixed = (value, places=2) => Number.isFinite(value) ? value.toFixed(places) : '—';
const stateLabel = {
    pair:'Paired', drop:'Possible B skip', insert:'Possible B insert',
    repeat:'Possible repeat', unknown:'Unpaired', solo:'Independent',
    skipped:'Encoder skipped input', reused:'Encoder repeated output',
};

function clock(times) {
    const steps = times.map((t,i) => i ? t - times[i-1] : null);
    const valid = steps.slice(1).filter(d => d > 0).sort((a,b) => a-b);
    const n = valid.length, mid = Math.floor(n/2);
    const median = !n ? null : n%2 ? valid[mid] : (valid[mid-1]+valid[mid])/2;
    const ordered = n > 0 && n === times.length-1;
    // Allow for clocks rounded to whole milliseconds. Long or irregular
    // intervals are evidence about timing, never proof of a dropped frame.
    const irregular = steps.map(d => d !== null && (!(d > 0) ||
        Math.abs(d-median) > Math.max(1100, .04*median)));
    const outliers = irregular.filter(Boolean).length;
    const hz = ordered ? n*1e6/(times.at(-1)-times[0]) : null;
    return {times, steps, hz, median, irregular, outliers, ordered, stable:ordered && n>=5 && !outliers};
}

// Small integer ratios describe sample counts over the same span. Do not
// round arbitrary clocks into a familiar TV standard.
function ratioText(ratio) {
    for (let a=1; a<=12; a++) {
        const b = Math.round(ratio*a);
        if (b && b<=12 && Math.abs(b/a-ratio) < ratio*.003)
            return a+' A : '+b+' B';
    }
    return fixed(ratio,3)+'× B/A';
}

function compare(clocks, pairs, limited, evidence) {
    const [a,b] = clocks;
    if (!pairs.length) return 'Independent clocks · No shared anchors for rate conversion or gap detection.';
    if (limited) return 'Capture limited · Source rates and gap causes are uncertain.';
    if (!a.ordered || !b.ordered) return 'Insufficient or non-increasing timestamps.';
    if (a.outliers || b.outliers) return 'Uneven spacing · Check the interval marks before inferring a conversion.';
    if (!a.stable || !b.stable || pairs.length < 6) return 'Too few matched samples to infer a conversion.';
    const ratio = b.hz/a.hz;
    if (Math.abs(ratio-1) < .01) return 'Similar rates · Less than 1% apart. Individual gaps can still occur.';
    const first = pairs[0], last = pairs.at(-1);
    const da = a.times[last.reference]-a.times[first.reference];
    const db = b.times[last.candidate]-b.times[first.candidate];
    const label = clocks.map((c,k) => ids[k]+' '+fixed(c.hz)+
        (evidence[k].full ? ' decoded fps' : ' preview samples/s')).join(' → ');
    const shorter = Math.min(last.reference-first.reference,last.candidate-first.candidate)+1;
    if (pairs.length < .75*shorter) return label+' · Too few shared pictures across the span to infer a conversion.';
    if (Math.min(da,db) < 250000 || last.reference-first.reference === last.candidate-first.candidate ||
        Math.abs(da-db) > Math.max(a.median,b.median,.03*Math.max(da,db)))
        return label+' · Different pacing. The paired spans do not establish a conversion.';
    return label+' · Possible rate conversion · '+ratioText(ratio);
}

function decodeEvidence(metadata, length, limited) {
    const decode = metadata?.fileDecode===true ? metadata : null;
    const full = !limited && decode?.wholeMovie === true && !decode.fileFallback &&
        !decode.fallback && !decode.overview && !decode.seek && !decode.warnings?.length &&
        decode.decoded === length && decode.retained === length;
    const coverage = Number.isInteger(decode?.decoded) && Number.isInteger(decode?.retained) &&
        decode.decoded > 0 && decode.retained >= 0 && decode.retained <= decode.decoded ?
        decode.retained+' of '+decode.decoded+' decoded frames retained' : '';
    return {full, coverage};
}

// Native signal reports contain decoded, independent frame clocks. A rate
// difference is measurable, but no pair map is available in this report.
export function nativeCadence(decks) {
    const [a,b] = decks.map(deck => clock(deck.pts.map(t => Math.round(t*1000))));
    if (!a.ordered || !b.ordered) return 'Rate comparison needs increasing PTS on both decks.';
    const label = 'Decoded cadence · A '+fixed(a.hz,3)+' / B '+fixed(b.hz,3)+' fps over the measured spans.';
    if (!a.stable || !b.stable) return label+' Short or irregular timing limits the rate comparison.';
    return label + (Math.abs(b.hz/a.hz-1) < .01 ? ' Rates are within 1%.' :
        ' Rate ratio '+ratioText(b.hz/a.hz)+'. Verifying a conversion requires aligned pictures.');
}

function samePicture(a,b) {
    if (!a || !b || a.width!==b.width || a.height!==b.height || !a.data?.length ||
        a.data.length!==b.data?.length) return false;
    if (a === b) return true;
    for (let i=0; i<a.data.length; i++) if (a.data[i]!==b.data[i]) return false;
    return true;
}

// A column contains either a verified pair or exactly one independent sample.
// Never align two rejected samples with each other, even in equal-length runs.
export function cadenceReport(result) {
    const {sequences, pairs} = result;
    const metadata = sequences.map((seq,k) => result.metadata?.[k] ?? seq.metadata);
    const seekPreview = !!(result.seek || result.fallback || metadata.some(m =>
        m?.seek || m?.fallback));
    const clocks = sequences.map(seq => clock(seq.map(s => s.timeUs)));
    const warnings = sequences.map((seq,k) => !!(result.skipped?.[k] || seq.some(s=>s.interrupted)));
    const limited = seekPreview || !!result.overview || warnings.some(Boolean) ||
        !!result.warnings?.length || !!result.partial?.some(Boolean) || metadata.some(m =>
            m?.overview || m?.warnings?.length);
    const evidence = sequences.map((seq,k) => decodeEvidence(metadata[k], seq.length,
        limited || result.truncated?.[k]));
    // The preview attaches encoder order only after checking both full clocks.
    const encoderOrder = result.encodeOrder?.schema==='videobench.encode-order.v1' && evidence.every(deck=>deck.full);
    const comparison = encoderOrder ? 'Encoder order · '+result.encodeOrder.dropped+' skipped inputs · '+
        result.encodeOrder.repeated+' repeated outputs.' :
        seekPreview ? 'Preview only · Up to 10 samples/s. Gaps here do not prove lost frames.' :
            compare(clocks,pairs,limited,evidence);
    const columns = [], ranges = [], matched = [];
    const solo = sequences.map((seq,k) => seq.map((s,i) =>
        ({state:'solo', samples:k ? [null,i] : [i,null]})));
    if (pairs.length) {
        const start = [0,0];
        for (let p=0; p<=pairs.length; p++) {
            const pair = pairs[p];
            const end = [pair?.reference ?? sequences[0].length, pair?.candidate ?? sequences[1].length];
            const counts = end.map((v,k)=>v-start[k]);
            if (counts.some(Boolean)) {
                const before = p>0 ? p-1 : null, after = pair ? p : null;
                const reason = encoderOrder ? '' : seekPreview ? 'preview' : limited ? 'capture' : !p || !pair ? 'edge' :
                    counts.every(Boolean) ? 'both' : clocks.some(c=>!c.ordered || c.outliers) ? 'timing' : '';
                const range = {index:ranges.length, first:columns.length, before, after, counts, reason};
                ranges.push(range);
                for (let k=0; k<2; k++) {
                    const seq = sequences[k];
                    for (let i=start[k]; i<end[k]; i++) {
                        let state = 'unknown', neighbor = null;
                        if (encoderOrder) {
                            state = k ? 'reused' : 'skipped';
                        } else if (!reason) {
                            state = k ? 'insert' : 'drop';
                            for (const j of [i-1,i+1]) {
                                if (samePicture(seq[i].image,seq[j]?.image)) {
                                    state = 'repeat';
                                    neighbor = j;
                                    break;
                                }
                            }
                        }
                        columns.push({state, samples:k ? [null,i] : [i,null], range, neighbor});
                    }
                }
            }
            if (pair) {
                matched.push(columns.length);
                columns.push({state:'pair', pair:p, samples:end});
                start[0] = end[0]+1;
                start[1] = end[1]+1;
            }
        }
    }
    return {clocks, columns, solo, ranges, matched, warnings, limited, comparison, evidence, seekPreview, encoderOrder};
}

const one = index => index == null ? '' : index+1;
export function cadenceRows(report, result) {
    const {columns, solo, clocks, warnings} = report;
    const rows = ['slot,state,pair,pair_before,pair_after,a_sample,a_time_us,a_step_us,b_sample,b_time_us,b_step_us,repeat_neighbor,a_samples_per_s,b_samples_per_s,seek_preview,a_capture_warning,b_capture_warning,a_partial,b_partial,a_trimmed,b_trimmed'];
    for (const [slot,col] of (columns.length ? columns : solo.flat()).entries()) {
        const samples = col.samples.flatMap((i,k) => i == null ? ['','',''] : [one(i),clocks[k].times[i],clocks[k].steps[i]]);
        rows.push([columns.length ? slot+1 : '', col.state, one(col.pair), one(col.range?.before), one(col.range?.after),
            ...samples, one(col.neighbor), ...clocks.map(c=>c.hz?.toFixed(5)), Number(report.seekPreview ?? !!result.seek),
            ...warnings.map(Number), ...ids.map((_,k)=>Number(!!result.partial?.[k])),
            ...ids.map((_,k)=>Number(!!result.truncated?.[k]))].join(','));
    }
    return rows;
}

function add(parent, tag, cls, text) {
    const n = document.createElement(tag);
    if (cls) n.className = cls;
    if (text) n.textContent = text;
    if (tag==='button') n.type = 'button';
    parent.append(n);
    return n;
}

const palette = {pair:'#7ce5c3', solo:'#80c9e8', drop:'#ffb16a', insert:'#80c9e8',
    repeat:'#c5acf9', unknown:'#9cacb9', skipped:'#ffb16a', reused:'#c5acf9'};
const reasons = {
    edge:'Outside the paired span.',
    both:'Both decks have unpaired samples here. Their relative order is unknown.',
    capture:'Capture limitations prevent assigning a cause.',
    preview:'No matching preview sample in this range.',
    timing:'Uneven timing prevents assigning a cause.',
};

// Fixed strips paint while hidden and scale without observing layout. Only the
// cursor and values change during playback, including at narrow phone widths.
function strip(root,k,columns,clock,inspect,showIrregular) {
    const row = add(root,'div','cd-lane');
    add(row,'b','',ids[k]);
    const rail = add(row,'div','cd-rail');
    const canvas = add(rail,'canvas');
    canvas.setAttribute('aria-hidden','true');
    const width=canvas.width=1440, height=canvas.height=64;
    const ctx = canvas.getContext('2d');
    if (ctx) {
        const pitch = width/columns.length, bar = Math.max(1,pitch-Math.min(3,pitch*.15));
        columns.forEach((col,i) => {
            const index = col.samples[k], x = i*pitch;
            if (index == null) {
                ctx.fillStyle = '#677682';
                ctx.fillRect(x,29,bar,5);
                return;
            }
            ctx.fillStyle = palette[col.state];
            ctx.fillRect(x,9,bar,height-18);
            if (showIrregular && clock.irregular[index]) {
                ctx.fillStyle = '#ff776b';
                ctx.fillRect(x,0,bar,8);
            }
        });
    } else {
        rail.textContent = 'Readout only';
    }
    function jump(event) {
        const {left,width} = rail.getBoundingClientRect();
        if (width>0) inspect(Math.floor((event.clientX-left)*columns.length/width),k);
    }
    rail.onpointerdown = e => {
        if (e.isPrimary && e.button===0) {
            rail.setPointerCapture(e.pointerId);
            jump(e);
        }
    };
    rail.onpointermove = e => { if (rail.hasPointerCapture(e.pointerId)) jump(e); };
    return add(root,'div','cd-time');
}

function clockReadout(parent,clock,k,{full,coverage},seekPreview) {
    if (!clock.times.length) return;
    const card = add(parent,'div','cd-clock '+(k ? 'cd-b':'cd-a'));
    add(card,'b','',ids[k]+'  '+fixed(clock.hz,3)+(full ? ' decoded fps' : ' preview samples/s'));
    const timing = clock.median ? fixed(clock.median/1000,3)+' ms median'+
        (seekPreview ? '' : ' · '+clock.outliers+' irregular') : 'No positive intervals';
    add(card,'span','',clock.times.length+(full ? ' decoded frames · ' : ' samples · ')+timing+
        (!full && coverage ? ' · '+coverage : ''));
    if (!full) add(card,'span','','This measures preview sampling. See the tape label for video fps.');
}

// Count sample IDs within each deck. A second link to the same sample adds
// one use, while the paired timeline and its gaps stay one-to-one.
function rateReadout({links,reason},sequences) {
    const section = document.createElement('section');
    section.className = 'cd-rate-review';
    section.setAttribute('aria-label','Rate map');
    if (!links) {
        add(section,'h3','','Rate map unavailable');
        add(section,'p','cd-warning',reason);
        return section;
    }
    add(section,'h3','','Rate map · '+links.length+(links.length===1?' link':' links')+' · Unscored');
    const reused = [];
    for (const [k,id] of ids.entries()) {
        const total = sequences[k].length;
        const uses = new Uint32Array(total);
        for (const link of links) {
            const i = k ? link.candidate : link.reference;
            if (!Number.isInteger(i) || i<0 || i>=total) throw new RangeError('Invalid rate map sample.');
            uses[i]++;
        }
        let mapped = 0;
        uses.forEach((count,i)=>{
            if (count) mapped++;
            if (count>1) reused.push(id+' #'+one(i)+' × '+count);
        });
        const coverage = total ? ' ('+Number((100*mapped/total).toFixed(2))+'%)' : '';
        const extra = links.length-mapped;
        add(section,'p','cd-rate-deck',id+' · '+mapped+' of '+total+' distinct samples mapped'+coverage+
            ' · '+extra+(extra===1?' extra use':' extra uses')+' · '+(total-mapped)+' unmapped');
    }
    if (reused.length) {
        const details = add(section,'details');
        add(details,'summary','','Reused samples ('+reused.length+')');
        add(details,'p','','Each entry shows the sample number in this excerpt and its total uses, including the first.');
        add(details,'p','cd-rate-ids',reused.join(', '));
    }
    add(section,'p','cd-rate-note','This review leaves gaps and measurements unchanged. It cannot prove frame loss or interpolation.');
    return section;
}

// Text stays copyable. Fixed-width fields keep decimals, units and following
// labels on the same columns. Reuse the nodes during playback.
export function readout(el,...parts) {
    if (!el.childNodes) { // Plain-text renderer, including non-browser consumers.
        el.textContent=parts.map(p=>Array.isArray(p)?p[0]:p).join('');
        return;
    }
    if (el.childNodes.length!==parts.length) el.replaceChildren();
    for (const [index,part] of parts.entries()) {
        const field=Array.isArray(part);
        let node=el.childNodes[index];
        if (!node || (node.nodeType===1)!==field) {
            const next=field ? document.createElement('i') : document.createTextNode('');
            if (field) next.className='bench-digits';
            if (node) node.replaceWith(next);
            else el.append(next);
            node=next;
        }
        const value=String(field ? part[0] : part);
        if (node.textContent!==value) node.textContent=value;
        if (field && node.style.minWidth!==part[1]+'ch') node.style.minWidth=part[1]+'ch';
    }
}

export function mountCadence(host,{seek,stop,saveRows,inspectGap,reviewRate,isCurrent=()=>true,cueGap}) {
    const bay = host.closest('[role="tabpanel"]');
    let follow = null, gap = null, review = null, activePanel = null;
    function clear() {
        const focused = document.activeElement;
        if (focused && activePanel?.contains(focused)) focused.blur();
        review?.abort();
        review = null;
        follow = gap = activePanel = null;
        for (const canvas of host.querySelectorAll('canvas')) canvas.width = 0;
        host.replaceChildren();
    }
    function offerReview(root,result,canNavigate) {
        const plan = reviewRate?.(result);
        if (!plan) return;
        if (!plan.run) {
            root.append(rateReadout(plan,result.sequences));
            return;
        }
        const area = add(root,'div','cd-rate-action');
        area.setAttribute('aria-live','polite');
        const button = add(area,'button','cd-review-rate','Review repeats');
        const status = add(area,'span','cd-rate-status');
        button.onclick = async () => {
            if (button.disabled || !canNavigate()) return;
            const controller = review = new AbortController();
            button.disabled = true;
            status.textContent = 'Checking for repeated samples…';
            try {
                const data = await plan.run(controller.signal);
                if (controller.signal.aborted) return;
                area.replaceChildren(rateReadout(data,result.sequences));
            } catch {
                if (controller.signal.aborted) return;
                button.disabled = false;
                status.textContent = 'The review could not finish. Try again.';
            } finally {
                if (review===controller) review = null;
            }
        };
    }
    function show(result) {
        clear();
        if (!result.sequences.some(seq=>seq.length)) {
            if (result.audioTracks?.some(Boolean))
                add(host,'p','cd-index','No preview pictures for cadence.');
            return;
        }
        const report = cadenceReport(result);
        const {clocks,columns,matched,ranges,solo,warnings,comparison,evidence,seekPreview,encoderOrder} = report;
        const paired = columns.length>0;
        const decodedPair = paired && evidence.every(deck=>deck.full);
        const rangeLabel = seekPreview ? 'unpaired range' : decodedPair && !encoderOrder ? 'pairing gap' : 'gap';
        const rangeCount = ranges.length+' '+rangeLabel+(ranges.length===1?'':'s');
        const root = activePanel = add(host,'div','cadence');
        const canNavigate=()=>activePanel===root && !bay?.hidden && isCurrent(result);
        const header = add(root,'div','cd-head');
        add(header,'h2','',paired && !seekPreview ? 'Cadence & gaps' : 'Sample cadence');
        const save = add(header,'button','cd-save','Export CSV ↓');
        save.onclick = () => saveRows(cadenceRows(report,result),'videobench-cadence.csv');
        const stats = add(root,'div','cd-clocks');
        clocks.forEach((clock,k)=>clockReadout(stats,clock,k,evidence[k],seekPreview));
        add(root,'p','cd-verdict',comparison);
        const notices = [
            seekPreview ? 'Seek preview · Approximate times.' : '',
            ...ids.map((id,k)=>warnings[k] ? (seekPreview ? 'Sampling interrupted on ' : 'Possible missed capture on ')+id+'.' : ''),
            result.partial?.some(Boolean) ? (seekPreview ? 'Sampling ended early.' : 'Capture ended early.') : '',
            result.truncated?.some(Boolean) ? 'Excerpt only.' : '',
        ];
        if (notices.some(Boolean)) add(root,'p','cd-warning',notices.filter(Boolean).join(' '));
        if (ranges.length) {
            if (decodedPair && !encoderOrder) add(root,'p','cd-verdict','A pairing gap means some decoded frames could not be matched. It does not prove a dropped frame.');
            const unpaired=clocks.map(c=>c.times.length-matched.length);
            const patterns=new Map();
            for (const {counts:[a,b]} of ranges) {
                const name='A ×'+a+' / B ×'+b;
                patterns.set(name,(patterns.get(name)||0)+1);
            }
            const [pattern,count]=[...patterns].sort((a,b)=>b[1]-a[1])[0];
            add(root,'p','cd-totals',matched.length+' pairs · Unpaired samples A '+unpaired[0]+
                ' / B '+unpaired[1]+' · '+rangeCount+
                (count>=2?' · '+count+' '+rangeLabel+'s with '+pattern:''));
        }
        const map = add(root,'div','cd-map');
        const legend = add(root,'div','cd-legend');
        for (const [state,label] of Object.entries(stateLabel)) {
            const count = columns.filter(c=>c.state===state).length;
            if (paired ? !count : state!=='solo') continue;
            const item = add(legend,'span','',paired ? label+' · '+count : label);
            item.style.setProperty('--cd-color',palette[state]);
        }
        if (paired && ranges.length) add(legend,'span','cd-blank','No pair');
        if (!seekPreview && clocks.some(c=>c.outliers)) add(legend,'span','cd-uneven','Irregular step');
        const slider = add(root,'input','cd-slider');
        slider.type='range'; slider.min='0'; slider.step='1';
        slider.setAttribute('aria-label','Inspect cadence samples');
        const note = add(root,'p','cd-index');
        const nav = add(root,'div','cd-nav');
        const previous = add(nav,'button','cd-prev',seekPreview ? '‹ Unpaired' : '‹ Gap');
        const next = add(nav,'button','cd-next',seekPreview ? 'Unpaired ›' : 'Gap ›');
        const before = add(nav,'button','cd-before');
        const after = add(nav,'button','cd-after');
        nav.hidden = !ranges.length;
        // Show the actual picture in a hole, without assigning a partner.
        const stripView=add(root,'div','cd-neighbors');
        const tiles=[-1,0,1].map(offset=>{
            const figure=add(stripView,'figure',offset===0?'cd-focus':'');
            const canvas=add(figure,'canvas');
            const caption=add(figure,'figcaption');
            return {offset,canvas,caption};
        });
        const details = add(root,'details');
        add(details,'summary','','Reading the map');
        add(details,'p','','Indices count samples from 1 within each excerpt. Times use the original deck clocks. Rates use elapsed time between the first and last samples.'+
            (seekPreview ? '' : ' Red marks flag nonpositive steps or intervals off the median by more than 4% and 1.1 ms.'));
        add(details,'p','',paired ? 'Each column holds a matched pair or a single unpaired sample. Select an unpaired picture to see it on the monitor. Use the nearest pair before or after the gap to resume paired review. Blank slots indicate no verified partner. Columns are equally spaced regardless of time.' :
            'The map follows the active deck. Switch decks on the monitor to inspect the other clock.');
        if (paired && !report.limited && !encoderOrder) add(details,'p','','With A as reference, a sample only in A can indicate a skip in B, and one only in B can indicate an insert. A repeat exactly matches an adjacent scaled image on the same deck. Still scenes, captures and matching errors can mimic these events. Confirm conversions and source frame numbers with a native decode.');
        if (paired) offerReview(root,result,canNavigate);
        let active, cells, values;
        const activeDeck = () => result.side ?? (solo[0].length ? 0 : 1);
        function build() {
            active = paired ? -1 : activeDeck();
            cells = paired ? columns : solo[active];
            for (const screen of map.querySelectorAll('canvas')) screen.width = 0;
            map.replaceChildren();
            map.hidden = legend.hidden = !cells.length;
            values = clocks.map((c,k)=>cells.length && (paired || k===active) ?
                strip(map,k,cells,c,inspect,!seekPreview) : null);
            slider.max=String(Math.max(0,cells.length-1));
            slider.disabled=!cells.length;
            if (!cells.length) {
                slider.value='0';
                note.textContent='Deck '+ids[active]+' · No preview pictures';
                slider.setAttribute('aria-valuetext',note.textContent);
                stripView.hidden=true;
            }
        }
        function draw(i) {
            const col = cells[i];
            if (!col) return;
            const gap = col.range;
            slider.value = String(i);
            map.style.setProperty('--cd-position',100*(i+.5)/cells.length+'%');
            for (const [k,clockLabel] of values.entries()) {
                if (!clockLabel) continue;
                const n = col.samples[k], c = clocks[k];
                if (n==null) clockLabel.textContent=ids[k]+' · — No paired sample';
                else readout(clockLabel,ids[k]+' · Preview sample ',[n+1,String(c.times.length).length],' · Source time ',
                    [fixed(c.times[n]/1e6,6),fixed(c.times.at(-1)/1e6,6).length],' s',
                    [c.steps[n]==null?'':' · Δ ',6],[c.steps[n]==null?'':fixed(c.steps[n]/1000,3)+' ms',10]);
            }
            const detail = gap ? (seekPreview ? 'Range ' : 'Gap ')+(gap.index+1)+'/'+ranges.length+' · '+stateLabel[col.state]+
                (col.neighbor!=null ? ' of '+ids[col.samples[0]==null ? 1 : 0]+' #'+one(col.neighbor) : '')+
                (gap.reason ? ' · '+reasons[gap.reason] : '') :
                paired ? 'Pair '+one(col.pair)+'/'+matched.length+' · '+rangeCount :
                'Deck '+ids[active]+' · Sample '+(i+1)+'/'+cells.length;
            if (gap) note.textContent=detail;
            else {
                const total=paired?matched.length:cells.length;
                const n=paired?one(col.pair):i+1;
                readout(note,paired?'Pair ':'Deck '+ids[active]+' · Sample ',[n,String(total).length],
                    '/'+total+(paired?' · '+rangeCount:''));
            }
            slider.setAttribute('aria-valuetext',[detail,...values.filter(Boolean).map(n=>n.textContent)].join(' · '));
            const focused = document.activeElement;
            before.hidden = gap?.before == null;
            after.hidden = gap?.after == null;
            if (canNavigate() && ((focused===before && before.hidden) || (focused===after && after.hidden)))
                slider.focus({preventScroll:true});
            stripView.hidden=!gap;
            if (gap) {
                const k=col.samples[0]==null?1:0;
                for (const {offset,canvas,caption} of tiles) {
                    const n=col.samples[k]+offset;
                    const sample=result.sequences[k][n];
                    const title=offset<0?'Previous':offset>0?'Next':'Unpaired';
                    caption.textContent=sample?title+' · '+ids[k]+' #'+one(n):'Excerpt edge';
                    canvas.setAttribute('aria-label',caption.textContent);
                    canvas.width=sample?.image?.width || 1;
                    canvas.height=sample?.image?.height || 1;
                    if (sample?.image) canvas.getContext('2d')?.putImageData(sample.image,0,0);
                }
                before.textContent = 'Nearest before · Pair '+one(gap.before);
                after.textContent = 'Nearest after · Pair '+one(gap.after);
            }
        }
        function inspect(index,side) {
            if (!canNavigate()) return;
            const i = Math.max(0, Math.min(cells.length-1,index));
            if (!cells[i] || (side!=null && cells[i].samples[side]==null)) return;
            if (!paired) seek(i);
            else if (cells[i].pair!=null) seek(cells[i].pair);
            else if (inspectGap) {
                const k=cells[i].samples[0]==null?1:0;
                inspectGap(k,cells[i].samples[k]);
                return;
            } else stop?.();
            draw(i);
        }
        function move(direction) {
            if (!ranges.length || !canNavigate()) return;
            if (cueGap) return cueGap(direction===-1,result);
            const i=Number(slider.value), selected=cells[i].range;
            const g = selected ? selected.index+direction : direction===1 ?
                ranges.findIndex(r=>r.first>i) : ranges.findLastIndex(r=>r.first<i);
            inspect((ranges[g] ?? ranges[direction===1?0:ranges.length-1]).first);
        }
        previous.onclick=()=>move(-1);
        next.onclick=()=>move(1);
        function jump(which) {
            if (!canNavigate()) return;
            const pair = cells[Number(slider.value)]?.range?.[which];
            if (pair!=null) seek(pair);
        }
        before.onclick=()=>jump('before');
        after.onclick=()=>jump('after');
        slider.oninput=()=>inspect(Number(slider.value));
        slider.onkeydown=event=>{
            if (event.key!=='Home' || slider.disabled || !canNavigate()) return;
            // The native range emits no input event if it is already at zero.
            event.preventDefault();
            event.stopPropagation();
            inspect(0);
        };
        const sampleColumns=[[],[]];
        if(paired)columns.forEach((c,i)=>c.samples.forEach((n,k)=>{if(n!=null)sampleColumns[k][n]=i;}));
        gap=(side,n)=>draw(sampleColumns[side][n]);
        follow = index => {
            if (!paired && active!==activeDeck()) build();
            draw(paired ? matched[index] : index);
        };
        build();
        draw(paired ? matched[0] : 0);
    }
    return {show,clear,update:index=>follow?.(index),gap:(k,n)=>gap?.(k,n)};
}
