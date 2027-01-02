import {pictureMetrics} from './result-store.js?v=studio110';
import {readout} from './cadence.js?v=studio079';
import {activityHashes} from './engine/framealign.js?v=studio110';

// Durations start at frame zero. Both decks use one explicit timecode clock,
// independent of track averages. Round once to the saved range's millisecond grid.
export function parseAnalysisLength(text, fps) {
    if (text==='') return {seconds:null};
    const value=text.trim();
    const clock=/^(\d{2,}):([0-5]\d):([0-5]\d)(?:([:;])(\d{2})|(\.\d{1,3}0*))?$/.exec(value);
    let seconds, frameMs;
    if (/^\d+$|^\d*\.\d{1,3}0*$/.test(value)) seconds=Number(value);
    else if (clock) {
        const [,hours,minutes,secs,separator,ff,fraction]=clock;
        const totalMinutes=Number(hours)*60+Number(minutes);
        seconds=totalMinutes*60+Number(secs);
        if (fraction) seconds+=Number(fraction);
        if (separator) {
            const rate=Number(fps);
            if (![23.976,24,25,29.97,30,50,59.94,60].includes(rate))
                return {error:'Choose the timecode frame rate, or omit the frame digits.'};
            const nominal=Math.round(rate);
            if (Number(ff)>=nominal) return {error:'At '+rate+' fps, enter frames 00–'+(nominal-1)+'.'};
            let frames=seconds*nominal+Number(ff);
            if (separator===';') {
                if (rate!==29.97 && rate!==59.94)
                    return {error:'Drop-frame timecode needs 29.97 or 59.94 fps. Use :FF for non-drop.'};
                const skip=nominal/15;
                if (totalMinutes%10 && secs==='00' && Number(ff)<skip)
                    return {error:'Drop-frame skips this label. This minute starts at ;0'+skip+'.'};
                frames-=skip*(totalMinutes-Math.floor(totalMinutes/10));
            }
            // Use the exact fractional rate, not the rounded menu label.
            frameMs=frames*(rate===nominal?1000:1001)/nominal;
        }
    } else return {error:'Enter seconds (up to three decimals), HH:MM:SS, HH:MM:SS:FF or HH:MM:SS;FF.'};
    const ms=Math.round(frameMs ?? seconds*1000);
    if (ms<1) return {error:'Enter at least 0.001 seconds, or clear the field to go to the end.'};
    if (!Number.isSafeInteger(ms*1000)) return {error:'This length is too long. Enter a shorter interval.'};
    return {seconds:ms/1000};
}

// Thumbnails are never copied into the report. A weak key lets Clear release the
// descriptor along with its image, including single-source and identical decks.
const hashes = new WeakMap();
function descriptor(image) {
    if (!hashes.has(image)) hashes.set(image, activityHashes(image));
    return hashes.get(image);
}
// The capture buffer is immutable. Cache only scalars, so switching decks,
// printing and exporting never repeat the picture measurements.
const levels = new WeakMap();
function pictureLevels(image) {
    if (levels.has(image)) return levels.get(image);
    const {data} = image, count = data.length / 4;
    // Accumulate around the first pixel to keep uniform fields at zero RMS.
    const yCode = (r,g,b) => 2126*r + 7152*g + 722*b;
    const origin = yCode(data[0],data[1],data[2]);
    let r = 0, g = 0, b = 0, dark = 0, bright = 0, limits = 0, spread = 0, squares = 0;
    for (let k = 0; k < data.length; k += 4) {
        const x = data[k], y = data[k+1], z = data[k+2];
        const low = Math.min(x,y,z), high = Math.max(x,y,z);
        r += x; g += y; b += z;
        if (high <= 16) ++dark;
        if (low >= 239) ++bright;
        if (low === 0 || high === 255) ++limits;
        spread += high-low;
        const code = yCode(x,y,z) - origin;
        squares += code*code;
    }
    const mean = yCode(r,g,b)/count;
    const variance = squares/count - (mean-origin)**2;
    const stats = {rgb:[r/count,g/count,b/count], black:100*dark/count,
        white:100*bright/count, limits:100*limits/count, spread:spread/count,
        luma:mean/10000, contrast:Math.sqrt(Math.max(0,variance))/10000};
    levels.set(image, stats);
    return stats;
}

export async function prepareActivity(sequences, signal) {
    let start = performance.now();
    for (const samples of new Set(sequences)) {
        for (const sample of samples) {
            if (signal.aborted) throw signal.reason;
            descriptor(sample.image);
            pictureLevels(sample.image);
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
    let peak = null, region = null, tiles = 0, changed = 0;
    for (let k = 1; k <= 9; k++) {
        const d = distance(a[k], b[k]);
        if (d == null) continue;
        tiles++;
        if (d >= 16) changed++;
        if (peak == null || d > peak) {
            peak = d;
            region = d ? k : null;
        }
    }
    const gap = bits == null && !tiles ? 'low_contrast' : bits == null ? 'whole_invalid'
        : tiles < 9 ? 'partial_grid' : '';
    return {bits,peak,region,tiles,changed,gap};
}
const percent = bits => bits == null ? '' : bits * 100 / 64;

function withinRGB(data, prev, maxMean) {
    if (data.length !== prev.length) return false;
    const limit = maxMean*3*data.length/4;
    let difference = 0;
    for (let k = 0; k < data.length; k += 4) {
        difference += Math.abs(data[k]-prev[k]) + Math.abs(data[k+1]-prev[k+1]) + Math.abs(data[k+2]-prev[k+2]);
        if (difference > limit) return false;
    }
    return true;
}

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
        const picture = pictureLevels(image);
        const dt = i ? timeUs - samples[i-1].timeUs : 0;
        const irregular = dt > 0 && Math.abs(dt - median) > median * .2;
        // A missed presentation cannot be used to extend a still interval.
        const change = transition(samples,i);
        const adjacent = i > 0 && change.gap !== 'capture' && change.gap !== 'clock';
        const delta = adjacent ? picture.luma - pictureLevels(samples[i-1].image).luma : null;
        const steady = adjacent && !irregular && withinRGB(image.data, samples[i-1].image.data, 1);
        still = steady ? still + dt : 0;
        quiet = steady && change.bits === 0 && change.peak === 0 && change.tiles === 9 ? quiet + dt : 0;
        return {number:i+1, timeUs, ...picture, delta,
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

// A cut needs two stable pictures on each side. An isolated bright
// excursion that returns to the original picture is a flash cue instead.
// Read only captured previews, never alter the match map or fill missing steps.
export function previewScenes(columns, sequences) {
    const cues = [];
    const paired = columns.some(c => Number.isInteger(c.pair));
    function connected(i, key) {
        const left = columns[i-1], right = columns[i];
        if (!left || !right) return false;
        if (paired && (!Number.isInteger(left.pair) || right.pair !== left.pair+1)) return false;
        return (paired ? ['a','b'] : [key]).every(k => {
            const row = right[k];
            if (!row || row.number !== left[k]?.number+1 || row.irregular || interrupted(row)) return false;
            const samples = sequences[k === 'a' ? 0 : 1];
            const old = samples[row.number-2].image, now = samples[row.number-1].image;
            return old.width === now.width && old.height === now.height;
        });
    }
    const stable = row => row.bits != null && row.bits <= 12 && row.tiles >= 5 &&
        row.peak <= 20 && Math.abs(row.delta) <= 12;
    for (let i=1; i+1<columns.length; i++) {
        const c = columns[i];
        for (const [side,key] of ['a','b'].entries()) {
            const row = c[key];
            if (!row || !connected(i,key) || !connected(i+1,key)) continue;
            const prev = columns[i-1][key], next = columns[i+1][key];
            const pixels = r => sequences[side][r.number-1].image.data;
            let kind;
            if (row.delta >= 40 && next.delta <= -40 && withinRGB(pixels(prev),pixels(next),8))
                kind = 'flash';
            else if (row.bits >= 20 && row.changed >= 5 && connected(i-1,key) &&
                     stable(prev) && stable(next) && !withinRGB(pixels(prev),pixels(row),24))
                kind = 'cut';
            else continue;
            const last = cues.at(-1);
            if (last?.first === i && last.kind === kind) last.decks = 'both';
            else cues.push({kind,decks:key,first:i,end:i+1,points:1,scope:paired?'paired':'single'});
        }
    }
    return cues;
}

// Review each recording on its own clock. A missing pair leaves a hole in
// the other clock, but never deletes the picture we actually captured.
export function previewMarkers(columns, sequences) {
    const markers = [];
    const comparing = columns.some(c => Number.isInteger(c.pair));
    for (const [side,deck] of ['a','b'].entries()) {
        const other = side ? 'a' : 'b';
        const track = [];
        columns.forEach((column,index) => {
            if (column[deck]) track.push({[deck]:column[deck],index});
        });
        if (!track.length) continue;
        const row = i => track[i][deck];
        const image = i => sequences[side][row(i).number-1].image;
        function range(start,end) {
            const first = track[start].index, last = track[end-1].index;
            return {first,last,firstSample:row(start).number,lastSample:row(end-1).number,
                startUs:row(start).timeUs,lastUs:row(end-1).timeUs,
                otherStartUs:columns[first][other]?.timeUs ?? null,
                otherLastUs:columns[last][other]?.timeUs ?? null};
        }
        const mark = (kind,start,end,evidence,earlier) =>
            markers.push({kind,deck,...range(start,end),evidence,earlier});
        if (comparing) {
            for (let i=0; i<track.length;) {
                if (!unpaired(columns[track[i].index])) { i++; continue; }
                const start = i++;
                while (i<track.length && unpaired(columns[track[i].index]) &&
                    !interrupted(row(i)) && !row(i).irregular) i++;
                mark('unpaired',start,i,'No accepted partner for these samples');
            }
        }

        const cues = new Map(previewScenes(track,sequences).map(c => [c.first,c.kind]));
        const edge = i => i>0 && (row(i).irregular || interrupted(row(i)) ||
            image(i).width !== image(i-1).width || image(i).height !== image(i-1).height);
        const seen = new Map();
        // Short moving shots only. Index by three whole-frame hashes, then
        // verify every retained picture including the intervening samples.
        function shot(start,end) {
            const count = end-start;
            if (count<3 || count>300 || row(end-1).timeUs-row(start).timeUs>10000000) return;
            const keys = [start,start+Math.floor(count/2),end-1].map(i => descriptor(image(i))[0]);
            if (keys.some(x => x==null)) return;
            let moving = false;
            for (let i=start+1; i<end; ++i) {
                if (!withinRGB(image(start).data,image(i).data,3)) { moving=true; break; }
            }
            if (!moving) return;
            const key = [count,...keys].join('/');
            const old = seen.get(key);
            seen.set(key,start);
            if (old===undefined || old+count>=start) return;
            for (let j=0; j<count; ++j) {
                const a = old+j, b = start+j;
                const dt = (row(a).timeUs-row(old).timeUs)-(row(b).timeUs-row(start).timeUs);
                const bits = distance(descriptor(image(a))[0],descriptor(image(b))[0]);
                if (Math.abs(dt)>2000 || bits==null || bits>6 ||
                    !withinRGB(image(a).data,image(b).data,8)) return;
            }
            mark('repeat',start,end,count+' previews in order · ≤6 changed hash bits and ≤8 mean RGB difference per picture',
                range(old,old+count));
        }
        let start = 0, dark = 0, opening = null, cuts = 0;
        for (let i=0; i<track.length; ++i) {
            const r = row(i);
            if (edge(i)) {
                mark('gap',i-1,i,interrupted(r) ? (r.gap==='capture' ? 'Capture interrupted' : 'Clock discontinuity')
                    : r.irregular ? 'Irregular sample interval' : 'Preview size changed');
                seen.clear();
                start=i; dark=0; opening=null; cuts=0;
            }
            const kind = cues.get(i);
            if (kind) {
                mark(kind,i,i+1,kind==='cut' ? r.bits+'/64 hash bits changed · '+r.changed+' active regions'
                    : 'Brightened by '+r.delta.toFixed(1)+' luma codes then returned');
                if (kind==='cut') { shot(start,i); start=i; cuts++; }
            } else if (i>0 && i+1<track.length && !edge(i) && !edge(i+1) &&
                       r.bits>=20 && r.changed>=5 && row(i+1).bits>=20 && row(i+1).changed>=5 &&
                       !withinRGB(image(i-1).data,image(i).data,24) &&
                       withinRGB(image(i-1).data,image(i+1).data,8)) {
                mark('insert',i,i+1,'One different preview between similar pictures');
            }
            // A section bracketed by sustained black with an internal cut
            // merits a look. It cannot identify an advertisement.
            if (nearBlack(r)) {
                if (++dark===2 && opening!==null && cuts && row(i-1).timeUs-row(opening).timeUs>=1000000) {
                    mark('break',opening,i-1,'Near black on both sides · interior cuts '+cuts);
                }
            } else {
                if (dark>=2) { opening=i; cuts=0; }
                dark=0;
            }
        }
        shot(start,track.length);
    }
    return markers.sort((a,b) => a.first-b.first);
}

export function markerRows(markers) {
    const rows = ['cue,deck,first_sample,last_sample,first_us,last_us,other_first_us,other_last_us,earlier_first_us,earlier_last_us,evidence'];
    for (const m of markers) rows.push([m.kind,m.deck.toUpperCase(),m.firstSample,m.lastSample,m.startUs,m.lastUs,
        m.otherStartUs,m.otherLastUs,m.earlier?.startUs,m.earlier?.lastUs,m.evidence].join(','));
    return rows;
}

// Only offer a look at B when matching pictures bracket a real A clock
// gap and continuous B samples cross the same elapsed interval. An extra B
// picture in an ordinary rate conversion alone does not imply a missing A.
export function alternateRange(columns,m,result) {
    if (m.kind!=='unpaired' || m.deck!=='b' || result.seek ||
        result.metadata?.some(t=>t?.overview) || result.skipped?.[1] || result.partial?.some(Boolean)) return null;
    const left=columns[m.first-1], right=columns[m.last+1];
    if (!Number.isInteger(left?.pair) || right?.pair!==left.pair+1 ||
        right.a.number!==left.a.number+1 || right.a.gap!=='clock' ||
        left.a.timeUs>=right.a.timeUs || left.b.timeUs>=right.b.timeUs) return null;
    const elapsed=right.a.timeUs-left.a.timeUs;
    for (let i=m.first;i<=m.last+1;i++) {
        const c=columns[i], b=c.b;
        if (!b || (i<=m.last && c.a) || interrupted(b) || b.irregular ||
            b.number!==columns[i-1].b.number+1 || b.timeUs<=columns[i-1].b.timeUs) return null;
    }
    if (Math.abs(right.b.timeUs-left.b.timeUs-elapsed)>Math.max(2,elapsed*.02)) return null;
    return {beforeUs:left.a.timeUs,afterUs:right.a.timeUs,available:m.last-m.first+1};
}

function markerPanel(panel, columns, result, seek, saveRows) {
    const markers = previewMarkers(columns,result.sequences);
    editPanel(panel,markers,columns,result,seek,saveRows);
    if (!markers.length) return;
    const labels = {repeat:'Possible repeat',break:'Possible break',insert:'Brief change',
        flash:'Flash cue',cut:'Cut cue',gap:'Sampling gap',unpaired:'Unpaired'};
    const box = add(panel,'details','pv-review');
    add(box,'summary','','Review markers · '+markers.length);
    const tools = add(box,'div','pa-controls');
    const filter = add(tools,'select');
    filter.setAttribute('aria-label','Review marker type');
    add(filter,'option','','All markers').value='';
    for (const [key,label] of Object.entries(labels)) {
        const count = markers.filter(m => m.kind===key).length;
        if (count) add(filter,'option','',label+' · '+count).value=key;
    }
    let list = markers, index = 0;
    function button(parent,label,action) {
        const b = add(parent,'button','',label);
        b.type='button'; b.onclick=action;
        return b;
    }
    const prev = button(tools,'Previous',()=>show(index-1));
    const next = button(tools,'Next',()=>show(index+1));
    const info = add(box,'div','pv-channel');
    info.setAttribute('aria-live','polite');
    const buttons = add(box,'div','pa-controls');
    const preview = add(box,'figure','pv-unpaired');
    const canvas = add(preview,'canvas');
    const caption = add(preview,'figcaption');
    function jump(i) {
        seek(i);
        preview.hidden = !result.pairs.length || !unpaired(columns[i]);
        if (preview.hidden) return;
        // Never move the A/B monitor to a different pair for a missing partner.
        const deck = list[index].deck, sample = columns[i][deck];
        const image = result.sequences[deck==='a'?0:1][sample.number-1].image;
        canvas.width=image.width; canvas.height=image.height;
        canvas.getContext('2d')?.putImageData(image,0,0);
        caption.textContent=deck.toUpperCase()+' · '+seconds(sample.timeUs)+' · Unpaired preview';
    }
    const earlier = button(buttons,'Earlier shot',()=>jump(list[index].earlier.first));
    button(buttons,'Show start',()=>jump(list[index].first));
    const end = button(buttons,'Show end',()=>jump(list[index].last));
    if (saveRows) button(buttons,'Save all markers',()=>saveRows(markerRows(markers),'videobench-markers.csv'));
    const time = (a,b) => (a==null ? 'unpaired' : seconds(a))+(a===b ? '' : ' – '+(b==null ? 'unpaired' : seconds(b)));
    function show(i) {
        index=i;
        const m = list[i];
        prev.disabled=i===0; next.disabled=i===list.length-1;
        earlier.hidden=!m.earlier; end.disabled=m.first===m.last; preview.hidden=true;
        info.replaceChildren();
        add(info,'strong','',(i+1)+' / '+list.length+' · '+labels[m.kind]+' · '+m.deck.toUpperCase());
        add(info,'p','',time(m.startUs,m.lastUs)+' · '+m.evidence);
        const alternate=alternateRange(columns,m,result);
        if (alternate) add(info,'p','', 'Check B for the gap in A between '+seconds(alternate.beforeUs)+
            ' and '+seconds(alternate.afterUs)+'. '+alternate.available+' extra B previews lie between two matches. Verify the originals before using any replacement.');
        if (m.earlier) add(info,'p','','Earlier shot · '+time(m.earlier.startUs,m.earlier.lastUs));
        if (result.pairs.length) {
            add(info,'p','',(m.deck==='a'?'B':'A')+' endpoints · '+time(m.otherStartUs,m.otherLastUs));
            if (m.otherStartUs==null || m.otherLastUs==null)
                add(info,'p','','Unpaired pictures appear here. The monitor stays on the last pair.');
        }
    }
    filter.onchange=()=>{ list=filter.value ? markers.filter(m => m.kind===filter.value) : markers; show(0); };
    add(box,'p','','Sampled pictures only. Repeats and breaks are clues, never confirmed ads. Nothing is removed.');
    show(0);
}

const nearBlack = row => row?.black >= 98;
const stillFlag = row => row?.still >= .5;

// Input is the existing previewSeries columns, including single-deck samples.
// A B-only observation is a place to inspect, never a diagnosis of encoder failure.
export function previewIntervals(columns) {
    const runs = [];
    let startA, startB;
    const active = new Map();
    const broken = row => row?.irregular || interrupted(row);
    for (const [i,c] of columns.entries()) {
        const prev = columns[i-1];
        const adjacent = key => !broken(c[key]) && c[key].number === prev?.[key]?.number+1 &&
            c[key].timeUs > prev[key].timeUs;
        const paired = !!(c.a && c.b && Number.isInteger(c.pair));
        const continuous = paired && Number.isInteger(prev?.pair) && c.pair===prev.pair+1 &&
            adjacent('a') && adjacent('b');
        // A still flag looks back over 500 ms on its own clock. Require that
        // much uninterrupted paired history on BOTH clocks before comparing.
        if (!continuous) {
            startA=c.a?.timeUs;
            startB=c.b?.timeUs;
        }
        const observed = {
            nearBlack:[nearBlack(c.a),nearBlack(c.b)],
            still:[stillFlag(c.a),stillFlag(c.b)],
        };
        for (const [kind,[a,b]] of Object.entries(observed)) {
            if (!a && !b) { active.delete(kind); continue; }
            const decks = a && b ? 'both' : a ? 'a' : 'b';
            let scope = 'paired';
            if (!paired) scope = 'unpaired';
            else if (kind==='still' && (c.a.timeUs-startA<500000 || c.b.timeUs-startB<500000))
                scope = 'insufficient_history';
            const last=active.get(kind);
            const sides=a && b ? ['a','b'] : [decks];
            const join = last && last.end===i && last.decks===decks && last.scope===scope &&
                (paired ? continuous : sides.every(adjacent));
            const run=join ? last : {kind,scope,decks,first:i,points:0,
                aStartUs:c.a?.timeUs ?? null,bStartUs:c.b?.timeUs ?? null};
            if (!join) { active.set(kind,run); runs.push(run); }
            run.end=i+1;
            run.points++;
            run.aLastUs=c.a?.timeUs ?? null;
            run.bLastUs=c.b?.timeUs ?? null;
        }
    }
    return runs;
}

// Keep only one interval visible at a time. Playback updates the graph cursors,
// never the selected interval, its text or the layout of this disclosure.
function intervalPanel(panel, actions, columns, runs, seek, single, scenes=false) {
    const labels = scenes ? {cut:'Cut cue',flash:'Flash cue'} : {nearBlack:'Near black', still:'Still'};
    const counts = Object.keys(labels).map(kind => runs.filter(run => run.kind === kind));
    const title = scenes ? 'Scene cues · Cuts '+counts[0].length+' · Flashes '+counts[1].length
        : 'Intervals · Near black '+counts[0].length+' · Still '+counts[1].length;
    const toggle = add(actions,'button',scenes ? 'pv-scenes' : 'pv-intervals',title+' ▾');
    const box = add(panel,'div');
    box.id = scenes ? 'pv-scene-list' : 'pv-interval-list';
    box.hidden = true;
    toggle.type = 'button';
    toggle.setAttribute('aria-controls',box.id);
    toggle.setAttribute('aria-expanded','false');
    toggle.onclick = () => {
        box.hidden = !box.hidden;
        toggle.setAttribute('aria-expanded',String(!box.hidden));
        toggle.textContent = title+(box.hidden ? ' ▾' : ' ▴');
    };
    if (!single) {
        for (const group of counts) {
            if (!group.length) continue;
            const paired = group.filter(run => run.scope === 'paired');
            const count = deck => paired.filter(run => run.decks === deck).length;
            const unpaired = group.filter(run => run.scope === 'unpaired').length;
            add(box,'p','',labels[group[0].kind]+' · Both '+count('both')+' · A only '+count('a')+
                ' · B only '+count('b')+' · Unpaired '+unpaired+
                (group[0].kind === 'still' ? ' · Short history '+(group.length-paired.length-unpaired) : ''));
        }
    }
    const controls = add(box,'div','pa-controls');
    const info = add(box,'div','pv-channel');
    info.setAttribute('aria-live','polite');
    let index = 0;
    function button(text, action) {
        const el = add(controls,'button','',text);
        el.type = 'button';
        el.onclick = action;
        return el;
    }
    const previous = button('Previous', () => show(index-1));
    const next = button('Next', () => show(index+1));
    if (scenes) button('Before', () => seek(runs[index].first-1));
    button(scenes ? 'Show cue' : 'Go to start', () => seek(runs[index].first));
    const end = button(scenes ? 'After' : 'Go to end', () => seek(scenes ? runs[index].first+1 : runs[index].end-1));
    function show(i) {
        index = i;
        const run = runs[i], first = columns[run.first], last = columns[run.end-1];
        const where = run.decks === 'both' ? 'Both' : run.decks.toUpperCase();
        const label = single ? where : run.scope === 'paired' ? where+(run.decks === 'both' ? '' : ' only')
            : (run.scope === 'unpaired' ? 'Unpaired' : 'Short history')+' · '+where;
        previous.disabled = i === 0;
        next.disabled = i === runs.length-1;
        end.disabled = !scenes && run.points === 1;
        info.replaceChildren();
        add(info,'strong','', (i+1)+' / '+runs.length+' · '+labels[run.kind]+' · '+label);
        const range = (x,y) => run.points === 1 ? x : x+'–'+y;
        for (const key of ['a','b']) {
            const a = first[key], b = last[key];
            if (!a) {
                if (!single) add(info,'p','',key.toUpperCase()+' · No paired sample');
                continue;
            }
            add(info,'p','',key.toUpperCase()+' #'+range(a.number,b.number)+' · '+
                range(seconds(a.timeUs),seconds(b.timeUs)) + (scenes ?
                    ' · '+(a.bits == null ? 'No hash' : a.bits+'/64 bits')+' · ΔY '+a.delta.toFixed(1) : ''));
        }
    }
    show(0);
    if (scenes) {
        add(box,'p','','Check the pictures before and after each cue. A flash lasts one preview sample. Seek timing and missed frames can hide changes.');
        return;
    }
    add(box,'p','','Ranges show the first and last flagged preview samples. Static scenes and fades can be intentional.');
    if (!single) add(box,'p','','Still comparisons need 0.5 s of continuous pairs on both decks. Short history and unpaired marks are observations only. Unpaired samples move the graph cursor only.');
}

const mint = '#90fbd5', amber = '#ffb57a';
const lanes = (key, decimals, alert) => ['a', 'b'].map((id,n) => ({
    deck:id, label:id.toUpperCase(), color:n ? amber : mint, dashed:!!n,
    read:c => c[id]?.[key], warn:c => c[id] && alert?.(c[id]), decimals,
}));
const cards = [
    {title:'RGB PSNR', unit:'dB', floor:0, ceiling:60, lines:[
        {label:'',color:mint,read:c => c.psnr,decimals:2}]},
    {title:'Color shift', unit:'B − A', symmetric:true, lines:
        ['R','G','B'].map((label,i) => ({label, color:['#ff988e','#99f1b0','#82c5ff'][i],
            read:c => c.shift?.[i], decimals:1}))},
    {title:'Time offset', unit:'ms', symmetric:true, lines:[
        {label:'B − A',color:'#c3adff',read:c => c.offset,decimals:1}]},
    {title:'Near black', unit:'%', floor:0, ceiling:100, lines:lanes('black', 1, nearBlack)},
    {title:'Still run', unit:'s', floor:0, ceiling:.5, lines:lanes('still', 2, stillFlag)},
    {title:'Cadence', unit:'ms', floor:0, ceiling:1, lines:lanes('step', 1, s => s.irregular)},
];
const pictureCards = [
    {title:'Mean luma', unit:'code', floor:0, ceiling:255, lines:lanes('luma', 1)},
    {title:'RMS contrast', unit:'code', floor:0, ceiling:128, lines:lanes('contrast', 1)},
    {title:'Luma change', unit:'Δ code', symmetric:true, lines:lanes('delta', 1)},
    {title:'Color spread', unit:'code', floor:0, ceiling:10, lines:lanes('spread', 1)},
    {title:'Near white', unit:'%', floor:0, ceiling:100, lines:lanes('white', 1)},
    {title:'RGB limits', unit:'%', floor:0, ceiling:100, lines:lanes('limits', 1)},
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
const unpaired = c => c.pair === undefined && !c.independent;
const interrupted = row => row?.gap === 'clock' || row?.gap === 'capture';

// A hover is a temporary probe. Only a deliberate press, drag or keyboard
// change moves the monitor. Touch users can still pan the page vertically.
function probe(chart, locate, seek, inspect) {
    function index(e) {
        const box = chart.getBoundingClientRect();
        return locate(Math.min(1,Math.max(0,(e.clientX-box.left)/box.width)));
    }
    chart.onpointerdown = e => {
        if (!e.isPrimary || e.button !== 0) return;
        chart.setPointerCapture(e.pointerId);
        seek(index(e));
    };
    chart.onpointermove = e => {
        if (!e.isPrimary) return;
        if (chart.hasPointerCapture(e.pointerId)) seek(index(e));
        else if (!e.buttons && e.pointerType === 'mouse') inspect(index(e));
    };
    chart.onpointerleave = chart.onpointercancel = () => inspect(null);
}

function dot(chart,color) {
    const marker = add(chart,'i','pv-dot');
    marker.style.color = color;
    marker.setAttribute('aria-hidden','true');
    return fraction => {
        marker.hidden = fraction == null;
        if (!marker.hidden) marker.style.top = fraction*100+'%';
    };
}

function trace(grid, card, columns, seek, inspect) {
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
        if (unpaired(c) || interrupted(c.a) || interrupted(c.b)) {
            ctx.fillStyle = unpaired(c) ? '#ffba7638' : '#ff82762e';
            ctx.fillRect(i*step,0,Math.max(step,2),h);
        }
    });
    let hi = card.symmetric ? 1 : card.ceiling;
    for (const line of card.lines) for (const column of columns) {
        const value = line.read(column);
        if (Number.isFinite(value)) hi = Math.max(hi, Math.abs(value));
    }
    const lo = card.symmetric ? -hi : card.floor;
    const y = v => 11 + (h-22)*(hi-Math.min(v,hi))/(hi-lo);
    ctx.strokeStyle = '#91b9cd88'; ctx.lineWidth = 2;
    ctx.lineJoin = ctx.lineCap = 'round';
    ctx.beginPath(); ctx.moveTo(0,y(0)); ctx.lineTo(w,y(0)); ctx.stroke();
    const display = add(el, 'div', 'pv-values');
    const counters = card.lines.map(line => {
        const counter = add(display, 'span');
        const digits = columns.reduce((w,c)=>Math.max(w,labelFor(line.read(c),line.decimals).length),1);
        counter.style.color = line.color;
        ctx.lineWidth = 5; ctx.strokeStyle = line.color; ctx.fillStyle = line.color;
        ctx.setLineDash(line.dashed ? [18,16] : []);
        let linked = false;
        ctx.beginPath();
        columns.forEach((column,i) => {
            const value = line.read(column);
            if (!valid(value)) { linked = false; return; }
            const x = (i+.5)*step;
            const gap = line.deck ? interrupted(column[line.deck]) : interrupted(column.a) || interrupted(column.b);
            // Keep observations in unpaired columns visible as isolated points.
            // Never imply a transition to or from an unmatched sample.
            const join = linked && !unpaired(column) && !gap && value !== Infinity;
            if (join) ctx.lineTo(x,y(value));
            else ctx.moveTo(x,y(value));
            if (!join || line.warn?.(column)) ctx.fillRect(x-6,y(value)-4,12,8);
            if (line.warn?.(column)) ctx.fillRect(i*step, h-6, Math.max(2,step), 6);
            linked = !unpaired(column) && value !== Infinity;
        });
        ctx.stroke();
        const point = dot(chart,line.color);
        return (column) => {
            const value = line.read(column);
            readout(counter,line.label ? line.label+' ' : '',[labelFor(value,line.decimals),digits]);
            counter.classList.toggle('pv-warn', !!line.warn?.(column));
            point(valid(value) ? y(value)/h : null);
        };
    });
    const scale = add(chart, 'span', 'pv-scale');
    scale.textContent = labelFor(hi, hi < 10 ? 1 : 0);
    probe(chart, f => Math.min(columns.length-1,Math.floor(f*columns.length)),seek,inspect);
    return column => counters.forEach(update => update(column));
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
function activityPlots(panel, columns, seek, settings, save, inspect) {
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
        const button = add(switches,'button','pa-save','Save readings ↓');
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
        const stampWidth = Math.max(8, seconds(end).length);
        const deltaWidth = rows.reduce((width,row)=>Math.max(width,row.step?.toFixed(1).length || 0),0);
        const chart = add(el,'div','pa-chart');
        const plot = add(chart,'div','pa-surface');
        // The ruler uses the actual endpoints of each source clock. The
        // individual metric cards below use ordered comparison columns.
        const axis = add(chart,'div','pa-axis');
        axis.setAttribute('aria-hidden','true');
        const places = end-start < 1000000 ? 3 : 2;
        for (const us of [start,end]) add(axis,'span','',(us/1e6).toFixed(places)+'s');
        const canvas = add(plot,'canvas');
        canvas.setAttribute('aria-hidden','true');
        const w = canvas.width = 960, h = canvas.height = 185;
        const ctx = canvas.getContext('2d');
        const scale = add(chart,'span','pv-scale');
        const wholeDot = dot(plot,mint), peakDot = dot(plot,amber);
        const height = v => 0.92 - 0.80*Math.min(1,v/(settings.detail ? 8 : 64));
        const readings = add(el,'div','pv-values');
        const whole = add(readings,'span','pa-whole');
        const region = add(readings,'span','pa-peak');
        function bits(el,label,value) {
            const known=value!=null;
            readout(el,label,[known?value:'—',2],[known?(value===1?' bit':' bits'):'',5],
                [known?' · ':'',3],[known?percent(value).toFixed(2)+'%':'',7]);
        }
        const detail = add(el,'div','pa-note');
        function paint() {
            const limit = settings.detail ? 8 : 64;
            scale.textContent = !settings.whole && !settings.peak ? 'Traces off' :
                !ctx ? 'Readout only' : limit+' bits · '+percent(limit)+'%'+(settings.detail ? ' cap' : '');
            if (!ctx) return;
            ctx.clearRect(0,0,w,h);
            ctx.lineJoin = ctx.lineCap = 'round';
            rows.forEach((row,k) => {
                const x = w*position(row);
                if (interrupted(row) && k > 0) {
                    const prev = w*position(rows[k-1]);
                    ctx.fillStyle = '#ff827639';
                    ctx.fillRect(prev,0,Math.max(x-prev,2),h);
                }
                if (unpaired(columns[indices[k]])) {
                    const left = k ? (x+w*position(rows[k-1]))/2 : 0;
                    const right = k+1<rows.length ? (x+w*position(rows[k+1]))/2 : w;
                    ctx.fillStyle = '#ffba7638';
                    ctx.fillRect(left,0,Math.max(right-left,2),h);
                }
            });
            for (const [toggle,field,color] of [['peak','peak',amber],['whole','bits',mint]]) {
                if (!settings[toggle]) continue;
                ctx.setLineDash(toggle==='peak' ? [15,12] : []);
                ctx.strokeStyle = ctx.fillStyle = color;
                ctx.lineWidth = 4.5;
                let connected = false;
                ctx.beginPath();
                for (const [k,row] of rows.entries()) {
                    const v = row[field];
                    if (v == null) { connected = false; continue; }
                    const x = w*position(row), y = h*height(v);
                    const paired = !unpaired(columns[indices[k]]);
                    const join = connected && paired && indices[k] === indices[k-1]+1;
                    if (join) ctx.lineTo(x,y);
                    else ctx.moveTo(x,y);
                    if (!join || v > limit) ctx.fillRect(x-5,y-4,10,8);
                    connected = paired;
                }
                ctx.stroke();
            }
        }
        painters.push(paint);
        paint();
        probe(chart, fraction => {
            const time = start + fraction*(end-start);
            // Nearest retained timestamp, including uneven spacing and holes.
            let left = 0, right = rows.length-1;
            while (left < right) {
                const mid = (left+right) >>> 1;
                if (rows[mid].timeUs < time) left = mid+1;
                else right = mid;
            }
            if (left && time-rows[left-1].timeUs <= rows[left].timeUs-time) left--;
            return indices[left];
        },seek,inspect);
        updates.push(c => {
            const row = c[key];
            chart.classList.toggle('pa-no-cursor',!row);
            if (row) chart.style.setProperty('--playhead',position(row)*100+'%');
            readout(clock,[row ? seconds(row.timeUs) : 'Unpaired',stampWidth],
                [row?.step?' · ':'',3],[row?.step?row.step.toFixed(1)+' ms':'',deltaWidth+3]);
            wholeDot(ctx && settings.whole && row?.bits != null ? height(row.bits) : null);
            peakDot(ctx && settings.peak && row?.peak != null ? height(row.peak) : null);
            whole.hidden = !settings.whole;
            region.hidden = !settings.peak;
            bits(whole,'Whole ',row?.bits);
            bits(region,'Peak ',row?.peak);
            detail.textContent = row ? [missing[row.gap],
                settings.peak && row.region ? 'Region '+row.region+' of 9' : '',
                settings.peak && row.gap === 'partial_grid' ? row.tiles+' valid' : '',
                row.quiet >= .25 ? 'Quiet '+row.quiet.toFixed(2)+' s' : ''].filter(Boolean).join(' · ') : '';
        });
    }
    return column => { current = column; updates.forEach(update => update(column)); };
}

// Pick only retained source pictures. Prefer a playable pair in each
// ten-second window, but keep an unpaired window available for graph review.
export function previewThumbnails(columns, key, startUs=0) {
    const picks = [];
    let previous = -1;
    for (const [i,column] of columns.entries()) {
        const row = column[key];
        if (!row || !Number.isSafeInteger(row.timeUs) || row.timeUs < startUs) continue;
        const bucket = Math.floor((row.timeUs-startUs)/10000000);
        if (bucket > previous) {
            picks.push(i);
            previous = bucket;
        } else if (bucket === previous && unpaired(columns[picks.at(-1)]) && !unpaired(column)) {
            picks[picks.length-1] = i;
        }
    }
    return picks;
}

// At most six small canvases per deck. Changing pages replaces them, and
// playback moves only the selection. No strings, files or new media decodes.
function filmstrip(panel, columns, result, seek, empty) {
    const tracks = ['a','b'].map((key,side) => ({
        key,side,picks:previewThumbnails(columns,key,result.starts?.[key]),
    })).filter(track => track.picks.length);
    const box = add(panel,'details','pv-filmstrip');
    const counts = tracks.map(t => t.key.toUpperCase()+' '+t.picks.length);
    add(box,'summary','','Filmstrip · 10 s steps · '+counts.join(' · '));
    const pages = [];
    let current = 0;
    for (const {key,side,picks} of tracks) {
        const deck = key.toUpperCase();
        const row = add(box,'div','pv-film-row');
        add(row,'strong','',deck);
        const prev = add(row,'button','pv-film-prev','‹');
        const tiles = add(row,'div','pv-film-tiles');
        const next = add(row,'button','pv-film-next','›');
        prev.type = next.type = 'button';
        prev.setAttribute('aria-label','Previous thumbnails on deck '+deck);
        next.setAttribute('aria-label','Next thumbnails on deck '+deck);
        let start = 0;
        const size = 6;
        function page(offset) {
            start = offset;
            prev.disabled = start === 0;
            next.disabled = start+size >= picks.length;
            empty(tiles);
            const source = document.createElement('canvas');
            const ctx = source.getContext('2d');
            for (const index of picks.slice(start,start+size)) {
                const sample = columns[index][key];
                const image = result.sequences[side][sample.number-1].image;
                const tile = add(tiles,'button','pv-film-frame');
                tile.type = 'button';
                const screen = add(tile,'canvas');
                screen.width = 112;
                screen.height = 63;
                screen.setAttribute('aria-hidden','true');
                const out = screen.getContext('2d');
                if (ctx && out) {
                    source.width = image.width;
                    source.height = image.height;
                    ctx.putImageData(image,0,0);
                    const scale = Math.min(112/image.width,63/image.height);
                    const w = image.width*scale, h = image.height*scale;
                    out.drawImage(source,(112-w)/2,(63-h)/2,w,h);
                } else screen.hidden = true;
                const stamp = (result.seek ? '≈' : '')+seconds(sample.timeUs);
                const extra = unpaired(columns[index]) ? ' · Unpaired' : '';
                add(tile,'span','',stamp+extra);
                tile.setAttribute('aria-label','Deck '+deck+' sample '+sample.number+' · '+stamp+extra);
                tile.onclick = () => seek(index);
            }
            source.width = 0;
            tiles.scrollLeft = 0;
            mark();
        }
        function mark() {
            for (const [n,tile] of Array.from(tiles.children).entries()) {
                const active = picks[start+n] === current ? 'true' : 'false';
                if (tile.getAttribute('aria-current') !== active) tile.setAttribute('aria-current',active);
            }
        }
        prev.onclick = () => page(start-size);
        next.onclick = () => page(start+size);
        pages.push({mark,open:()=>page(start),close:()=>empty(tiles)});
    }
    add(box,'p','','Times show available previews from each deck. Empty windows are skipped. Unpaired pictures move the graphs only.');
    box.ontoggle = () => pages.forEach(p => box.open ? p.open() : p.close());
    return index => {
        current = index;
        if (box.open) pages.forEach(p => p.mark());
    };
}

export function mountPreview(panel, save, saveRows, seekTime) {
    const settings = {whole:true,peak:true,detail:false,picture:false};
    let render = null, current = [], measured;
    function empty(container) {
        // Release backing stores before allocating the next set on mobile.
        for (const screen of container.querySelectorAll('canvas')) screen.width = 0;
        container.replaceChildren();
    }
    function clear() {
        render = null;
        current = [];
        measured = null;
        panel.hidden = true;
        empty(panel);
    }
    function show(result, visit) {
        clear();
        const single = !result.pairs.length;
        const side = result.side ? 'b' : 'a';
        const name = side.toUpperCase();
        const {columns, matched} = single ? {
            columns:scan(result.sequences[result.side]).map(sample => ({[side]:sample, independent:true})), matched:[]
        } : previewSeries(result);
        const perDeck = list => single ? list.map(card => ({...card, lines:[card.lines[result.side]]})) : list;
        const overview = single ? [
            {title:'Mean RGB',unit:'code',floor:0,ceiling:255,
             lines:['R','G','B'].map((label,i) => ({label,color:['#ff988e','#99f1b0','#82c5ff'][i],
                 read:c=>c[side].rgb[i],decimals:1}))},
            ...perDeck(cards.slice(3))
        ] : cards;
        if (!columns.length) return;
        current = columns;
        measured = result;
        const markFilm = filmstrip(panel,columns,result,seek,empty);
        markerPanel(panel,columns,result,seek,saveRows);
        const activity = activityPlots(panel, columns, seekGraph, settings, single ? null : save, inspect);
        const top = add(panel, 'div', 'pv-head');
        add(top, 'h2', '', single ? 'Deck '+name+' measurements' : 'Preview measurements');
        const modes = add(top, 'div', 'pa-controls pv-modes');
        modes.setAttribute('role', 'group');
        modes.setAttribute('aria-label', 'Preview graphs');
        const main = add(modes, 'button', 'pv-overview', 'Overview');
        const picture = add(modes, 'button', 'pv-picture', 'Picture levels');
        main.type = picture.type = 'button';
        const cursor = add(top, 'span', 'pv-index');
        const digits = String(columns.length).length;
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
        function seekGraph(i) {
            const {a,b,pair} = columns[i];
            if (!single && pair === undefined) {
                const sample = a ?? b;
                seekTime?.(a ? 0 : 1, sample.timeUs, sample.number-1);
            }
            seek(i);
        }
        scrubber.oninput = () => seekGraph(Number(scrubber.value)-1);
        let traces;
        function choose(showPicture, index) {
            settings.picture = showPicture;
            main.setAttribute('aria-pressed', String(!showPicture));
            picture.setAttribute('aria-pressed', String(showPicture));
            empty(grid);
            const channels = showPicture ? perDeck(pictureCards) : overview;
            traces = channels.map(card => trace(grid, card, columns, seekGraph, inspect));
            draw(index);
        }
        main.onclick = () => { if (settings.picture) choose(false, Number(scrubber.value)-1); };
        picture.onclick = () => { if (!settings.picture) choose(true, Number(scrubber.value)-1); };
        function inspect(i) {
            draw(i ?? Number(scrubber.value)-1, i !== null);
        }
        function draw(i, hovering = false) {
            const c = columns[i];
            panel.classList.toggle('pv-inspecting', hovering);
            activity(c);
            grid.style.setProperty('--playhead', ((i+.5)*100/columns.length) + '%');
            if (single) readout(cursor,'Sample ',[i+1,digits],' · ',
                [seconds(c[side].timeUs),seconds(columns.at(-1)[side].timeUs).length]);
            else {
                const width=Math.max(8,5+digits);
                const heading=c.pair===undefined ? [['Unpaired',width]] : ['Pair ',[c.pair+1,width-5]];
                readout(cursor,...heading,' · A ',[c.a?.number ?? '—',digits],' / B ',[c.b?.number ?? '—',digits]);
            }
            if (!hovering) {
                markFilm(i);
                scrubber.value = String(i+1);
                scrubber.setAttribute('aria-valuetext',cursor.textContent+' · '+
                    ['a','b'].filter(k=>c[k]).map(k=>k.toUpperCase()+' '+seconds(c[k].timeUs)).join(' · '));
            }
            for (const write of traces) write(c);
        }
        const approximate = result.seek ? 'Approximate seek timing. ' : '';
        add(panel, 'p', '', approximate + (single ? 'Drag a trace to move the monitor. These readings describe only deck '+name+'.' : 'Drag to seek · A solid / B dashed · Gold seeks one deck · Red marks gaps.'));
        const runs = previewIntervals(columns);
        const scenes = previewScenes(columns,result.sequences);
        // Keep the expanded plots on the same measured cut and flash cues.
        for (const {first,kind,decks} of scenes) for (const k of ['a','b'])
            if (decks==='both' || decks===k) columns[first][k].cue=kind;
        // Share the help row so adding intervals doesn't push the compact
        // desktop console past the bottom of the screen.
        const actions = runs.length || scenes.length ? add(panel,'div','pa-controls') : panel;
        if (runs.length) intervalPanel(panel, actions, columns, runs, seek, single);
        if (scenes.length) intervalPanel(panel, actions, columns, scenes, seek, single, true);
        const notes = add(actions, 'details');
        add(notes, 'summary', '', runs.length || scenes.length ? 'Measurement help' : 'How to read these measurements');
        add(notes,'p','','Source time · Mint shows the full frame, dashed orange the busiest region. Detail caps the plot at 8 bits.');
        add(notes,'p','', (scenes.length ? '' : 'No scene cues in the sampled previews. ')+
            'Cut cues need a sudden RGB change and a large fingerprint change across at least five regions between stable previews. A flash cue brightens by at least 40 luma codes and returns to a similar picture. Gaps interrupt review. These are preview clues only.');
        if (!runs.length) add(notes,'p','','No near-black or still intervals in the sampled previews.');
        add(notes,'p','','Hover to inspect or use the slider arrow keys. Activity follows each deck’s clock. The lower plots follow sample order, with a gold column for each unpaired sample. Red marks clock jumps or capture interruptions. Activity compares each picture to the previous sample on that deck. One changed hash bit is 1.5625% of 64. Region numbers run left to right from the top. Missing steps and low-contrast hashes leave gaps. A partial grid uses only valid regions. A quiet run needs 250 ms with no hash changes across the full grid and little RGB change. Small movements can still escape detection.');
        if (single) add(notes, 'p', '', 'Mean RGB shows average red, green and blue levels in each scaled browser image.');
        else add(notes, 'p', '', 'These graphs use scaled browser pictures. Vertical scales start at zero for unsigned values. For signed differences the center line is zero. Identical pictures show infinite PSNR at the top. Color shift is the change in each mean RGB code from A to B.');
        add(notes, 'p', '', 'Near black counts pixels where every RGB channel is 16 or below. A mark appears at 98%. Still runs use adjacent pictures with a mean absolute change of at most one code per channel. The marker starts at 0.5 seconds. A static scene can trigger it.');
        add(notes, 'p', '', 'Picture levels use 8-bit browser previews. Luma weights red, green and blue by 0.2126, 0.7152 and 0.0722. RMS contrast is the standard deviation of luma. Luma change compares the mean with the previous sample on the same deck and skips gaps.');
        add(notes, 'p', '', 'Color spread averages the difference between the highest and lowest channels per pixel. Near white counts pixels with all channels at 239 or above. RGB limits counts pixels touching 0 or 255 on any channel. An endpoint can be intentional and cannot establish source clipping.');
        add(notes, 'p', '', 'Cadence shows the time between captured samples. Intervals more than 20% from the deck median are marked and interrupt still runs. Browser skips and seeking can mimic timing changes. Use source analysis to check frame rates, blocking and bit depth.');
        render = single ? draw : pair => { if (matched[pair] !== undefined) draw(matched[pair]); };
        panel.hidden = false;
        choose(settings.picture, matched[Number(document.getElementById('timeline')?.value || 1)-1] ?? 0);
    }
    function exportRows(result) {
        const rows = ['deck,sample,time_us,mean_r,mean_g,mean_b,near_black_pct,still_s,interval_ms,irregular,seek_preview,partial,capture_warning,activity_bits,activity_pct,activity_peak_bits,activity_peak_pct,activity_region,activity_tiles,activity_gap,quiet_s,pair,near_black_run,near_black_scope,near_black_decks,still_run,still_scope,still_decks,preview_scene_cue,mean_luma,rms_contrast,luma_change,mean_rgb_spread,near_white_pct,rgb_limit_pct'];
        const {columns} = previewSeries(result);
        // Both sides of a pair share the interval ID, even for a one-sided
        // flag. Keep CSV rows in source order and retain every unpaired row.
        for (const [index,run] of previewIntervals(columns).entries()) {
            const fields = [index+1,run.scope,run.decks];
            for (let i=run.first; i<run.end; i++) columns[i][run.kind] = fields;
        }
        for (const cue of previewScenes(columns,result.sequences)) {
            for (const key of cue.decks === 'both' ? ['a','b'] : [cue.decks])
                columns[cue.first][key+'Cue'] = cue.kind;
        }
        const blank = [null,null,null];
        for (const [side,key] of ['a','b'].entries()) {
            for (const column of columns) {
                const row = column[key];
                if (!row) continue;
                rows.push([side ? 'B' : 'A',row.number,row.timeUs,...row.rgb.map(x=>x.toFixed(3)),
                    row.black.toFixed(3),row.still,row.step,Number(row.irregular),Number(result.seek),
                    Number(result.partial[side]),Number(result.skipped[side]),row.bits,percent(row.bits),
                    row.peak,percent(row.peak),row.region,row.tiles,row.gap,row.quiet,
                    column.pair == null ? '' : column.pair+1,
                    ...(column.nearBlack ?? blank), ...(column.still ?? blank), column[key+'Cue'],
                    row.luma.toFixed(3),row.contrast.toFixed(3),row.delta?.toFixed(3),
                    row.spread.toFixed(3),row.white.toFixed(3),row.limits.toFixed(3)].join(','));
            }
        }
        return rows;
    }
    function summary(result) {
        return result.sequences.map((samples,i) => samples.length ? activitySummary(i ? 'b':'a', scan(samples)) : '').filter(Boolean);
    }
    function traces() {
        const lines=[];
        for(const [side,k] of ['a','b'].entries()){
            const rows=current.map(c=>c[k]).filter(Boolean);
            if(!rows.length)continue;
            for(const [name,key,unit] of pictureMetrics){
                if (!rows.some(r=>Number.isFinite(r[key]))) continue;
                lines.push({side,name,unit,pictureMetric:key,points:rows.map(r=>({timeUs:r.timeUs,value:r[key]??null,
                    cue:r.cue,region:key==='peak'?r.region:null,
                    gap:r.gap==='capture'||r.gap==='clock'}))});
            }
        }
        return lines;
    }
    // Snapshot the same measured rows used by Graphs. Timestamps already
    // live in preview.timesUs. No image, pixel buffer or filename is retained.
    function pictureEvidence(result,choice) {
        if (!result?.pairs.length || measured!==result) return;
        const decks=[[],[]];
        for (const column of current) for (const [side,key] of ['a','b'].entries()) {
            const r=column[key];
            if (!r) continue;
            const rows=decks[side];
            if (result.sequences[side][rows.length]?.timeUs!==r.timeUs) return;
            rows.push([r.bits,r.peak,Math.round(r.luma*1000),Math.round(r.contrast*1000),
                Math.round(r.black*1000),Math.round(r.still*1e6),r.gap==='capture'?1:r.gap==='clock'?2:0]);
        }
        if (decks.some((rows,i)=>rows.length!==result.sequences[i].length)) return;
        return {decks,side:choice?.side??0,metric:choice?.metric??(decks[0].some(r=>r[0]!=null)?'bits':'luma')};
    }
    return {clear, show, summary, traces, pictureEvidence, exportRows, update:pair => render?.(pair)};
}

// SPDX-License-Identifier: LGPL-2.1-or-later
// Local decisions only. All intervals are [startUs, endUs) on the master.
// The same output clock drives picture and sound, including at every splice.
const editTick = n => Number.isSafeInteger(n) && n >= 0;
const editSpan = (startUs,endUs) => Object.freeze({startUs,endUs});
const editLength = segments => segments.reduce((n,s)=>n+(s.endUs-s.startUs),0);

export function createEditPlan(startUs,endUs) {
    if (!editTick(startUs) || !editTick(endUs) || startUs>=endUs) throw new RangeError('Invalid master range');
    return Object.freeze({startUs,endUs,durationUs:endUs-startUs,
        segments:Object.freeze([editSpan(startUs,endUs)]),history:Object.freeze([])});
}

// A preview marker ends on an inclusive picture. Require the next verified source
// boundary (or known end of stream). Never infer a frame duration from a rate.
export function markerRange(marker,nextUs) {
    if (marker?.deck!=='a' || !['break','repeat','insert'].includes(marker.kind) ||
        !editTick(marker.startUs) || !editTick(marker.lastUs) || marker.startUs>marker.lastUs ||
        !editTick(nextUs) || nextUs<=marker.lastUs) return null;
    return editSpan(marker.startUs,nextUs);
}

class EditDraft {
    constructor(base,kind,segments) {
        this.base=base;
        this.kind=kind;
        this.segments=Object.freeze(segments);
        this.durationUs=editLength(segments);
        Object.freeze(this);
    }
}

export function proposeEdit(plan,{kind,startUs,endUs,from,to}) {
    const rows=plan.segments;
    let next=[];
    if (kind==='move') {
        // "to" is the final index, including when moving forward.
        if (![from,to].every(i=>editTick(i) && i<rows.length)) throw new RangeError('Unknown segment');
        next=rows.slice();
        next.splice(to,0,...next.splice(from,1));
    } else if (kind==='split') {
        if (!editTick(startUs)) throw new RangeError('Invalid split');
        for (const s of rows) {
            if (s.startUs<startUs && startUs<s.endUs) next.push(editSpan(s.startUs,startUs),editSpan(startUs,s.endUs));
            else next.push(s);
        }
    } else {
        if (!['keep','remove'].includes(kind)) throw new RangeError('Choose an edit explicitly');
        if (!editTick(startUs) || !editTick(endUs) || startUs>=endUs || startUs<plan.startUs || endUs>plan.endUs)
            throw new RangeError('Outside the master range');
        // Trim only surviving pieces, preserving their current order.
        for (const s of rows) {
            const left=Math.max(startUs,s.startUs), right=Math.min(endUs,s.endUs);
            if (kind==='keep') {
                if (left<right) next.push(editSpan(left,right));
            } else if (left>=right) next.push(s);
            else {
                if (s.startUs<left) next.push(editSpan(s.startUs,left));
                if (right<s.endUs) next.push(editSpan(right,s.endUs));
            }
        }
    }
    if (next.length>64) throw new RangeError('Keep up to 64 segments per edit.');
    if (!next.length) throw new RangeError('This edit would remove the entire tape');
    if (next.length===rows.length && next.every((s,i)=>s.startUs===rows[i].startUs && s.endUs===rows[i].endUs))
        throw new RangeError('No change to the tape');
    return new EditDraft(plan,kind,next);
}

export function confirmEdit(plan,draft) {
    if (!(draft instanceof EditDraft) || draft.base!==plan) throw new RangeError('Review this edit again');
    return Object.freeze({...plan,segments:draft.segments,durationUs:draft.durationUs,
        history:Object.freeze([...plan.history.slice(-63),plan.segments])});
}

export function undoEdit(plan) {
    if (!plan.history.length) return plan;
    const segments=plan.history.at(-1);
    return Object.freeze({...plan,segments,durationUs:editLength(segments),
        history:Object.freeze(plan.history.slice(0,-1))});
}

export function sourceAt(plan,outputUs) {
    if (!editTick(outputUs) || outputUs>=plan.durationUs) return null;
    for (const {startUs,endUs} of plan.segments) {
        if (outputUs<endUs-startUs) return startUs+outputUs;
        outputUs-=endUs-startUs;
    }
    return null;
}

// Keep approved decisions through panel rebuilds. A new result starts clean.
const editPlans = new WeakMap();
function editPanel(panel,markers,columns,result,seek,saveRows) {
    const samples=result.sequences[0];
    if (!samples?.length || !columns.some(c=>c.a)) return;
    const box=add(panel,'details','pv-review pv-edits');
    box.id='pv-edits';
    add(box,'summary','','Edit reference A · Keep, remove or reorder');
    // No preview canvases or controls allocated until the panel is opened.
    box.addEventListener('toggle',function open() {
        if (!box.open) return;
        box.removeEventListener('toggle',open);
        const at=[];
        columns.forEach((c,i)=>{if (c.a) at.push(i);});
        const t=i=>samples[i]?.timeUs;
        const edge=i=>columns[at[i]]?.a;
        const clean=i=>i>0 && edge(i) && !edge(i).irregular && !interrupted(edge(i)) &&
            samples[i].image.width===samples[i-1].image.width && samples[i].image.height===samples[i-1].image.height;
        // Use the next observed A time as an exclusive out point. Never
        // invent the last picture's duration from a nominal frame rate.
        let last=at.length-1;
        while (last>0 && !clean(last)) --last;
        if (last<1 || at.length!==samples.length || at.some((_,i)=>!editTick(t(i)) ||
            edge(i).number!==i+1 || edge(i).timeUs!==t(i) || (i && t(i)<=t(i-1)))) {
            add(box,'p','','No reliable adjacent A timestamps for a cut. Compare a continuous excerpt.');
            return;
        }
        // The immutable pair array survives parking and rehydrating a B
        // variant even when a large preview has to spill to Blob storage.
        const key=result.pairs;
        let plan=editPlans.get(key) || createEditPlan(t(0),t(last)), draft=null;
        const stamp=n=>(n/1e6).toFixed(6)+' s';
        const interval=s=>stamp(s.startUs)+' – '+stamp(s.endUs);
        const discontinuity=at.some((_,i)=>i>0 && i<=last && !clean(i));
        const uncertain=result.seek || result.metadata?.[0]?.overview || result.skipped?.[0] || discontinuity;
        add(box,'p','','Sampled A only · '+interval(plan)+'. Out is the first excluded picture. The last picture has no verified end. Edits stay with this comparison until cleared.');
        if (uncertain || result.partial?.[0] || result.truncated?.[0])
            add(box,'p','edit-warning','Limited or approximate capture. Check every boundary on the original before cutting.');
        function button(parent,id,text,action) {
            const b=add(parent,'button','',text);
            b.type='button'; b.id=id; b.onclick=action;
            return b;
        }
        const candidates=add(box,'select');
        candidates.id='edit-candidate';
        candidates.setAttribute('aria-label','Load a suggested range on A');
        add(candidates,'option','','Choose a possible range…').value='';
        for (const m of markers) {
            const i=m.firstSample-1, j=m.lastSample;
            if (m.deck!=='a' || j>last || i<0 || i>=j || m.startUs!==t(i) || m.lastUs!==t(j-1) ||
                !markerRange(m,t(j)) || uncertain || !clean(j)) continue;
            let k=i+1;
            while (k<j && clean(k)) k++;
            if (k===j) add(candidates,'option','','Possible '+m.kind+' · '+stamp(t(i))).value=i+','+j;
        }
        candidates.hidden=candidates.options.length===1;
        function slider(id,label,min,max) {
            const field=add(box,'label','edit-field');
            const tag=add(field,'span','',label);
            const input=add(field,'input');
            input.type='range'; input.id=id; input.setAttribute('aria-label',label);
            input.min=min; input.max=max; input.step=1; input.value=min;
            input.labelTime=n=>{tag.textContent=label+' · '+stamp(n);input.setAttribute('aria-valuetext',stamp(n));};
            return input;
        }
        const start=slider('edit-in','A in',0,last-1), end=slider('edit-out','A out',1,last);
        end.value=last;
        const actions=add(box,'div','pa-controls');
        const review=add(box,'p','edit-warning');
        review.setAttribute('role','status');
        const decisions=add(box,'div','pa-controls');
        const approve=button(decisions,'edit-approve','Approve edit',()=>apply(confirmEdit(plan,draft),'Edit approved.'));
        button(decisions,'edit-cancel','Cancel',()=>reset('Draft discarded.'));
        const summary=add(box,'strong');
        const parts=add(box,'ol');
        parts.id='edit-segments';
        const canvas=add(box,'canvas');
        canvas.id='edit-preview';
        canvas.setAttribute('aria-label','Silent picture preview of the reference edit');
        const caption=add(box,'p');
        const clock=slider('edit-clock','Output',0,plan.durationUs-1);
        const tools=add(box,'div','pa-controls');
        const play=button(tools,'edit-play','Play edit',togglePlay);
        const undo=button(tools,'edit-undo','Undo',()=>apply(undoEdit(plan),'Restored previous edit.'));
        const download=button(tools,'edit-export','Save EDL CSV',()=>{
            if (draft || !saveRows || !plan.history.length) return;
            const rows=['segment,source_a_in_us,source_a_out_exclusive_us,output_in_us,output_out_exclusive_us,seek_preview,overview,capture_warning,partial,truncated'];
            let cursor=0;
            plan.segments.forEach(({startUs,endUs},i)=>{
                const next=cursor+(endUs-startUs);
                rows.push([i+1,startUs,endUs,cursor,next,...[result.seek,result.metadata?.[0]?.overview,
                    result.skipped?.[0] || discontinuity,result.partial?.[0],result.truncated?.[0]].map(f=>Number(!!f))].join(','));
                cursor=next;
            });
            saveRows(rows,'videobench-edits.csv');
        });
        add(box,'p','','Silent preview from sampled pictures. Save the approved timing list before leaving. The original video and audio stay untouched.');

        // Display by presentation time, never frame count. Blank a discontinuous
        // interval rather than holding a picture across a missing sample.
        let animation=null;
        function pause() {
            if (animation!==null) cancelAnimationFrame(animation);
            animation=null;
            play.textContent='Play edit';
        }
        function picture(i,missing=false) {
            const image=samples[i].image;
            if (canvas.width!==image.width || canvas.height!==image.height) {
                canvas.width=image.width; canvas.height=image.height;
            }
            const ctx=canvas.getContext('2d');
            if (missing) ctx?.clearRect(0,0,canvas.width,canvas.height);
            else ctx?.putImageData(image,0,0);
            caption.textContent=missing?'Uncertain interval · No picture held':
                'A · '+stamp(t(i))+(unpaired(columns[at[i]])?' · Unpaired':'');
        }
        function showOutput(us) {
            const source=sourceAt(draft || plan,us);
            if (source===null) return;
            let i=0, hi=last;
            while (hi-i>1) {
                const mid=(i+hi)>>1;
                if (t(mid)<=source) i=mid; else hi=mid;
            }
            picture(i,source!==t(i) && !clean(i+1));
            clock.value=us; clock.labelTime(us);
        }
        function togglePlay() {
            if (animation!==null) return pause();
            const max=(draft || plan).durationUs-1;
            const offset=clock.valueAsNumber===max?0:clock.valueAsNumber;
            const zero=performance.now();
            play.textContent='Pause edit';
            function tick(now) {
                if (!box.isConnected || !box.open || !box.getClientRects().length || document.hidden) return pause();
                const us=Math.min(max,offset+Math.max(0,Math.floor((now-zero)*1000)));
                showOutput(us);
                if (us<max) animation=requestAnimationFrame(tick); else pause();
            }
            animation=requestAnimationFrame(tick);
        }
        box.addEventListener('toggle',pause);
        clock.oninput=()=>{pause();showOutput(clock.valueAsNumber);};
        function jump(i) { pause(); seek(at[i]); picture(i); }
        function render(message) {
            pause();
            const current=draft || plan;
            decisions.hidden=!draft;
            review.textContent=message;
            undo.disabled=!!draft || !plan.history.length;
            download.disabled=undo.disabled || !saveRows;
            summary.textContent=(draft?'Draft':'Output')+' · '+stamp(current.durationUs);
            parts.replaceChildren();
            current.segments.forEach((s,i)=>{
                const item=add(parts,'li','',interval(s));
                const controls=add(item,'div','pa-controls');
                button(controls,'','Show',()=>jump(samples.findIndex(v=>v.timeUs===s.startUs)));
                for (const delta of [-1,1]) {
                    const to=i+delta;
                    const move=button(controls,'',delta<0?'Earlier':'Later',()=>
                        propose({kind:'move',from:i,to},'Move segment '+(i+1)+' to '+(to+1)));
                    move.disabled=!!draft || to<0 || to>=current.segments.length;
                }
            });
            clock.max=current.durationUs-1;
            showOutput(0);
        }
        function reset(text='') { draft=null; render(text); }
        function apply(next,text) { plan=next; editPlans.set(key,next); reset(text); }
        function propose(action,label) {
            try {
                draft=proposeEdit(plan,action);
                render(label+'? Review the draft below.');
            } catch (error) { reset(error.message); }
        }
        for (const [kind,label] of [['keep','Keep'],['remove','Remove'],['split','Split at in']]) {
            button(actions,'edit-'+kind,label,()=>{
                const i=start.valueAsNumber, j=end.valueAsNumber;
                const range={startUs:t(i),endUs:t(j)};
                if ((kind!=='split' && !clean(j)) || (i && !clean(i)))
                    return reset('Choose a boundary with adjacent samples on A.');
                propose({kind,...range},label+' · '+(kind==='split'?stamp(t(i)):interval(range)));
            });
        }
        function selection(source) {
            start.labelTime(t(start.valueAsNumber)); end.labelTime(t(end.valueAsNumber));
            if (draft) reset();
            if (source!==undefined) {
                review.textContent='';
                jump(source);
            }
        }
        start.oninput=end.oninput=e=>{candidates.value='';selection(e.target.valueAsNumber);};
        candidates.onchange=()=>{
            if (!candidates.value) return reset();
            const [i,j]=candidates.value.split(',').map(Number);
            start.value=i; end.value=j;
            selection(i);
            review.textContent='Possible range only. Check both ends and choose an action.';
        };
        selection();
        reset();
    });
}
