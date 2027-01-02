import {validTapePlan} from './tape-order.js';
import {nativeCadence} from './cadence.js?v=studio079';
// Keep the command independent of filenames, URLs and imported reports.
const controls = [
  ['VMAF', 'NEG · v1 · legacy'],
  ['PSNR', 'Pixel error', 'name=psnr'],
  ['SSIM', 'Structure', 'name=float_ssim'],
  ['CAMBI', 'Added banding', 'name=cambi\\\\:full_ref=true'],
];
const filter = '[0:v:0][1:v:0]framealign=file_recovery=1:regional_recovery=1:texture=1:blend_guard=1:context=1:guard_chroma=1:guard_replays=1[vr][vc]';
const modelFile = 'vmaf_v1.0.16_3d0h.json';
const models = 'path=' + modelFile + '\\\\:name=v1\\\\:cambi.enc_width=1920\\\\:cambi.enc_height=1080\\\\:cambi.enc_bitdepth=8' +
  '|version=vmaf_v0.6.1neg\\\\:name=neg|version=vmaf_v0.6.1\\\\:name=legacy';
// Keep this static. Never interpolate file-picker values or report fields into shell text.
const preflight = [
  "python3 -I - <<'CHECK' &&",
  "import hashlib, json, pathlib, subprocess",
  "from fractions import Fraction",
  "model = pathlib.Path('" + modelFile + "')",
  "if not model.is_file() or hashlib.sha256(model.read_bytes()).hexdigest() != 'e4cf8c147e1368b35497d772920bc92f98c1ad7853c1033d8a836947f427140e':",
  "    raise SystemExit('Missing or incorrect Netflix model file: ' + model.name)",
  "expected = dict(width=1920, height=1080, pix_fmt='yuv420p', interlaced_frame=0,",
  "    color_range='tv', color_space='bt709', color_primaries='bt709', color_transfer='bt709')",
  "for path in ('reference.mp4', 'encode.mp4'):",
  "    info = json.loads(subprocess.check_output(['ffprobe', '-v', 'error', '-threads', '1',",
  "        '-protocol_whitelist', 'file', '-f', 'mov', '-enable_drefs', '0', '-use_absolute_path', '0',",
  "        '-max_pixels', '2073600', '-read_intervals', '%+#65', '-select_streams', 'v:0',",
  "        '-show_entries', 'stream=avg_frame_rate:frame=' + ','.join(expected), '-of', 'json', path], timeout=60))",
  "    if (not 1 <= len(info['frames']) <= 64 or not 0 < Fraction(info['streams'][0]['avg_frame_rate']) <= 30",
  "            or any(f.get(k) != v for f in info['frames'] for k, v in expected.items())):",
  "        raise SystemExit(path + ' needs 1–64 tagged SDR BT.709 limited 8-bit 1080p frames at up to 30 fps.')",
  'CHECK', '',
].join('\n');

export function qualityCommand(selected) {
  const features = controls.filter(([name, , feature]) => feature && selected.has(name)).map(c => c[2]);
  // An explicit empty model disables libvmaf's implicit default VMAF model.
  const model = selected.has('VMAF') ? models : '';
  const options = features.length ? ':feature=' + features.join('|') : '';
  const score = model || options
    ? ';[vc][vr]libvmaf=model=' + model + options + ':n_threads=1:log_fmt=json:log_path=quality.json[q]' : '';
  return (model ? preflight : '') + [
    'ffmpeg-phalign -hide_banner -nostdin -nostats -xerror -noauto_conversion_filters -filter_complex_threads 1',
    '  -protocol_whitelist file -f mov -enable_drefs 0 -use_absolute_path 0 -i reference.mp4',
    '  -protocol_whitelist file -f mov -enable_drefs 0 -use_absolute_path 0 -i encode.mp4',
    "  -filter_complex '" + filter + score + "'",
    (score ? "  -map '[q]'" : "  -map '[vr]' -map '[vc]'") + ' -f null - 2>alignment.log',
  ].join(' \\\n');
}

const maxBytes = 4 * 1024 * 1024;
const qualityBytes = 16 * 1024 * 1024;
const fields = [
  ['neg', 'VMAF NEG · 0.6.1', 2],
  ['v1', 'VMAF v1 · 3H', 2],
  ['legacy', 'VMAF legacy · 0.6.1', 2],
  ['vmaf', 'VMAF', 2],
  ['psnr_y', 'PSNR Y · dB', 2],
  ['psnr_cb', 'PSNR Cb · dB', 2],
  ['psnr_cr', 'PSNR Cr · dB', 2],
  ['float_ssim', 'SSIM', 5],
  ['cambi_full_reference', 'CAMBI · added', 3, 'max'],
  ['cambi_source', 'CAMBI · source', 3, 'max'],
  ['cambi', 'CAMBI · encode', 3, 'max'],
];

// Retain real gaps in sparse signals. Resolve tied extrema to the first reading.
function summarize([key, label, precision, direction = 'min', mark = 'Worst'], values) {
  let sum = 0, n = 0, worst = null, low = Infinity, high = -Infinity;
  const rank = value => direction === 'max' ? value : direction === 'abs' ? Math.abs(value) : -value;
  values.forEach((value, i) => {
    if (value === null) return;
    if (worst === null || rank(value) > rank(values[worst])) worst = i;
    low = Math.min(low, value);
    high = Math.max(high, value);
    sum += value;
    n++;
  });
  return n ? {key, label, precision, mean:sum/n, worst, value:values[worst], low, high, mark, values} : null;
}

// Recompute means from individual pairs. Never render unknown keys or strings.
export function parseQualityReport(text) {
  const invalid = new Error('Invalid or incomplete FFmpeg quality report');
  if (typeof text !== 'string' || !text || text.length > qualityBytes) throw invalid;
  const data = JSON.parse(text);
  const frames = data?.frames;
  if (!Array.isArray(frames) || !frames.length || frames.length > 4096 ||
      frames.some((f,i) => f?.frameNum !== i || !f.metrics || typeof f.metrics !== 'object' || Array.isArray(f.metrics))) throw invalid;
  const series = [];
  const alias = data.vmaf_alias === 'neg';
  if (alias && !frames.every(({metrics}) => Object.hasOwn(metrics, 'neg') && metrics.neg === metrics.vmaf)) throw invalid;
  for (const field of fields) {
    const [key] = field;
    if (key === 'vmaf' && alias) continue;
    if (!frames.some(f => Object.hasOwn(f.metrics, key))) continue;
    series.push(summarize(field, frames.map(({metrics}) => {
      const value = metrics[key];
      if (!Object.hasOwn(metrics, key) || !Number.isFinite(value) || Math.abs(value) > 10000) throw invalid;
      return value;
    })));
  }
  if (!series.length) throw invalid;
  // Full-reference CAMBI remains one primary metric. Expose both inputs on the graphs.
  const full = series.some(r => r.key === 'cambi_full_reference');
  const rows = full ? series.filter(r => !['cambi_source','cambi'].includes(r.key)) : series;
  return {count:frames.length, rows, series};
}

const signals = [
  ['black_pct', 'Black pixels · %', 1, 'max', 'Peak'],
  ['black', 'Black interval · 0/1', 2, 'max', 'Peak'],
  ['frozen', 'Freeze · 0/1', 2, 'max', 'Peak'],
  ['block', 'Macroblocking · blockdetect', 3, 'max', 'Peak'],
  ['delta_ms', 'Frame interval · ms', 3, 'max', 'Longest'],
  ['jitter_ms', 'Cadence error · ms', 3, 'abs', 'Largest ±'],
  ...['y','u','v'].flatMap(key => [
    [key, key.toUpperCase() + ' · code level', 2, 'max', 'Peak'],
    [key+'_bits', key.toUpperCase() + ' · active bits', 2, 'min', 'Lowest'],
    [key+'_diff', key.toUpperCase() + ' · change', 2, 'max', 'Peak'],
  ]),
];

const activityFields = ['activity_bits', 'activity_pct', 'activity_peak_bits', 'activity_peak_pct',
  'activity_tiles', 'activity_gap'];
const activityTracks = [
  ['activity_bits', 'pHash · Whole', 0, 'max', 'Peak'],
  ['activity_peak_bits', 'pHash · Peak 3×3', 0, 'max', 'Peak'],
];

function validActivity(f, i, frames) {
  const {activity_gap:gap, activity_tiles:tiles, delta_ms:step} = f;
  if (!Number.isInteger(tiles) || tiles < 0 || tiles > 9) return false;
  for (const key of ['activity', 'activity_peak']) {
    const bits = f[key+'_bits'], pct = f[key+'_pct'];
    if (bits === null ? pct !== null : !Number.isInteger(bits) || bits < 0 || bits > 64 || pct !== bits*100/64) return false;
  }
  if ((tiles === 0) !== (f.activity_peak_bits === null)) return false;
  // Validate the clock before using it for spacing or accepting a transition.
  const us = n => Math.round(n*1000);
  if ([f.pts_ms, f.time_ms, step].some(d => d !== null && us(d)/1000 !== d)) return false;
  if (us(f.pts_ms) - us(frames[0].pts_ms) !== us(f.time_ms) ||
      (i && us(f.pts_ms) - us(frames[i-1].pts_ms) !== us(step))) return false;
  const neighbors = [i-1, i+1].filter(j => j > 0 && j < frames.length)
    .map(j => us(frames[j].delta_ms)).filter(d => d > 0);
  const expected = !i ? 'first' : step <= 0 ? 'clock'
    : neighbors.length && us(step) > 1.5 * Math.max(...neighbors) ? 'interval' : null;
  return gap === expected && (gap === null || (tiles === 0 && f.activity_bits === null));
}

export function parseSignalsReport(text) {
  const invalid = new Error('Invalid or incomplete VideoBench signal report');
  if (typeof text !== 'string' || !text || text.length > maxBytes) throw invalid;
  const data = JSON.parse(text);
  const hasActivity = data?.videobench_signals === 2;
  if ((!hasActivity && data?.videobench_signals !== 1) || !Array.isArray(data.decks) || data.decks.length !== 2) throw invalid;
  if (Object.keys(data).some(k => !['videobench_signals','decks'].includes(k))) throw invalid;
  const number = (v, lo, hi) => Number.isFinite(v) && v >= lo && v <= hi;
  const time = v => number(v, -1e12, 1e12);
  return data.decks.map(deck => {
    const {format, bits, frames, truncated = false} = deck;
    const fmt = typeof format === 'string' && /^yuvj?(?:420|422|444)p(?:(9|10|12|14|16)le)?$/.exec(format);
    const tags = ['color_range','color_space','color_transfer','color_primaries'];
    const keys = new Set(['format','bits','frames','truncated','median_delta_ms','max_jitter_ms','nonpositive_deltas',...tags]);
    if (Object.keys(deck).some(k => !keys.has(k))) throw invalid;
    const color = tags.filter(key => Object.hasOwn(deck,key)).map(key => deck[key]);
    if (!fmt || bits !== Number(fmt[1] || 8) || typeof truncated !== 'boolean' ||
        color.some(v => typeof v !== 'string' || !/^[a-zA-Z0-9_.-]{1,48}$/.test(v)) || !Array.isArray(frames) ||
        frames.length < 1 || frames.length > 2048) throw invalid;
    for (const key of ['median_delta_ms','max_jitter_ms']) {
      if (Object.hasOwn(deck,key) && deck[key] !== null && !time(deck[key])) throw invalid;
    }
    if (Object.hasOwn(deck,'nonpositive_deltas') && (!Number.isInteger(deck.nonpositive_deltas) ||
        !number(deck.nonpositive_deltas,0,frames.length - 1))) throw invalid;
    const allowed = new Set(['time_ms','pts_ms', ...signals.map(r => r[0]), ...(hasActivity ? activityFields : [])]);
    for (const [i, f] of frames.entries()) {
      if (!f || Object.keys(f).some(key => !allowed.has(key)) ||
          !time(f.time_ms) || !time(f.pts_ms) || (!i && f.time_ms !== 0) ||
          !(i ? time(f.delta_ms) && (time(f.jitter_ms) || f.jitter_ms === null) : f.delta_ms === null && f.jitter_ms === null) ||
          !Number.isInteger(f.black_pct) || !number(f.black_pct,0,100) ||
          ![0,1].includes(f.frozen) || ![0,1].includes(f.black) ||
          !(f.block === null || number(f.block,0,1e6))) throw invalid;
      for (const key of ['y','u','v']) {
        const depth = f[key+'_bits'];
        if (depth !== null && !(Number.isInteger(depth) && number(depth,0,bits))) throw invalid;
        for (const value of [f[key],f[key+'_diff']]) {
          if (value !== null && !number(value, 0, 2**bits - 1)) throw invalid;
        }
      }
    }
    if (hasActivity && !frames.every(validActivity)) throw invalid;
    // FFmpeg reports integer microseconds. Use the same precision for rate and cadence.
    const steps = frames.map(f => f.delta_ms === null ? null : Math.round(f.delta_ms * 1000));
    const valid = steps.filter(d => d > 0).sort((x,y) => x-y);
    const middle = Math.floor(valid.length/2);
    const nominal = valid.length % 2 ? valid[middle]
      : valid.length ? (valid[middle-1] + valid[middle])/2 : null;
    const changed = nominal ? steps.slice(1).filter(d => Math.abs(d-nominal) > nominal * .2).length : 0;
    const series = signals.map(field => summarize(field, frames.map(f => f[field[0]])));
    series.splice(5, 0, summarize(['fps', 'Interval rate · fps', 2, 'min', 'Slowest'],
      steps.map(d => d > 0 ? 1e6 / d : null)));
    if (hasActivity) {
      const activity = activityTracks.map(field => summarize(field, frames.map(f => f[field[0]])));
      series.unshift(...activity.filter(Boolean).map(r => ({...r, activity:true, low:0, high:64})));
    }
    return {format, bits, truncated, color, count:frames.length, pts:frames.map(f => f.pts_ms),
      activity:hasActivity ? frames : null, timed:hasActivity && steps.slice(1).every(d => d > 0),
      times:frames.map(f => f.time_ms), fps:nominal ? 1e6 / nominal : null,
      changed, series:series.filter(Boolean)};
  });
}

function add(parent, tag, className, text) {
  const el = document.createElement(tag);
  if (className) el.className = className;
  if (text) el.textContent = text;
  if (tag === 'button') el.type = 'button';
  parent.append(el);
  return el;
}

function scope(container, row, scrub, noun, times) {
  const tile = add(container, 'div', 'q-graph');
  const top = add(tile, 'div', 'q-readout');
  add(top, 'b', '', row.label);
  const current = add(top, 'span', 'q-value');
  const format = n => n === null ? '—' : n.toFixed(row.precision);
  const screen = add(tile, 'div', 'q-screen');
  const scale = add(screen, 'div', 'q-scale');
  add(scale, 'span', '', format(row.high));
  add(scale, 'span', '', format(row.low));
  const area = add(screen, 'div', 'q-trace');
  const graph = add(area, 'canvas');
  graph.width = 900;
  graph.height = 130;
  graph.setAttribute('role','img');
  graph.setAttribute('aria-label', row.label + ' by ' + noun + ', range ' + format(row.low) + ' to ' + format(row.high));
  const needle = add(area, 'i', 'q-needle');
  const ctx = graph.getContext('2d');
  const last = row.values.length - 1;
  const x = i => !last ? .5 : times ? times[i]/times[last] : i/last;
  const y = v => row.high === row.low ? .5 : (row.high-Math.min(row.high,v))/(row.high-row.low);
  if (ctx) {
  ctx.strokeStyle = ctx.fillStyle = container.closest('.q-b') ? '#ffc38b' : '#87ffcd';
  ctx.lineWidth = 2.6;
  ctx.beginPath();
  let connected = false;
  row.values.forEach((v,i) => {
    if (v === null) { connected = false; return; }
    const u = 3 + x(i)*894, w = 6 + y(v)*118;
    if (connected) ctx.lineTo(u,w);
    else ctx.moveTo(u,w);
    if (last < 60 || (!connected && row.values[i+1] == null)) ctx.fillRect(u-3,w-3,6,6);
    connected = true;
  });
  ctx.stroke();
  } else {
    area.replaceChildren();
    add(area,'span','', 'Use the slider for values');
  }
  const stats = add(tile, 'div', 'q-stats');
  const count=row.binary?row.values.filter(v=>v===1).length:0;
  add(stats, 'span', '', row.binary?count+'/'+row.values.filter(v=>v!==null).length+' flagged':
    'Mean ' + (row.activity ? row.mean.toFixed(2) : format(row.mean)));
  const jump = add(stats, 'button', '', row.mark + ' ' + format(row.value) + ' · #' + row.worst);
  if (row.binary && !count) jump.hidden=true;
  jump.setAttribute('aria-label', row.label + ' · ' + jump.textContent + ' · go to ' + noun);
  function go(i) {
    scrub.value = i;
    scrub.dispatchEvent(new Event('input'));
  }
  jump.addEventListener('click', () => go(row.worst));
  function move(e) {
    const box = area.getBoundingClientRect();
    const ratio = Math.min(1, Math.max(0, (e.clientX-box.left)/box.width));
    if (!times) return go(Math.round(last*ratio));
    let lo = 0, hi = last;
    while (lo < hi) {
      const mid = (lo + hi) >> 1;
      if (x(mid) < ratio) lo = mid + 1;
      else hi = mid;
    }
    go(lo && ratio - x(lo-1) < x(lo) - ratio ? lo-1 : lo);
  }
  area.addEventListener('pointerdown', e => {
    if (e.button !== 0 || !e.isPrimary) return;
    area.setPointerCapture(e.pointerId);
    move(e);
  });
  area.addEventListener('pointermove', e => { if (area.hasPointerCapture(e.pointerId)) move(e); });
  return i => {
    const v = row.values[i];
    current.textContent = row.activity && v !== null
      ? v + (v === 1 ? ' bit · ' : ' bits · ') + Number((v*100/64).toFixed(2)) + '%' : format(v);
    needle.style.left = (100*x(i)) + '%';
  };
}

export function activityCSV(frames) {
  // Only numeric values and the three fixed gap codes pass validation.
  const keys = ['pts_ms', 'time_ms', 'delta_ms', ...activityFields];
  return ['frame,' + keys.join(','), ...frames.map((row,i) => [i,...keys.map(k => row[k])].join(','))].join('\r\n') + '\r\n';
}

function activityPanel(parent, data, noun, redraw) {
  const controls = add(parent, 'div', 'q-activity q-files');
  controls.setAttribute('role', 'group');
  controls.setAttribute('aria-label', noun + ' activity');
  const note = add(parent, 'p', 'q-color');
  const hidden = new Set();
  let zoom = false;
  const details = () => {
    note.textContent = (data.timed ? 'Source time' : 'Frame order · irregular timestamps') +
      (zoom ? ' · Detail shows 0–8 bits. Readouts keep the full values.' : ' · Activity scale 0–64 bits.');
  };
  details();
  for (const [key,label] of [['activity_bits','Whole'],['activity_peak_bits','Peak 3×3'],['zoom','Detail']]) {
    const btn = add(controls, 'button', '', label);
    btn.disabled = !data.series.some(r => key === 'zoom' ? r.activity : r.key === key);
    btn.setAttribute('aria-pressed', String(!btn.disabled && key !== 'zoom'));
    btn.addEventListener('click', () => {
      if (key === 'zoom') zoom = !zoom;
      else if (hidden.has(key)) hidden.delete(key);
      else hidden.add(key);
      btn.setAttribute('aria-pressed', String(key === 'zoom' ? zoom : !hidden.has(key)));
      details();
      redraw(data.series.filter(r => !hidden.has(r.key)).map(r => r.activity && zoom ? {...r,high:8} : r));
    });
  }
  const save = add(controls, 'button', '', 'Activity CSV');
  save.addEventListener('click', () => {
    const link = document.createElement('a');
    link.href = URL.createObjectURL(new Blob([activityCSV(data.activity)], {type:'text/csv'}));
    link.download = 'videobench-activity-' + noun[0] + '.csv';
    link.click();
    setTimeout(() => URL.revokeObjectURL(link.href), 1000);
  });
}

function timeline(parent, data, noun) {
  const box = add(parent, 'div', 'q-timeline');
  const readout = add(box, 'div', 'q-index');
  const bar = add(box, 'input', 'q-scrub');
  bar.type = 'range';
  bar.min = 0;
  bar.max = data.count - 1;
  bar.value = 0;
  bar.disabled = data.count === 1;
  bar.setAttribute('aria-label', 'Inspect ' + noun);
  if (data.activity) activityPanel(parent, data, noun, redraw);
  const plots = add(parent, 'div', 'q-plots');
  let draw;
  function redraw(series) {
    plots.replaceChildren();
    draw = series.map(row => scope(plots,row,bar,noun,data.timed ? data.times : null));
    update();
  }
  function update() {
    const i = Number(bar.value);
    const clock = data.times ? ' · ' + data.times[i].toFixed(3) + ' ms · PTS ' + data.pts[i].toFixed(3) + ' ms' : '';
    readout.textContent = noun + ' #' + i + ' / ' + (data.count-1) + clock;
    if (data.detail) readout.textContent += ' · '+data.detail(i);
    if (data.activity) {
      const f = data.activity[i];
      const gap = {first:'First frame', clock:'Clock discontinuity', interval:'Long interval'}[f.activity_gap];
      readout.textContent += ' · ' + (gap || (f.activity_tiles + '/9 regions' +
        (f.activity_bits === null ? ' · whole unavailable' : '')));
    }
    bar.setAttribute('aria-valuetext', readout.textContent);
    for (const render of draw) render(i);
  }
  bar.addEventListener('input', update);
  redraw(data.series);
}

function showReport(container, data) {
  add(container, 'h3', '', 'Imported FFmpeg report · ' + data.count + (data.count === 1 ? ' pair' : ' pairs'));
  if (data.series.some(row => row.key === 'neg')) {
    add(container, 'p', '', 'NEG limits enhancement gain. Compare each trace against the same model in other runs. Standard v1 uses a 1080p SDR viewing distance of three picture heights.');
  }
  add(container, 'p', '', 'Scrub the graphs or select a worst value. Pair numbers start at 0 in alignment.log. Means cover matched pictures only. Lower CAMBI indicates less banding.');
  timeline(container, data, 'Pair');
}

function showSignals(container, decks) {
  add(container, 'p', '', 'Each deck has its own frame numbers and timestamps. Missing readings leave gaps. Active bit counts alone cannot prove a bit-depth conversion.');
  const [a,b] = decks;
  add(container, 'p', 'q-color', nativeCadence(decks));
  add(container, 'p', '', a.activity ?
    'Activity compares consecutive frames within each deck. Read changed bits out of 64 for the whole picture and the busiest of nine regions. Flat areas and clock gaps can leave blanks. A zero alone cannot confirm a freeze.' :
    'This older report has no activity readings. Run the latest signal tool to add them.');
  const depth = a.bits === b.bits ? 'Both inputs decode at ' + a.bits + ' bits.' :
    'Decoded depth differs · A ' + a.bits + ' bit / B ' + b.bits + ' bit. Check the transfer and range before attributing a loss.';
  add(container, 'p', a.bits !== b.bits ? 'q-notice' : '', depth + ' Blockiness estimates visible block artifacts. Codec block sizes are unavailable.');
  const rack = add(container, 'div', 'q-decks');
  for (const [i, data] of decks.entries()) {
    const deck = add(rack, 'div', i ? 'q-b' : 'q-a');
    const side = i ? 'B' : 'A';
    add(deck, 'h3', '', side + ' · ' + data.format + ' · ' + data.bits + ' bit · ' + data.count + ' frames');
    if (data.fps) {
      add(deck, 'p', 'q-color', data.fps.toFixed(2) + ' fps from median spacing · ' + data.changed +
          (data.changed === 1 ? ' interval differs' : ' intervals differ') + ' by over 20%. Check for edits or variable timing.');
    } else {
      add(deck, 'p', 'q-color', 'No positive frame interval to estimate the frame rate.');
    }
    if (data.color.length) add(deck, 'p', 'q-color', data.color.join(' · '));
    if (data.truncated) add(deck, 'p', 'q-notice', 'Excerpt only · more frames follow this report.');
    timeline(deck, data, side + ' frame');
  }
}

// Only the bounded numeric observations and flag alphabets are imported.
// Never render CLI text, file names or commands, or attach this report to
// an open comparison. Source pictures and prepared pairs have separate axes.
export function parsePictureReport(text) {
  const check=ok=>{if (!ok) throw new Error('Incomplete picture diagnostics');};
  const integer=(v,lo,hi)=>Number.isSafeInteger(v) && v>=lo && v<=hi;
  const codes=(s,n,re)=>typeof s==='string' && s.length===n && !re.test(s);
  check(typeof text==='string' && text.length<=maxBytes);
  const root=JSON.parse(text), metrics=root?.picture_metrics, pairs=root?.alignment?.pairs;
  check(root?.schema==='videobench.compare.v1' && Array.isArray(pairs) &&
    integer(pairs.length,0,16384) && metrics?.pair_count===pairs.length);
  const decks=['a','b'].map(side=>{
    const {working,pictures}=root.scan[side];
    const {timeline,depth,chroma,planes}=working.source_precision;
    const count=timeline.planes.y.levels.length;
    check(integer(count,1,16384) && [420,422,444].includes(chroma) && [8,10].includes(depth) &&
      depth===working.depth && ['full','limited'].includes(working.range));
    check(Array.isArray(pictures) && integer(pictures.length,1,16384) &&
      pictures.every(p=>integer(p.source,0,count-1)));
    const summaries=[], series=[];
    for (const k of ['y','cb','cr']) {
      const {levels,precision,below,above}=timeline.planes[k];
      const {samples,minimum,maximum,roundtrip_changed:changed}=planes[k];
      check(codes(levels,count,/[^.<>!]/) && codes(precision,count,depth===8?/[^8F]/:/[^FG+]/));
      check(integer(samples,count,Number.MAX_SAFE_INTEGER) && integer(below,0,samples) &&
        integer(above,0,samples-below) && integer(minimum,0,maximum) && integer(maximum,0,2**depth-1));
      const name={y:'Y',cb:'Cb',cr:'Cr'}[k];
      let summary=name+' · '+minimum+'–'+maximum+' codes · '+below+' below, '+above+' above range';
      if (depth===10) {
        check(integer(changed,0,samples));
        summary+=' · '+(100*changed/samples).toFixed(2)+'% change in an 8-bit round trip';
      }
      summaries.push(summary);
    }
    const y=timeline.planes.y, tiles=timeline.blockiness;
    series.push(summarize(['range','Y outside range · 1 = yes',0,'max','First flag'],
      Array.from(y.levels,c=>Number(c!=='.'))));
    if (depth===10) series.push(summarize(['precision','Y off 8-bit grid · 1 = yes',0,'max','First flag'],
      Array.from(y.precision,c=>c==='F'?null:Number(c==='+'))));
    for (const row of series) if (row) row.binary=true;
    const {sampled_tiles:n,affected_tiles:area}=tiles;
    check(integer(n,0,48) && Array.isArray(area) && area.length===(n?count:0) && area.every(v=>integer(v,0,n)));
    if (n) series.push(summarize(['seams','Y seam flags · % of tiles',1,'max','Peak'],area.map(v=>100*v/n)));
    const detail=i=>({'.':'Within range','<':'Below range','>':'Above range','!':'Both limits exceeded'}[y.levels[i]]+
      ' · '+({F:'Flat Y',8:'8-bit Y',G:'Y on grid','+':'Y off grid'})[y.precision[i]]+
      (n?' · '+area[i]+'/'+n+' flagged tiles':' · No sampled tiles'));
    return {count,depth,chroma,range:working.range,summaries,series:series.filter(Boolean),detail,
      sources:pictures.map(p=>p.source)};
  });
  const sourcePairs=pairs.map((pair,i)=>{
    check(Array.isArray(pair) && pair.length===3 && [0,1].every(j=>
      integer(pair[j],0,decks[j].sources.length-1) && (!i || pair[j]>pairs[i-1][j])));
    return decks.map((d,j)=>d.sources[pair[j]]);
  });
  const count=pairs.length;
  if (metrics.motion===undefined || !count) return {decks,count};
  const {trace}=metrics.motion;
  check(codes(trace,count,/[^.DT*gtc?\-]/));
  const flags={D:'Detail loss',T:'Trailing residual','*':'Both flags','.':'No flag','-':'Endpoint',
    g:'Nonadjacent pairs',t:'Unusable timing',c:'Widespread change','?':'Too few moving edges'};
  const series=['D','T'].map(k=>summarize([k,flags[k]+' · 1 = yes',0,'max','First flag'],
    Array.from(trace,c=>'.DT*'.includes(c)?Number(c===k || c==='*'):null))).filter(Boolean);
  for (const row of series) row.binary=true;
  const evaluated=Array.from(trace).filter(c=>'.DT*'.includes(c)).length;
  const detail=i=>'Source A #'+sourcePairs[i][0]+' / B #'+sourcePairs[i][1]+' · '+flags[trace[i]];
  return {decks,count,motion:{count,evaluated,series,detail}};
}

function showPictures(container,{decks,count,motion}) {
  add(container,'h3','','Source diagnostics · '+count+' matched pairs');
  add(container,'p','','Source graphs include unpaired originals. Flat planes leave precision gaps. A grid pattern alone cannot prove a conversion. Seams use sampled 32 × 32 luma tiles and can flag natural patterns.');
  const rack=add(container,'div','q-decks');
  decks.forEach((data,i)=>{
    const box=add(rack,'div',i?'q-b':'q-a'), name=i?'B':'A';
    add(box,'h3','',name+' · '+data.depth+' bit · '+data.chroma+' · '+data.range+' range · '+data.count+' pictures');
    for (const text of data.summaries) add(box,'p','q-color',text);
    timeline(box,data,name+' source');
  });
  if (!motion) {
    add(container,'p','','No motion observations in this report.');
    return;
  }
  add(container,'h3','','Motion · '+motion.evaluated+'/'+count+' pairs evaluated');
  add(container,'p','','Sparse moving edges in prepared luma, B relative to A. Gaps indicate insufficient evidence. Select a pair to see both original picture numbers.');
  timeline(container,motion,'Pair');
}

function importer(panel, info, filename, parse, render) {
  const files = add(info, 'div', 'q-files');
  const pick = add(files, 'input', filename.startsWith('signals.json') ? 's-file' : 'q-file');
  pick.type = 'file';
  pick.accept = '.json,application/json';
  pick.hidden = true;
  const open = add(files, 'button', 'q-open', 'Open ' + filename);
  const remove = add(files, 'button', '', 'Clear report');
  remove.hidden = true;
  const status = add(panel, 'p', 'q-status');
  status.setAttribute('role','status');
  const report = add(panel, 'div', 'q-report');
  let revision = 0;
  function clear() {
    revision++;
    pick.value = '';
    report.replaceChildren();
    remove.hidden = true;
    status.textContent = '';
  }
  open.addEventListener('click', () => pick.click());
  remove.addEventListener('click', () => { clear(); open.focus(); });
  pick.addEventListener('change', async () => {
    const file = pick.files[0];
    if (!file) return;
    clear();
    const current = revision;
    if (!/\.json$/i.test(file.name) || !file.size || file.size > maxBytes) {
      status.textContent = 'Choose a JSON report up to 4 MiB.';
      return;
    }
    remove.hidden = false;
    status.textContent = 'Reading local report…';
    try {
      const text = await file.text();
      if (revision !== current) return;
      render(report, parse(text));
      status.textContent = 'Report loaded locally. Check that it belongs to the clips you intended to test.';
    } catch {
      if (revision !== current) return;
      clear();
      status.textContent = 'Could not read this report. Choose ' + filename + ' from a successful run.';
    }
  });
  return {clear, status};
}

function mountSignals(panel) {
  if (!panel) return;
  panel.replaceChildren();
  add(panel, 'div', 'eyebrow', 'Local FFmpeg · Individual streams');
  add(panel, 'h2', '', 'Media analysis');
  add(panel, 'p', 'q-guide', 'Inspect macroblocking, perceptual activity, black frames, freezes, color, cadence and precision. In the VideoBench checkout, use Python 3 with FFmpeg and ffprobe to inspect two trusted local MP4s. Each deck reports up to 2,048 frames.');
  const box = add(panel, 'div', 'q-console');
  add(box, 'pre', '', 'python3 tools/inspect_video.py reference.mp4 encode.mp4 > signals.json');
  add(panel,'p','q-guide','For source precision, sampled blockiness and motion flags, run the picture comparison below and open check/results.json. Reports stay separate from your player.');
  add(panel,'pre','','tools/framealign-lab --compare --picture reference --out check reference.mp4 encode.mp4');
  const parse=text=>JSON.parse(text)?.schema==='videobench.compare.v1'?parsePictureReport(text):parseSignalsReport(text);
  return importer(panel, box, 'signals.json or results.json',parse,
    (report,data)=>Array.isArray(data)?showSignals(report,data):showPictures(report,data));
}

export function mountQuality(panel) {
  panel.replaceChildren();
  const top = add(panel, 'div', 'q-top');
  const title = add(top, 'div');
  add(title, 'div', 'eyebrow', 'Local FFmpeg · FrameAlign');
  add(title, 'h2', '', 'Quality tests');
  const keys = add(top, 'div', 'q-keys');
  keys.setAttribute('role', 'group');
  keys.setAttribute('aria-label', 'Include in FFmpeg command');
  add(panel, 'p', 'q-guide', 'Choose metrics, then run the command in a fresh folder with two trusted, self-contained MP4 files named reference.mp4 and encode.mp4. The custom ffmpeg-phalign build scores 8-bit YUV420P locally without automatic pixel format conversion. Open its JSON report here. CAMBI measures banding on the decoded video. Scaling and RGB conversion change gradients, so the browser preview leaves CAMBI to FFmpeg.');
  const guide = add(panel, 'p', 'q-guide', 'For VMAF use libvmaf 3.2.1, Python 3 and ffprobe. Use 1–64 progressive, limited-range BT.709 SDR frames at 1920×1080 and up to 30 fps. For smaller SDR clips, switch VMAF off. For HDR or unknown color tags, use Media analysis. Save this Netflix model beside both clips as ');
  const modelLink = add(guide, 'a', '', modelFile);
  modelLink.href = 'https://raw.githubusercontent.com/Netflix/vmaf/v3.2.1/model/vmaf_v1.0.16/' + modelFile;
  modelLink.target = '_blank';
  modelLink.rel = 'noopener noreferrer';
  const consoleBox = add(panel, 'div', 'q-console');
  const command = add(consoleBox, 'pre');
  command.tabIndex = 0;
  command.setAttribute('aria-label', 'Local shell command');
  const copy = add(consoleBox, 'button', 'q-copy', 'Copy command');
  const info = add(panel, 'div', 'q-info');
  const details = add(info, 'details');
  add(details, 'summary', '', 'Input limits & outputs');
  add(details, 'p', '', 'Use a POSIX shell and ffmpeg-phalign with the Rust framealign filter and libvmaf. The VMAF command verifies the file digest and video tags before running NEG, standard v1 and legacy on the same pairs. Use short, equal-size, limited-range 8-bit YUV420P clips. Both must finish before scoring. Beta 6 regional recovery requires even dimensions of at least 32 pixels and at most 2,048 frames and 134,217,728 pixels per input.');
  add(details, 'p', '', 'The command replaces alignment.log and, when scoring, quality.json. The log maps each pair to the original frame numbers. The report uses full-resolution matched pairs, per-plane PSNR, floating-point SSIM and full-reference CAMBI when selected. Browser previews use a separate sample map.');
  const home = add(details, 'a', '', 'Run both reports with Docker or Podman ↗');
  home.href = 'https://github.com/groovybits/videobench/blob/main/HOME.md#offline-analysis';
  const quality = importer(panel, info, 'quality.json', parseQualityReport, showReport);
  const {status} = quality;
  const signalReport = mountSignals(document.getElementById('measurements-panel'));
  const selected = new Set(controls.map(c => c[0]));
  for (const [name, hint] of controls) {
    const key = add(keys, 'button');
    add(key, 'strong', '', name);
    add(key, 'span', '', hint);
    key.setAttribute('aria-pressed', 'true');
    key.addEventListener('click', () => {
      if (selected.has(name)) selected.delete(name);
      else selected.add(name);
      key.setAttribute('aria-pressed', String(selected.has(name)));
      command.textContent = qualityCommand(selected);
      status.textContent = selected.size ? 'Writes alignment.log and quality.json.' : 'Alignment only. Writes alignment.log.';
    });
  }
  command.textContent = qualityCommand(selected);
  copy.addEventListener('click', async () => {
    const value = command.textContent;
    try {
      await navigator.clipboard.writeText(value);
      if (value === command.textContent) status.textContent = 'Command copied. Run it in your terminal.';
    } catch {
      command.focus();
      const range = document.createRange();
      range.selectNodeContents(command);
      const selection = window.getSelection();
      selection.removeAllRanges();
      selection.addRange(range);
      status.textContent = 'Command selected. Press ⌘C or Ctrl+C to copy.';
    }
  });
  return {clear() { quality.clear(); signalReport?.clear(); }};
}

// A native report uses source indices. Never equate a preview sample index
// with the same index in the decoded file, especially across cuts or gaps.
const nativeModels = {neg:'vmaf_v0.6.1neg',v1:'vmaf_v1.0.16_3d0h',legacy:'vmaf_v0.6.1'};
const diagnostics = [
  ['integer_adm2','ADM2 · detail',4], ['integer_aim','AIM · artifacts',4],
  ...[0,1,2,3].map(n=>['integer_vif_scale'+n,'VIF · scale '+n,4]),
  ['integer_motion2','Motion 2',3], ['integer_motion3','Motion 3',3],
];

export function nativeQuality(text,binding) {
  const report=parseQualityReport(text);
  const {alignment:map,source_sha256:hashes,models,frames,vmaf_alias:alias,working,engine,version}=JSON.parse(text);
  const fail=()=>{throw new Error('Expected a complete FrameAlign VMAF report with both file digests.');};
  const size=(s,source=false)=>Array.isArray(s) && s.length===2 && s.every(n=>Number.isInteger(n) && !(n%2)) &&
    Math.max(...s)>=(source?2:320) && Math.max(...s)<=(source?3840:1920) &&
    Math.min(...s)>=(source?2:180) && Math.min(...s)<=(source?2160:1080);
  if (working!==undefined && (!working || !size(working.target) ||
      !Array.isArray(working.sources) || working.sources.length!==2 || !working.sources.every(s=>size(s,true)) ||
      (working.rotation!==undefined && (!Array.isArray(working.rotation) || working.rotation.length!==2 ||
        !working.rotation.every(n=>[0,90,180,270].includes(n)))) ||
      (working.fit_hd!==undefined && typeof working.fit_hd!=='boolean') ||
      !['bicubic','bilinear','lanczos','identity'].includes(working.kernel) ||
      !Array.isArray(working.assumed709) || working.assumed709.length!==2 ||
      !working.assumed709.every(v=>typeof v==='boolean'))) fail();
  const count=(n,i)=>Number.isInteger(n) && n>=1 && (working ?
    n<=4096 && n*working.target[0]*working.target[1]<=943718400 &&
    n*working.sources[i][0]*working.sources[i][1]<=4096*3840*2160 : n<=64);
  if (!map || !count(map.reference_count,0) || !count(map.candidate_count,1) ||
      !Array.isArray(map.pairs) || map.pairs.length!==report.count ||
      !Array.isArray(hashes) || hashes.length!==2 ||
      !hashes.every(h=>typeof h==='string' && /^[a-f0-9]{64}$/.test(h)) ||
      alias!=='neg' || !Object.entries(nativeModels).every(([k,v])=>models?.[k]===v) ||
      !fields.every(([k])=>k==='vmaf' || report.series.some(r=>r.key===k))) fail();
  if (map.times_us!==undefined && (!Array.isArray(map.times_us) || map.times_us.length!==2 ||
      !map.times_us.every((times,side)=>Array.isArray(times) &&
        times.length===(side?map.candidate_count:map.reference_count) &&
        times.every((us,i)=>Number.isSafeInteger(us) && us>=0 && (!i || us>times[i-1]))))) fail();
  if (working?.kernel==='identity') {
    const hd=s=>s[0]===1920 && s[1]===1080;
    if (engine!=='videobench-mac-vmaf/2' || !hd(working.target) || !working.sources.every(hd) ||
        working.diagnostic!==undefined || (working.signal!==undefined && working.signal!=='bt709') ||
        working.scoring_format!=='yuv420p' || working.assumed709.some(Boolean) ||
        !working.rotation || working.rotation.some(Boolean) || Math.max(map.reference_count,map.candidate_count)>64) fail();
  }
  let a=-1,b=-1;
  if (working?.active_picture_b!==undefined) {
    const r=working.active_picture_b;
    if (!map.provenance || !Array.isArray(r) || r.length!==4 ||
        !r.every(n=>Number.isInteger(n) && n>=0 && !(n%2)) || !r[2] || !r[3] ||
        r[0]+r[2]>working.sources[1][0] || r[1]+r[3]>working.sources[1][1]) fail();
  }
  if (map.testTape!==undefined) {
    if (map.provenance!==undefined || !working || map.reference_count!==120 || map.candidate_count!==120 ||
        !validTapePlan(map.testTape,hashes,map.times_us,map.pairs)) fail();
  } else if (map.provenance!==undefined) {
    if (engine!=='videobench-web-vmaf/2' || !validEncodeOrder(map.provenance,map.pairs,map.times_us,working?.active_picture_b)) fail();
    // Detached reports can establish internal consistency only.
    if (binding) {
      const {schedule,pair}=binding, order=map.provenance, active=schedule?.provenance;
      if (!active || schedule.file!==pair[0] || schedule.output!==pair[1] ||
          (order.sameClock===true && !schedule.av1) || order.sameClock!==active.sameClock ||
          order.schema!==active.schema || order.repeated!==active.repeated || order.dropped!==active.dropped ||
          JSON.stringify(schedule.rectangle)!==JSON.stringify(working?.active_picture_b) ||
          schedule.times?.length!==2 || !map.times_us.every((rows,s)=>
            rows.length===schedule.times[s]?.length && rows.every((time,i)=>time===schedule.times[s][i])) ||
          order.sources.length!==active.sources?.length || !order.sources.every((source,i)=>source===active.sources[i]))
        throw new Error('This report needs its original active encode. Open it with both decks empty for separate inspection.');
    }
  } else for (const row of map.pairs) {
    if (!Array.isArray(row) || row.length!==3 || !row.every(Number.isInteger) ||
        row[0]<=a || row[0]>=map.reference_count || row[1]<=b ||
        row[1]>=map.candidate_count || row[2]<0 || row[2]>64) fail();
    [a,b]=row;
  }
  for (const field of diagnostics) {
    const values=frames.map(f=>f.metrics[field[0]]);
    if (values.every(v=>Number.isFinite(v) && Math.abs(v)<=10000)) {
      report.series.push({...summarize(field,values),diagnostic:true});
    }
  }
  return {...report,map,hashes,working,engine,version};
}

function validEncodeOrder(proof,pairs,times,rectangle) {
    if (!proof || proof.schema!=='videobench.encode-order.v1' || !Array.isArray(proof.sources) ||
        !Array.isArray(times) || times.length!==2 || !times.every(row=>Array.isArray(row) && row[0]===0) ||
        proof.sources.length!==times[1].length || proof.sources[0]!==0 ||
        (!proof.repeated && !proof.dropped && !rectangle && proof.sameClock!==true) ||
        (proof.sameClock===true && (times[0].length!==times[1].length ||
            !times[0].every((t,i)=>t===times[1][i] && proof.sources[i]===i))) ||
        proof.repeated!==times[1].length-pairs.length || proof.dropped!==times[0].length-pairs.length) return false;
    let n=0;
    for (const [i,source] of proof.sources.entries()) {
        if (!Number.isInteger(source) || source<0 || source>=times[0].length ||
            times[0][source]>times[1][i] || times[0][source+1]<=times[1][i] ||
            (i && source<proof.sources[i-1])) return false;
        if (i && source===proof.sources[i-1]) continue;
        const row=pairs[n++];
        if (!Array.isArray(row) || row.length!==2 || row[0]!==source || row[1]!==i) return false;
    }
    return n===pairs.length && n>0;
}

export function nativeCSV({map,series,working}) {
  const hlg=working?.diagnostic==='hlg-code-values';
  const format=/^yuv(420|422|444)p(10le|12le)?$/.test(String(working?.scoring_format))
    ?working.scoring_format:'unspecified';
  const context=hlg?['hlg-base-layer-signal-only',...working.target,format]:[];
  const columns=['pair','reference_frame','encode_frame',...(map.provenance || map.testTape?[]:['distance']),...series.map(r=>r.key)];
  if (hlg) columns.push('diagnostic','working_width','working_height','scoring_format');
  return [columns.join(','),...map.pairs.map((pair,i)=>[i,...pair,...series.map(s=>s.values[i]),...context].join(','))];
}

function scoreRows(map) {
  const rows=new Int32Array(map.reference_count).fill(-1);
  map.pairs.forEach(([a],i)=>rows[a]=i);
  return rows;
}

// Independent media readers can round a timestamp a microsecond apart. Never
// snap to the nearest frame, or resolve shared timestamps by order.
function timedFrame(times,us) {
  if (!Number.isSafeInteger(us)) return -1;
  let lo=0,hi=times.length;
  while (lo<hi) {
    const mid=(lo+hi)>>>1;
    if (times[mid]<us) lo=mid+1;
    else hi=mid;
  }
  if (times[lo]===us) return times[lo+1]===us ? -1 : lo;
  const left=times[lo-1]===us-1, right=times[lo]===us+1;
  if (left===right) return -1;
  if (left) return times[lo-2]===us-1 ? -1 : lo-1;
  return times[lo+1]===us+1 ? -1 : lo;
}

// Preview clocks can step backward. Check every sample before treating a
// timestamp as unique, keeping the original sample indices for the pair map.
function previewFrame(sequence,us) {
  if (!Number.isSafeInteger(us)) return {index:-1};
  let exact=-1, rounded=-1, exactCount=0, roundedCount=0;
  let first=Infinity, last=-Infinity;
  for (const [i,{timeUs}] of sequence.entries()) {
    first=Math.min(first,timeUs);
    last=Math.max(last,timeUs);
    if (timeUs===us) {
      exact=i;
      exactCount++;
    } else if (Math.abs(timeUs-us)===1) {
      rounded=i;
      roundedCount++;
    }
  }
  return {index:exactCount===1 ? exact : !exactCount && roundedCount===1 ? rounded : -1,
    outside:us<first-1 || us>last+1};
}

export function visitPreviewPair(preview,times,visit) {
  if (!preview?.pairs.length || preview.sequences.some(seq=>!seq.length))
    return 'No current verified preview pair';
  const {sequences,pairs}=preview;
  const [a,b]=sequences.map((seq,i)=>previewFrame(seq,times[i]));
  if (a.outside || b.outside) return 'Outside preview range';
  if (a.index<0 || b.index<0) return 'No matching verified preview pair';
  const row=pairs.findIndex(p=>p.reference===a.index && p.candidate===b.index);
  if (row<0) return 'No matching verified preview pair';
  visit(row);
  return null;
}

const unscoredFrame = (map,a) => (map.provenance?'Encoder skipped A frame ':'Unpaired A frame ')+a+' · No score';

// Both the plots and the review picture require the same two clocks.
function locateScore(map, rows, current) {
  const [ta,tb,paired]=current;
  if (ta===null && tb===null) return [-1,-1,'No preview picture · No score'];
  const [left,right]=map.times_us;
  const a=timedFrame(left,ta), b=timedFrame(right,tb);
  const i=rows[a]??-1;
  if (!paired || ta===null || tb===null)
    return [a,-1,a>=0 && i<0 ? unscoredFrame(map,a) : 'Preview gap · No score'];
  if (a>=0 && i<0) return [a,-1,'Preview pair · No score mapped to A frame '+a];
  if (i<0 || map.pairs[i][1]!==b) return [a,-1,'No matching score for this preview pair'];
  return [a,i,ta===left[a] && tb===right[b]?'Preview':'Preview · Within 1 µs'];
}

// The two VMAF plots use reference-frame coordinates, including unpaired
// pictures. Only an explicit user selection is allowed to drive the player.
function scoreCursor(entry,plot,link,paint,canSelect=()=>true) {
  const {map}=entry.data, rows=scoreRows(map);
  let frame=-1,row=-1,message='',availability;
  function scoredFrame(a,step) {
    do { a+=step; } while (rows[a]===-1);
    return a;
  }
  function show(a,i,note,remember=false) {
    frame=a; row=i; message=note;
    if (entry.archived) availability=link.unavailable(entry,map.pairs[i]);
    if (i<0 && rows[a]===-1) {
      const before=scoredFrame(a,-1), after=scoredFrame(a,1);
      if (before>=0) note+=' · ← Nearest scored A frame '+before;
      if (after<rows.length) note+=' · → Nearest scored A frame '+after;
    }
    const text=paint(a,i,note,remember);
    plot.setAttribute('aria-valuenow',String(Math.max(0,a)));
    plot.setAttribute('aria-valuetext',text);
  }
  const sourceTime=([a,b])=>' · Source time (µs) · A '+(a??'—')+' / B '+(b??'—');
  function position() {
    const current=link.current(entry);
    if (!current) return null;
    const [a,i,note]=locateScore(map,rows,current.times);
    return [a,i,note+sourceTime(current.source)];
  }
  function follow() {
    const point=position();
    if (point) show(...point);
    return !!point;
  }
  const scoredNote=i=>['Scored pair',link.unavailable(entry,map.pairs[i])].filter(Boolean).join(' · ');
  const savedGapNote=a=>unscoredFrame(map,a)+' · '+
    (link.unavailable(entry) ?? 'Saved graph has no preview time for this frame');
  function select(i,showPicture=!entry.archived) {
    if (!canSelect()) return;
    const a=map.pairs[i][0];
    if (!showPicture) return show(a,i,scoredNote(i));
    const before=entry.archived ? link.preview() : null;
    const missed=link.seek(entry,map.pairs[i]);
    if (entry.archived) {
      // Use the picture reported by the player, including reader rounding.
      const opened=link.preview();
      const clock=opened!==before && opened?.[2] ? sourceTime(opened) : '';
      return show(a,i,missed ?? 'Picture opened'+clock);
    }
    const point=!missed && position();
    if (point?.[1]===i) return show(...point,true);
    show(a,i,'Scored pair · '+(missed ?? 'No matching verified preview pair'),!link.sourcesChanged(entry));
  }
  plot.tabIndex=0;
  plot.setAttribute('role','slider');
  plot.setAttribute('aria-valuemin','0');
  plot.setAttribute('aria-valuemax',String(rows.length-1));
  plot.title='Choose a reference frame or use the arrow keys to step through scored pairs.';
  plot.onclick=e=>{
    if (!canSelect()) return;
    const {left,width}=plot.getBoundingClientRect();
    if (!width) return;
    const a=Math.max(0,Math.min(rows.length-1,Math.floor((e.clientX-left)/width*rows.length)));
    if (rows[a]<0) {
      if (entry.archived) return show(a,-1,savedGapNote(a));
      const {timeUs,reason}=link.gap(entry,a);
      const point=!reason && position();
      if (point?.[0]===a && point[1]<0) return show(...point);
      const clock=timeUs==null ? '' : ' · Source time (µs) · A '+timeUs+' / B —';
      show(a,-1,unscoredFrame(map,a)+(reason?' · '+reason:clock));
    }
    else select(rows[a]);
  };
  plot.onkeydown=e=>{
    if (!canSelect()) return;
    const step={ArrowRight:1,ArrowUp:1,ArrowLeft:-1,ArrowDown:-1}[e.key];
    if (!step && e.key!=='Home' && e.key!=='End') return;
    e.preventDefault();
    e.stopPropagation();
    if (!step) return select(e.key==='Home'?0:map.pairs.length-1);
    // An unmapped preview picture still has a source clock for navigation.
    const [time,candidateTime,paired]=frame<0 ? link.current(entry)?.times ?? [] : [];
    if (!paired && time===null && map.provenance?.repeated) {
      const b=timedFrame(map.times_us[1],candidateTime);
      const sources=map.provenance.sources;
      if (b>0 && sources[b]===sources[b-1]) {
        // The scored copy precedes this repeat on B's clock.
        const i=rows[sources[b]]+(step>0?1:0);
        if (i<map.pairs.length) select(i);
        return;
      }
    }
    const side=time===null?1:0, stamp=time??candidateTime;
    if (Number.isSafeInteger(stamp)) {
      const clock=map.times_us[side];
      const i=step>0 ? map.pairs.findIndex(pair=>clock[pair[side]]>stamp) :
        map.pairs.findLastIndex(pair=>clock[pair[side]]<stamp);
      if (i>=0) select(i);
      return;
    }
    const a=scoredFrame(frame,step);
    // At an unscored edge, an outward arrow has no scored destination.
    if (rows[a]===undefined && rows[frame]===-1) return;
    select(rows[a]??(a<0?0:map.pairs.length-1));
  };
  return {follow,select,selectedRow:()=>row,
    showPicture() { if (row>=0) select(row,true); },
    refreshAvailability(onlyIfChanged=false) {
      if (onlyIfChanged && (!entry.archived || availability===link.unavailable(entry,map.pairs[row]))) return;
      if (row>=0) show(frame,row,scoredNote(row));
      else if (entry.archived) show(frame,row,savedGapNote(frame));
      else show(frame,row,['Unpaired A frame '+frame,'No score',link.unavailable(entry)].filter(Boolean).join(' · '));
    },
    refresh(initial,followPreview=true) {
      if (initial!==undefined) {
        if (!followPreview || !follow()) show(map.pairs[initial][0],initial,scoredNote(initial));
      } else show(frame,row,message,true);
    }};
}

const frameSpan=(side,start,end)=>'AB'[side]+' frame'+(start===end?' '+start:'s '+start+'–'+end);
const consecutive=(a,b)=>b[0]===a[0]+1 && b[1]===a[1]+1;

function scoreCoverage(container,{map,count}) {
  const totals=[map.reference_count,map.candidate_count];
  if (map.provenance || totals.every(total=>total===count)) return;
  const first=map.pairs[0], last=map.pairs.at(-1);
  const interval=totals.map((_,side)=>frameSpan(side,first[side],last[side]));
  const tail=totals.flatMap((total,side)=>last[side]+1<total ? [frameSpan(side,last[side]+1,total-1)] : []);
  add(container,'p','vm-score-interval','Scored-pair interval · '+interval.join(' / ')+
    (tail.length?' · Unscored tail · '+tail.join(' / '):''));
}

function selectedScoreInterval(container,{pairs,provenance}) {
  if (provenance || !pairs.some((pair,i)=>i>0 && !consecutive(pairs[i-1],pair))) return;
  const label=add(container,'p','vm-selected-interval');
  let first=-1,last=-1;
  return row=>{
    label.hidden=row<0;
    if (row<0 || (row>=first && row<=last)) return;
    first=last=row;
    while (first>0 && consecutive(pairs[first-1],pairs[first])) first--;
    while (last+1<pairs.length && consecutive(pairs[last],pairs[last+1])) last++;
    label.textContent='Selected scored interval · '+[0,1].map(side=>
      frameSpan(side,pairs[first][side],pairs[last][side])).join(' / ');
  };
}

function comparisonArea(working) {
  if (!working?.active_picture_b) return;
  const [x,y,w,h]=working.active_picture_b;
  return 'B active picture '+w+' × '+h+' at '+x+', '+y+' from the top left · Bars excluded from comparison, retained in the file.';
}

function drawQuality(container, entry, link, canSelect, relinkedSelection) {
  container.replaceChildren();
  const {data}=entry;
  const selection=relinkedSelection ?? entry.selection;
  const {map,series,count}=data;
  if (data.working?.sources) {
    const {sources,target,kernel,assumed709}=data.working;
    const assumed=assumed709.map((v,i)=>v?'AB'[i]:'').filter(Boolean).join(' and ');
    const source=i=>sources[i].join('×')+(data.working.rotation?.[i]?' ↻ '+data.working.rotation[i]+'°':'');
    add(container,'p','vm-working','A '+source(0)+' · B '+source(1)+
      ' → '+target.join('×')+' · '+(kernel==='identity'?'Direct · No scaling':kernel)+(assumed?' · Limited BT.709 assumed for '+assumed:''));
  }
  const area=comparisonArea(data.working);
  if (area) add(container,'p','vm-working vm-comparison-area',area).id='vmaf-comparison-area';
  if (data.engine==='videobench-mac-vmaf/2' && Array.isArray(data.working?.decks)) {
    const converted=['A','B'].filter((_,i)=>data.working.decks[i]?.transfer==='iec61966-2-1');
    if (converted.length) add(container,'p','vm-working','sRGB transfer converted to BT.709 on '+converted.join(' and ')+'.');
  }
  if (data.working?.diagnostic==='hlg-code-values')
    add(container,'p','vm-working','HLG signal comparison · Only the base layer is measured. VMAF is not calibrated here for HDR viewing quality.');
  if (data.working?.scaled_for_budget || data.working?.fit_hd)
    add(container,'p','vm-working','Reduced working resolution · All frames were considered. Scores describe the displayed grid.');
  if (/^yuv(420|422|444)p(10le|12le)?$/.test(String(data.working?.scoring_format)))
    add(container,'p','vm-working','Scoring format · '+data.working.scoring_format);
  const coverage=add(container,'div','vm-coverage');
  for (const [label,n] of [['A',map.reference_count],['B',map.candidate_count]]) {
    const remainder=map.provenance?(label==='A'?' skipped inputs':' repeated outputs'):' unscored';
    add(coverage,'span','',label+' · '+count+'/'+n+' scored · '+(n-count)+remainder);
  }
  scoreCoverage(container,data);
  const buttons=add(container,'div','vm-models');
  const tabs=series.slice(0,3).map((r,k)=>{
    const btn=add(buttons,'button','console-key');
    add(btn,'span','',r.label.replace(/^VMAF /, ''));
    btn.title=r.label;
    add(btn,'b','',r.mean.toFixed(2));
    btn.onclick=()=>choose(k);
    return btn;
  });
  const row=add(container,'div','vm-actions');
  const metric=add(row,'select','');
  metric.setAttribute('aria-label','Quality metric');
  series.forEach((r,i)=>add(metric,'option','',r.label).value=String(i));
  const worst=add(row,'button','console-key','Worst pair');
  const pictureAction=entry.archived?add(row,'button','console-key vm-picture','Show picture'):null;
  const stats=add(container,'div','vm-stats');
  const plot=add(container,'canvas','vm-trace');
  plot.width=1000;
  plot.height=220;
  plot.setAttribute('aria-label','Quality by reference frame');
  const slider=add(container,'input','vm-position');
  slider.type='range';slider.min='0';slider.max=String(count-1);slider.value='0';
  slider.setAttribute('aria-label','Scored pair');
  if (area) {
    plot.setAttribute('aria-describedby','vmaf-comparison-area');
    slider.setAttribute('aria-describedby','vmaf-comparison-area');
  }
  const readout=add(container,'div','vm-readout');
  const cells=['Pair','A frame','B frame','Value'].map(name=>{
    const part=add(readout,'span','');
    add(part,'small','',name);
    return add(part,'b','');
  });
  const clock=add(container,'p','vm-clock');
  const showInterval=selectedScoreInterval(container,map);
  if (map.provenance) add(container,'p','',map.pairs.length+' unique source pictures scored · '+
    map.provenance.repeated+' repeated outputs · '+map.provenance.dropped+' skipped inputs. '+
    'Only the first encoded copy of each source picture is scored.');
  add(container,'p','', 'Frame indices start at 0. Dark orange columns mark reference frames without a mapped score. Breaks in the trace indicate missing scores. Means cover scored pairs only.');
  add(container,'p','', 'NEG limits credit for enhancement. V1 uses a three-picture-height viewing distance. Compare runs with the same model. Lower CAMBI means less banding. ADM, AIM, VIF and motion are model inputs, not quality grades.');
  const scored=new Set(map.pairs.map(([a])=>a));
  const cursor=scoreCursor(entry,plot,link,(a,i,note,remember)=>{
    showInterval?.(i);
    const r=series[Number(metric.value)], b=map.pairs[i]?.[1];
    // Keep the cursor with this result, separate from its measurements.
    if (i>=0 && remember && entry.generated) entry.selection={row:i,metric:r.key};
    if (i>=0) slider.value=String(i);
    [i>=0?i:'—',a>=0?a:'—',b??'—',i>=0?r.values[i].toFixed(r.precision):'—']
      .forEach((v,k)=>cells[k].textContent=v);
    const timeA=map.times_us?.[0][a], timeB=map.times_us?.[1][b];
    const status=timeA===undefined ? note : note+' · Report time (µs) · A '+timeA+' / B '+(timeB??'—');
    clock.textContent=status;
    if (pictureAction) {
      pictureAction.disabled=i<0 || !!link.unavailable(entry,map.pairs[i]);
      pictureAction.setAttribute('aria-describedby',clock.id);
    }
    const text=i<0?status:'Pair '+i+', A '+a+', B '+b+', '+r.label+' '+cells[3].textContent+', '+status;
    slider.setAttribute('aria-valuetext',text);
    const ctx=plot.getContext('2d'), w=plot.width, h=plot.height;
    const y=v=>r.low===r.high ? h/2 : 17+(h-34)*(r.high-v)/(r.high-r.low);
    const dx=w/map.reference_count, x=v=>(v+.5)*dx;
    ctx.clearRect(0,0,w,h);
    ctx.fillStyle='#213938';
    for(let j=1;j<5;j++) ctx.fillRect(0,h*j/5,w,1);
    ctx.fillStyle='#613728';
    for(let j=0;j<map.reference_count;j++) if(!scored.has(j)) ctx.fillRect(j*dx,0,dx,h);
    ctx.strokeStyle='#77eacc';ctx.lineWidth=3;ctx.beginPath();
    map.pairs.forEach((pair,j)=>{
      const [left]=pair;
      const prev=map.pairs[j-1], px=x(left), py=y(r.values[j]);
      if(prev && consecutive(prev,pair))ctx.lineTo(px,py);
      else ctx.moveTo(px,py);
      ctx.fillStyle='#77eacc';ctx.fillRect(px-3,py-3,6,6);
    });
    ctx.stroke();
    ctx.fillStyle='#ffc197';
    if (a>=0) ctx.fillRect(x(a)-1,0,2,h);
    if (i>=0) {
      ctx.beginPath();ctx.arc(x(a),y(r.values[i]),7,0,2*Math.PI);ctx.fill();
    }
    return text;
  },canSelect);
  if (pictureAction) {
    clock.id='vmaf-saved-picture-status';
    pictureAction.onclick=()=>{if (!pictureAction.disabled) cursor.showPicture();};
  }
  function choose(k,initialRow) {
    const r=series[k], fmt=v=>v.toFixed(r.precision);
    metric.value=String(k);
    tabs.forEach((b,j)=>b.setAttribute('aria-pressed',String(j===k)));
    worst.hidden=!!r.diagnostic;
    const sorted=[...r.values].sort((a,b)=>a-b);
    const pct=r.key.startsWith('cambi') ? 95 : 5;
    const tail=sorted[Math.ceil(count*pct/100)-1];
    stats.textContent='Mean '+fmt(r.mean)+' · P'+pct+' '+fmt(tail)+' · Range '+fmt(r.low)+' to '+fmt(r.high);
    cursor.refresh(initialRow,!relinkedSelection);
  }
  metric.onchange=()=>choose(Number(metric.value));
  worst.onclick=()=>cursor.select(series[Number(metric.value)].worst);
  slider.oninput=()=>cursor.select(Number(slider.value));
  // At a gap the scored-pair slider has no corresponding stop. Step from
  // the chart's real position instead of its last valid slider value.
  slider.onkeydown=plot.onkeydown;
  // Drawing the initial view is not a user selection. Older tapes start at NEG.
  const initial=series.findIndex(r=>r.key===selection?.metric);
  const restore=initial>=0 && Number.isInteger(selection.row) && selection.row>=0 && selection.row<count;
  choose(restore?initial:0,restore?selection.row:0);
  return {...cursor,selection:()=>({row:cursor.selectedRow(),metric:series[Number(metric.value)].key})};
}

// The public sample encodes carry no color tags. Identify those exact bytes
// locally. A filename, resolution or picker label alone cannot authorize this.
const publicClips=new Map([
  [163049,'7995e2e01947676e74471ac1789ab9c3ee73656b6f64b2718fdbeb7f429818e2'],
  [1031620,'c32c9d84d0374209db8d740a7d4ad75e2f64e2bde7dffeea792608a42eca1a25'],
  [353354,'528cc2a6f611d3811b6aa874ca3dd996229f443186c6d8cf676d6914421e6704'],
  [1028467,'2cb8017ba5307691df62f5ab5dd308e44c25fb3dcb422a833f87f63d60471357'],
  [76481,'550f381ac04de9585ef51235d93fa550a1e4c8b83bfabb67b6b130f1f976b9c5'],
  [314922,'888a9fc316b67038f1d1afbaa7068d44068285193531acedf8f59e1304e0d66e'],
]);
async function demoPair(pair) {
  if (!pair.every(f=>f instanceof File && publicClips.has(f.size))) return false;
  for(const f of pair) {
    const hash=await crypto.subtle.digest('SHA-256',await f.arrayBuffer());
    if(Array.from(new Uint8Array(hash),b=>b.toString(16).padStart(2,'0')).join('')!==publicClips.get(f.size))
      return false;
  }
  return true;
}

const isNativePlaybackCopy=f=>f.name?.endsWith(' (AV1 playback).mp4') || f.name?.endsWith(' (4-2-2 playback).mp4');

export function mountVmaf({desktop,selected,localFiles,isAV1Review=()=>false,isSavedOriginal=()=>false,scoreEvidence=()=>null,saveRows,ready,pause,pendingVideo=()=>null,hasScan=()=>false,picture=()=>null,scheduleFor=()=>null,match,onSummary,onManual,seekPair,seekGap,clockOrigin=()=>0}) {
  const el=name=>document.getElementById('vmaf-'+name);
  const view=el('view'), run=el('run'), file=el('file'), readings=el('readings');

  const cache=new WeakMap();
  const assume=el('assume');
  const key=()=>JSON.stringify([picture(),assume.checked,scheduleFor()?.b??null]);
  function cached() {
    const item=cache.get(localFiles.a)?.get(localFiles.b);
    if (item?.key===key()) return item;
    return !localFiles.a && !localFiles.b && !report?.archived ? report : null;
  }
  let report=null, heldReading=null, operation=null, revision=0;
  const bay=document.getElementById('bay-vmaf');
  let preview=null,overviewCursor=null,detailCursor=null;
  function missingSources() {
    const missing=['a','b'].filter(side=>!localFiles[side]).map(side=>side.toUpperCase());
    if (missing.length) return 'Missing source '+missing.join(' and ');
  }
  function offsets(entry) {
    const data=entry?.data, times=data?.map.times_us;
    if (!times || !complete() || hasScan() || !ready() || cached()!==entry) return null;
    // Decoded timestamps start at the first picture. Native presentation
    // clocks may retain a leading edit. Only the preview knows its time base.
    const starts=times.map((_,side)=>clockOrigin(side,data.working?.decks?.[side]?.origin_us));
    return starts.every((us,i)=>Number.isSafeInteger(us) &&
      Number.isSafeInteger(times[i].at(-1)+us)) ? starts : null;
  }
  const link={
    preview:()=>preview,
    unavailable(entry,frames) {
      const missing=missingSources();
      if (missing) return missing;
      if (entry.detached || heldReading===entry) return 'Relink and verify both source files';
      if (entry.archived) {
        const verified=cached();
        if (!verified?.files || !entry.hashes?.every((hash,i)=>hash===verified.data.hashes[i]))
          return 'Relink and verify both source files';
        if (!offsets(verified) || !seekPair) return 'No current verified preview pair';
        if (frames) {
          const {map}=verified.data;
          if (!byReference.has(map)) byReference.set(map,scoreRows(map));
          if (map.pairs[byReference.get(map)[frames[0]]]?.[1]!==frames[1])
            return 'No matching verified preview pair';
        }
      }
      return null;
    },
    sourcesChanged(entry) {
      return entry.files?.some((file,side)=>file!==localFiles[side?'b':'a']);
    },
    current(entry) {
      const starts=preview && offsets(entry);
      if (!starts) return null;
      const [a,b,paired]=preview;
      return {times:[a===null?null:a-starts[0],b===null?null:b-starts[1],paired],source:[a,b]};
    },
    seek(entry,frames,graphStarts) {
      const unavailable=link.unavailable(entry,frames);
      if (unavailable) return unavailable;
      if (entry.archived) return link.seek(cached(),frames);
      if (link.sourcesChanged(entry)) return 'Sources changed';
      const starts=offsets(entry);
      if (!starts || !seekPair) return 'No current verified preview pair';
      if (graphStarts && starts.some((start,side)=>start!==graphStarts[side]))
        return 'Preview clocks changed';
      return seekPair(starts.map((start,side)=>entry.data.map.times_us[side][frames[side]]+start));
    },
    gap(entry,a,graphStarts) {
      const unavailable=link.unavailable(entry);
      if (unavailable) return {reason:unavailable};
      const starts=offsets(entry), stamp=entry.data.map.times_us?.[0][a];
      if (!starts || !Number.isSafeInteger(stamp) || !seekGap) return {reason:'No current preview gap'};
      if (graphStarts && starts.some((start,side)=>start!==graphStarts[side]))
        return {reason:'Preview clocks changed'};
      const timeUs=stamp+starts[0];
      return {timeUs,reason:seekGap(timeUs)};
    }
  };
  function track(a,b,paired=true) {
    preview=[a,b,paired];
    if (!bay.hidden) overviewCursor?.follow();
    if (view.open) {
      detailCursor?.follow();
      detailCursor?.refreshAvailability(true);
    }
  }
  const byReference=new WeakMap();
  function frameScores(a,b) {
    const entry=cached(), starts=offsets(entry);
    if (!starts || !Number.isSafeInteger(a) || !Number.isSafeInteger(b)) return null;
    const {map,series,working}=entry.data;
    if (!byReference.has(map)) byReference.set(map,scoreRows(map));
    const [reference,row]=locateScore(map,byReference.get(map),[a-starts[0],b-starts[1],true]);
    if (row<0) return null;
    const metrics={};
    for (const {key,values,precision} of series) {
      if (Number.isFinite(values[row])) metrics[key]=values[row].toFixed(precision);
    }
    return {reference,candidate:map.pairs[row][1],metrics,hlg:working?.diagnostic==='hlg-code-values'};
  }
  function traces() {
    const entry=cached(), starts=offsets(entry);
    if (!starts) return [];
    // Returning to a take restores its report, but not its former graph actions.
    const graphRevision=revision;
    const {map,series}=entry.data, rows=scoreRows(map);
    return series.map(({key,label,values})=>({
      name:/^(VMAF|PSNR) /.test(label)?label.split(' · ')[0]:label,
      side:0,unit:key.startsWith('psnr_')?'dB':key==='float_ssim'?'ratio':'points',
      quality:true,scoreKey:key,candidateCount:map.candidate_count,
      seekPicture(a) {
        const missing=missingSources();
        if (missing) return missing;
        if (revision!==graphRevision)
          return link.sourcesChanged(entry)?'Sources changed':'Score belongs to an earlier comparison';
        const pair=map.pairs[rows[a]];
        if (pair) return link.seek(entry,pair,starts);
        return link.gap(entry,a,starts).reason;
      },
      points:map.times_us[0].map((us,a)=>{
        const row=rows[a], b=map.pairs[row]?.[1];
        return {timeUs:us+starts[0],value:values[row]??null,
          otherUs:b==null?null:map.times_us[1][b]+starts[1],
          gap:row>0 && map.pairs[row-1][1]!==b-1};
      })
    }));
  }
  // A report opened without its original files can be inspected separately,
  // but must never appear as this comparison's measurement.
  function summary() {
    if (!complete() || hasScan() || !ready()) return null;
    const data=cached()?.data;
    if (!data) return null;
    const {count,map,working,series}=data;
    const referenceCount=map.reference_count, candidateCount=map.candidate_count;
    const hlg=working?.diagnostic==='hlg-code-values';
    const target=working?.target.slice() ?? [1920,1080];
    const scaled=!!(working?.scaled_for_budget || working?.fit_hd);
    const means=Object.fromEntries(series.slice(0,3).map(r=>[r.key,r.mean]));
    const text=(hlg?'HLG signal only · No HDR viewing prediction. ':'')+
      'VMAF · A '+count+'/'+referenceCount+' · B '+count+'/'+candidateCount+' scored'+
      (map.provenance?' · Unique source pictures · '+map.provenance.repeated+' repeated outputs · '+
        map.provenance.dropped+' skipped inputs':'')+
      (scaled?' · Reduced to '+target.join('×'):'')+
      ' · Scored-pair means · NEG '+means.neg.toFixed(2)+' · v1 '+means.v1.toFixed(2)+
      ' · Legacy '+means.legacy.toFixed(2);
    // Use the same scored pairs as the graphs, including both CAMBI inputs.
    const metrics=series.filter(r=>!r.diagnostic && !Object.hasOwn(nativeModels,r.key) && Number.isFinite(r.mean))
      .map(({label,mean,precision})=>[label,mean.toFixed(precision)]);
    const context=[];
    if (hlg) context.push('HLG base layer only. No HDR viewing prediction.');
    if (working) {
      const assumed=working.assumed709.map((v,i)=>v?'AB'[i]:'').filter(Boolean);
      if (assumed.length) context.push('Limited BT.709 assumed for '+assumed.join(' and '));
      else if (!hlg && working.signal==='bt709') context.push('BT.709');
      const format=working.scoring_format;
      context.push((scaled?'Reduced to ':'Scored at ')+target.join('×'));
      if (typeof format==='string' && /^yuv(420|422|444)p(10le|12le)?$/.test(format)) context.push(format);
      if (working.sources.some(size=>size.some((n,i)=>n!==target[i])))
        context.push('A '+working.sources[0].join('×')+' · B '+working.sources[1].join('×')+' · '+working.kernel);
    }
    if (map.testTape) context.push('The generator fixes the Test Tape picture order. Both file digests and clocks agree.');
    if (map.provenance) context.push('VMAF uses the encoder’s frame order, independently of preview pairs.');
    return {count,referenceCount,candidateCount,hlg,target,scaled,means,text,metrics,
      ...(map.provenance?{encodedOrder:{repeated:map.provenance.repeated,dropped:map.provenance.dropped}}:{}),context:context.join(' · ')};
  }
  const feedback=el('feedback'), meter=el('meter');
  const strip=el('strip'), phase=el('phase'), value=el('value'), level=el('level');
  const stage=el('report-stage');
  stage.onclick=()=>el('details').click();
  function hideStrip() {
    strip.hidden=el('status').hidden=stage.hidden=true;
  }
  function indicate(kind,msg,pair) {
    strip.hidden=false;
    strip.dataset.state=kind;
    el('cancel').hidden=kind!=='busy';
    el('details').title=msg;
    const done=kind==='success', uncertain=kind==='busy' && !pair;
    const scored=done?(cached() ?? report).data:null;
    const stopped=/missing.*tag|tag.*missing|confirm.*709|untagged/i.test(msg)?'Missing color tags':'Stopped · See details';
    phase.textContent=done?'NEG · '+scored.count+' pairs':
      pair?'Scoring':kind==='error'?stopped:msg;
    value.textContent=done?scored.series.find(r=>r.key==='neg').mean.toFixed(2):
      pair?(Number(pair[1])-1)+'/'+pair[2]:kind==='error'?'Retry ↗':'';
    level.classList.toggle('waiting',uncertain);
    const ratio=done?1:pair?(Number(pair[1])-1)/Number(pair[2]):0;
    level.firstElementChild.style.clipPath=uncertain?'':'inset(0 '+(100-100*ratio)+'% 0 0)';
    const status=el('status');
    status.hidden=false;
    status.textContent=msg;
    stage.hidden=done;
    if (!done) stage.textContent='VMAF · '+(kind==='error'?stopped:msg)+' ↗';
    if(kind==='busy') inspect.textContent='Scoring in progress';
  }
  el('details').onclick=()=>{
    if(strip.dataset.state==='error') return open();
    const tab=document.getElementById('tab-vmaf');
    tab.click();
    tab.focus({preventScroll:true});
    tab.scrollIntoView({block:'nearest'});
  };
  function savedGraphStatus(entry) {
    return 'Saved VMAF · '+(link.unavailable(entry) ?? 'Sources verified for picture review');
  }
  function confirmedText(entry) {
    if (entry.detached || heldReading===entry) return 'Report only · '+link.unavailable(entry);
    const {map,count}=entry.data;
    const verification=entry.verifiedCopies?.length?
      'Originals verified for scoring. Displayed playback '+(entry.verifiedCopies.length===1?'copy':'copies')+
        ' verified on '+entry.verifiedCopies.join(' and '):'Both file digests match';
    const evidence=entry.reviewEvidence?.length?' · Scored '+entry.reviewEvidence.join(' and '):'';
    if (map.testTape) return verification+evidence+' · Test Tape frame order · '+count+
        '/120 pairs scored'+(map.testTape==='pan'?' · 80 held outputs excluded':'');
    if (!map.provenance) {
      const {reference_count:a,candidate_count:b}=map;
      const coverageKnown=Number.isSafeInteger(count) && count>0 &&
        [a,b].every(total=>Number.isSafeInteger(total) && total>=count);
      return verification+evidence+'. '+(coverageKnown?
        'Scored pairs cover '+count+'/'+a+' frames in A and '+count+'/'+b+' in B.':
        'Scored-pair coverage unavailable.');
    }
    return verification+evidence+'. Encoder order · '+count+' distinct source pictures scored · '+
      map.provenance.repeated+' repeated outputs · '+map.provenance.dropped+' skipped inputs'+
      (entry.data.working?.active_picture_b?' · Active picture only':'');
  }
  function note(msg,kind=operation?'busy':'ready') {
    feedback.dataset.state=kind;
    meter.hidden=kind!=='busy';
    const pair=/^Scoring pair (\d+) of (\d+)/.exec(msg);
    if (pair) {
      meter.max=Number(pair[2]);
      // The worker announces a pair before submitting it to the scorer.
      meter.value=Number(pair[1])-1;
    } else meter.removeAttribute('value');
    el('state').textContent=msg;
    if(kind==='queued'||kind==='busy'||kind==='success'||kind==='error') indicate(kind,msg,pair);
  }
  const queued=()=>!strip.hidden && strip.dataset.state==='queued';
  function queue(waiting) {
    if (operation || waiting===queued()) return;
    if (waiting) note('Queued · after picture matching','queued');
    else {
      hideStrip();
      note(helpText());
    }
    sync();
  }
  const scanLimit='VMAF measures progressive originals. Set both deinterlace controls to Off in Cadence.';
  const inspect=el('inspect');
  let returnFocus;
  function overview() {
    overviewCursor=null;
    onSummary?.(summary());
    const box=el('overview');
    box.replaceChildren();
    if (hasScan()) {
      inspect.textContent='VMAF requirements';
      add(box,'p','',scanLimit);
      return;
    }
    const saved=cached();
    inspect.textContent=operation && feedback.dataset.state==='busy'?'Scoring in progress':saved?'View scores and graphs':complete()?'VMAF options':'Choose VMAF clips';
    if (!saved) {
      add(box,'p','',helpText().replace(' above.',' in the VMAF window.'));
      add(box,'p','','Compare completed files at different sizes. Only matched pictures contribute to the score.');
      return;
    }
    const {map,count,series,working}=saved.data;
    if(working?.diagnostic==='hlg-code-values') add(box,'p','','HLG signal only · No HDR viewing prediction.');
    const area=comparisonArea(working);
    if (area) add(box,'p','',area);
    if(working?.scaled_for_budget || working?.fit_hd) add(box,'p','','Scored at '+working.target.join(' × ')+'.');
    if (map.provenance) add(box,'p','','Encoder order · '+count+' unique source pictures · '+map.provenance.repeated+
      ' repeated outputs · '+map.provenance.dropped+' skipped inputs. Save the report separately. Tape graphs require a different format.');
    else add(box,'p','',(!complete()?'Report only · ':'')+count+' scored pairs · A '+count+'/'+map.reference_count+
      ' · B '+count+'/'+map.candidate_count+' frames scored');
    scoreCoverage(box,saved.data);
    const metrics=add(box,'div','instrument-models');
    for (const r of series.slice(0,3)) {
      const model=add(metrics,'div','');
      add(model,'small','',r.label.replace(/^VMAF /,''));
      add(model,'b','',r.mean.toFixed(2));
    }
    const plot=add(box,'canvas','vm-playhead');
    plot.width=760;plot.height=172;
    plot.setAttribute('aria-label','VMAF NEG per reference frame. Gaps indicate unscored frames.');
    const ctx=plot.getContext('2d'), dx=plot.width/map.reference_count;
    const clock=add(box,'p','vm-clock');
    const showInterval=selectedScoreInterval(box,map);
    add(box,'small','','NEG by A frame · 0–100 · Click or use arrows to inspect scored pairs.');
    // Cache the bars once per view. Playback only moves the marker.
    const bars=document.createElement('canvas');
    bars.width=plot.width;bars.height=plot.height;
    const bg=bars.getContext('2d');
    bg.fillStyle='#213a3c';
    for(let i=1;i<4;i++)bg.fillRect(0,i*43,plot.width,1);
    bg.fillStyle='#85e3c9';
    map.pairs.forEach(([a],i)=>{
      const h=Math.max(1,1.62*Math.min(100,series[0].values[i]));
      bg.fillRect(a*dx+Math.min(1,dx/4),plot.height-h,Math.max(1,dx-2),h);
    });
    const cursor=scoreCursor(saved,plot,link,(a,i,note,remember)=>{
      showInterval?.(i);
      ctx.clearRect(0,0,plot.width,plot.height);
      ctx.drawImage?.(bars,0,0);
      if (a>=0) {
        ctx.fillStyle='#ffc197';
        ctx.fillRect((a+.5)*dx-2,0,4,plot.height);
      }
      if (remember && i>=0 && saved.generated) saved.selection={row:i,metric:'neg'};
      clock.textContent=i<0?note:note+' · A '+a+' / B '+map.pairs[i][1]+' · NEG '+series[0].values[i].toFixed(2);
      return clock.textContent;
    },()=>overviewCursor===cursor && !bay.hidden);
    overviewCursor=cursor;
    cursor.refresh(saved.selection?.row??0);
  }
  bay.addEventListener('benchactive',overview);
  // Let the operator check the inputs and color settings before starting a manual score.
  inspect.onclick=()=>open(false,undefined,inspect);
  function present(entry,relinkedSelection) {
    heldReading=null;
    report=entry;
    el('browser').hidden=!!desktop || !!entry;
    view.classList.toggle('scored',!!entry);
    el('profile').hidden=!!entry;
    el('options').hidden=!!entry;
    const setup=picture()?.[0];
    el('profile').textContent=(setup?'Using Size & luma · '+(setup.target.length?setup.target.join('×'):'Reference A')+' · '+setup.kernel+'. ':
      'Phone rotation is applied before B fits A. ')+'Only matched frames count. Choose two progressive BT.709 clips or two BT.2020 HLG clips. Both files are read to the end, regardless of deck start and length.';
    readings.hidden=el('csv').hidden=el('json').hidden=!entry;
    el('help').open=false;
    el('help').hidden=el('sources').hidden=false;
    readings.replaceChildren();
    const cursor=entry?drawQuality(readings,entry,link,()=>view.open && detailCursor===cursor,relinkedSelection):null;
    detailCursor=cursor;
    overview();
  }
  const complete=()=>!!(localFiles.a && localFiles.b);
  function describeReview() {
    // Only a selected Mac delivery has this binding. Keep the actual files
    // and names in the source keys, including unrelated same-name picks.
    const note=el('av1-review');
    if (!note) return;
    const show=desktop && !report?.archived && complete() && isAV1Review(localFiles.b);
    note.hidden=!show;
    for (const key of [el('b'),run]) {
      if (show) key.setAttribute('aria-describedby',note.id);
      else if (key.getAttribute('aria-describedby')===note.id) key.removeAttribute('aria-describedby');
    }
  }
  function sync() {
    describeReview();
    for (const side of ['a','b']) {
      const b=el(side);
      b.lastChild.textContent=localFiles[side]?.name || (side==='a'?'Choose reference':'Choose encode');
      b.disabled=!!operation;
    }
    assume.disabled=!!operation;
    run.hidden=!!operation || !!report?.archived;
    run.textContent=report?'Score again':feedback.dataset.state==='error'?'Retry VMAF':'Run VMAF';
    run.disabled=!!operation || queued() || !complete() || hasScan();
    el('choose').disabled=!!operation || queued() || hasScan();
    el('stop').hidden=!operation;
  }
  function cancel() {
    if (!operation) return;
    operation.controller.abort();
    if (operation.native) desktop.postMessage({op:'cancelVmaf'}).catch(()=>{});
    operation=null;
    sync();
    note('Cancelled. No new score saved.');
    indicate('ready','Cancelled');
    overview();
  }
  assume.onchange=()=>{
    cancel();
    if (!queued()) {hideStrip();note(helpText());}
    present(null);
    sync();
  };
  function changed() {
    const reading=view.open && report;
    const focused=document.activeElement;
    if (focused && (el('overview').contains(focused) || readings.contains(focused))) focused.blur();
    preview=null;
    revision++;
    cancel();
    hideStrip();
    assume.checked=false;
    el('options').open=false;
    if (reading?.archived || reading?.detached || (reading && (heldReading===reading || missingSources()))) {
      if (!reading.archived) heldReading=reading;
      detailCursor?.refreshAvailability();
      overview();
      note(reading.archived ? savedGraphStatus(reading) : confirmedText(reading));
      sync();
      return;
    }
    present(null);
    describeReview();
    // Replacing a take also invalidates the previous result in a closed dialog.
    if (view.open) {
      note(helpText());
      sync();
    } else {
      note('', 'ready');
    }
  }
  // The player only passes a saved assumption for an exact in-memory pair.
  // Never enable it for another file or an unverified, imported preview.
  function recall(assume709=false) {
    if (operation || !ready() || !complete() || hasScan()) return;
    const before=assume.checked;
    if (assume709) assume.checked=true;
    const entry=cached();
    if (!entry) { assume.checked=before; return; }
    if (view.open && report?.archived) {
      detailCursor?.refreshAvailability();
      overview();
    } else if (view.open && report===entry && !heldReading) {
      // The same score can follow a new preview without replacing its focused controls.
      detailCursor?.follow();
      overview();
    } else present(entry);
    note(view.open && report?.archived ? savedGraphStatus(report) : 'Saved score for these files','success');
    sync();
  }
  async function evaluate(input,guard) {
    // Automatic jobs live in the monitor. They never open or focus a dialog.
    const inline=!!guard;
    if (operation || (!inline && !view.open)) return;
    if (!inline) onManual?.();
    const schedule=scheduleFor();
    const job={native:!!desktop && !input,controller:new AbortController()}, pair=[localFiles.a,localFiles.b];
    const current=()=>operation===job && schedule===scheduleFor() && (inline || view.open) && localFiles.a===pair[0] && localFiles.b===pair[1] && (!guard || guard());
    job.inline=inline;
    operation=job;
    note(input?'Opening the report…':'Checking both files for VMAF…');
    sync();
    if (!inline) feedback.scrollIntoView({block:'nearest'});
    const problem=message=>{throw new Error(message);};
    try {
      if (hasScan()) problem(scanLimit);
      if ((!input || complete()) && !ready()) problem('Wait for the current comparison before verifying sources.');
      let text, playbackChecks;
      if(input) {
        note('Checking the local report…');
        if (input.size>qualityBytes) problem('Choose a report under 16 MiB.');
        text=await input.text();
        if (desktop && complete() && pair.some(isNativePlaybackCopy)) {
          playbackChecks=(await desktop.postMessage({op:'playbackChecks'}))?.playbackChecks;
        }
      } else {
        if (!complete()) problem('Choose both clips.');
        const assume709=assume.checked || await demoPair(pair);
        if (!current()) return;
        if(!desktop) {
          const {scoreBrowser}=await import('./quick-score.js?v=studio1815');
          if (!current()) return;
          text=await scoreBrowser(pair,job.controller.signal,msg=>{if(current())note(msg);},{assume709,match,schedule});
        } else {
        if (!complete() || !(await Promise.all([selected.a,selected.b])).every(Boolean))
          problem('Use Choose file on both decks for a native run.');
        if (!current()) return;
        note('Matching and scoring the full files on this Mac…');
        const settings=picture();
        const phases=new Map([
          ['starting','Starting native measurement…'],
          ['checking-a','Checking the reference format and clock…'],
          ['checking-b','Checking the encode format and clock…'],
          ['preparing-a','Preparing the reference for matching…'],
          ['preparing-b','Preparing the encode for matching…'],
          ['matching','Matching pictures on the two timelines…'],
          ['precision-a','Reading the original reference at scoring precision…'],
          ['precision-b','Reading the original encode at scoring precision…'],
          ['scoring','Measuring VMAF and picture details…'],
          ['verifying','Verifying the report…']
        ]);
        let phase='',polling=false;
        const tick=setInterval(async()=>{
          if(polling || !current()) return;
          polling=true;
          try {
            const state=await desktop.postMessage({op:'vmafProgress'});
            if(current() && phases.has(state?.phase) && state.phase!==phase) {
              phase=state.phase;
              note(phases.get(phase));
            }
          } catch { /* A previous bridge may have no progress channel. */ }
          finally { polling=false; }
        },1500);
        try {
          const reply=await desktop.postMessage({op:'vmaf',...(assume709?{assume709}:{}),...(settings?{picture:settings}:{})});
          text=reply?.json;
          playbackChecks=reply?.playbackChecks;
        } finally { clearInterval(tick); }
        }
      }
      if (!current()) return;
      const data=nativeQuality(text,complete()?{schedule,pair}:undefined);
      const verifiedCopies=[], reviewEvidence=[];
      if (complete()) {
        note('Checking both local files against the report…');
        if (!globalThis.crypto?.subtle) problem('Use HTTPS or localhost for file verification.');
        for (const [i,f] of pair.entries()) {
          if (f.size>256*1024**2) problem('The native VMAF profile accepts up to 256 MiB per file.');
          let hex;
          if (desktop && i===1 && isSavedOriginal(f)) {
            // The saved movie never crosses the bridge. Hash its current
            // native grant independently for fresh and imported reports.
            hex=await desktop.postMessage({op:'savedOriginalDigest',token:f.token});
            if (!current()) return;
            if (typeof hex!=='string' || !/^[a-f0-9]{64}$/.test(hex) || playbackChecks?.[i]?.length)
              problem('Could not verify the saved original on B.');
          } else {
            const digest=await crypto.subtle.digest('SHA-256',await f.arrayBuffer());
            if (!current()) return;
            hex=Array.from(new Uint8Array(digest),v=>v.toString(16).padStart(2,'0')).join('');
          }
          const bound=playbackChecks?.[i];
          const deck=i?'B':'A';
          const requiresBinding=bound?.length || (desktop && isNativePlaybackCopy(f));
          const matches=requiresBinding?
            Array.isArray(bound) && bound.length===2 && bound[0]===data.hashes[i] && bound[1]===hex:
            data.hashes[i]===hex;
          if (!matches) problem('Report does not match deck '+deck+'. Check the files and their order.');
          if (requiresBinding) verifiedCopies.push(deck);
          else {
            const label=scoreEvidence(f);
            if (label) reviewEvidence.push(deck+' '+label);
          }
        }
      }
      if (!current()) return;
      const entry={data,text,key:key(),generated:!input,verifiedCopies,reviewEvidence,
        files:complete()?pair:null,detached:!complete()};
      if (complete()) {
        if (!cache.has(pair[0])) cache.set(pair[0],new WeakMap());
        cache.get(pair[0]).set(pair[1],entry);
      }
      if (report?.archived) detailCursor?.refreshAvailability();
      else {
        // Verifying the same report keeps its reading without seeking either deck.
        const selection=entry.files && report?.text===text &&
          (report.detached || report===heldReading) ? detailCursor?.selection() : undefined;
        present(entry,selection?.row>=0 ? selection : undefined);
      }
      note(report?.archived ? savedGraphStatus(report) : confirmedText(entry),'success');
    } catch (err) {
      if (!current()) return;
      let reason=String(err?.message||err||'Could not score these files.').slice(0,280);
      if (!input && /missing.*tag|tag.*missing|confirm.*709|untagged/i.test(reason)) el('options').open=true;
      note((input?'Report could not open. ':'VMAF stopped. ')+reason+
        (report?' Previous result still shown.':''),'error');
      if (!inline) feedback.focus({preventScroll:true});
      if (!inline) feedback.scrollIntoView({block:'nearest'});
    } finally {
      if (operation===job) {
        operation=null;
        if (guard && !guard()) {
          hideStrip();
          note('The comparison changed. No new score saved.');
        }
        overview();
        sync();
        if (!inline) feedback.scrollIntoView({block:'nearest'});
      }
    }
  }
  const helpText=()=>hasScan()?scanLimit:pendingVideo()?
    'Close this window and choose the video under tape '+pendingVideo().toUpperCase()+'. If scanning is off, turn on Transport stream in Analyzers.':
    complete()?([localFiles.a,localFiles.b].some(file=>file.transportTrim)?
        'VMAF reads the selected program from its first access point. File checks use the video-only decoder copy. Packet graphs use the full recording.':
        'Run VMAF to check both files and score matching frames.'):
    'Choose '+(!localFiles.a && !localFiles.b?'a reference and an encode':(!localFiles.a?'a reference in A':'an encode in B'))+' above.';
  for (const side of ['a','b']) el(side).onclick=()=>document.getElementById(side).click();
  el('browser').textContent='Local decoding · MOV, MP4, MKV, WebM, MXF, AVI and supported TS programs. Your videos stay on this device.';
  function rememberFocus(opener) {
    const previous=document.activeElement;
    returnFocus={previous,opener:opener??previous,reading:!opener &&
      previous?.className==='vm-playhead' && el('overview').contains(previous)};
  }
  function open(start=false,guard,opener) {
    if(view.open)return;
    rememberFocus(opener);
    const inline=operation?.inline;
    const entry=hasScan()?null:cached();
    if (!inline) {
      pause();
      present(entry);
      const retry=strip.dataset.state==='error' && !strip.hidden;
      if(retry) el('options').open=/missing.*tag|tag.*missing|confirm.*709|untagged/i.test(el('state').textContent);
      else if (!queued()) note(entry ? confirmedText(entry) : helpText());
    }
    sync();
    view.showModal();
    view.scrollTop=0;
    if (inline) feedback.scrollIntoView({block:'nearest'});
    if(start && !entry && !run.disabled) return evaluate(null,guard);
  }
  // Called after an offline comparison releases its decoders, or after
  // the Mac activates a saved AV1 original without a preview decoder.
  // Preserve both File identities, the native picker grants and score settings
  // across every await. Share manual scoring, cancellation and digest checks.
  async function runAfterCompare() {
    try {
      if (operation || !ready() || hasScan() || !complete()) return false;
      const {a,b}=localFiles;
      if (![a,b].every((f,i)=>(f instanceof File || (desktop && i===1 && isSavedOriginal(f))) &&
          f.size>0 && f.size<=256*1024**2)) {
        note('VMAF stopped. Choose two nonempty recordings up to 256 MiB each.','error');
        sync();
        return false;
      }
      const grants=desktop ? [selected.a,selected.b] : null;
      const rev=revision, settings=key();
      const guard=()=>rev===revision && localFiles.a===a && localFiles.b===b &&
        (!grants || (selected.a===grants[0] && selected.b===grants[1])) &&
        ready() && !hasScan() && key()===settings;
      if (grants && cached() && !(await Promise.all(grants)).every(Boolean)) return false;
      if (!guard() || operation) return false;
      const entry=cached();
      // Keep the saved graph's controls available during automatic verification.
      if (view.open && report?.archived) {
        detailCursor?.refreshAvailability();
        overview();
      } else present(entry);
      if (entry) note(view.open && report?.archived ? savedGraphStatus(report) : 'Saved score for these files','success');
      else await evaluate(null,guard);
      return guard() && !!cached();
    } catch {
      return false;
    }
  }
  // Looking at the dialog during matching must neither drop a queued job
  // nor cancel its inline worker on close. Stop still cancels either route.
  const closeManual=()=>{if (!operation?.inline) cancel();};
  el('close').onclick=()=>{closeManual();view.close();};
  el('cancel').onclick=el('stop').onclick=cancel;
  view.oncancel=closeManual;
  view.addEventListener('close',()=>{
    if (view.open) return;
    const saved=returnFocus;
    returnFocus=null;
    const active=document.activeElement;
    overview();
    if (!operation?.inline) cancel();
    if (!saved || (active!==document.body && active!==saved.previous && active!==saved.opener &&
        !view.contains(active))) return;
    const target=saved.reading?el('overview').querySelector('.vm-playhead'):saved.opener;
    for (const item of [target,inspect,document.querySelector('.selector [aria-selected="true"]')]) {
      if (!item?.isConnected || item.disabled || item.closest('[hidden]')) continue;
      item.focus({preventScroll:true});
      if (document.activeElement===item) break;
    }
  });
  window.addEventListener('pagehide',changed);
  run.onclick=()=>evaluate(null);
  el('choose').onclick=()=>file.click();
  file.onchange=()=>{const input=file.files[0];file.value='';if (input) evaluate(input);};
  el('csv').onclick=()=>{if(report)saveRows(nativeCSV(report.data),'framealign-vmaf.csv');};
  el('json').onclick=()=>{
    if(!report?.text)return;
    const a=document.createElement('a');
    a.download='quality.json';
    a.href=URL.createObjectURL(new Blob([report.text],{type:'application/json'}));
    a.click();
    setTimeout(()=>URL.revokeObjectURL(a.href),30000);
  };
  // Provide only numeric results. Never export a report identifier or input digest.
  function measurements(){
    if(!summary())return null;
    const {map,series}=cached().data;
    return {columns:['A index','B index',...(map.provenance || map.testTape?[]:['hash distance']),...series.map(s=>s.key)],
            rows:map.pairs.map((pair,i)=>[...pair,...series.map(s=>s.values[i])])};
  }
  // Tape evidence stays local. This separate path never contributes to AI
  // context. An imported report can be inspected but is not a fresh run.
  function tapeEvidence(player) {
    const item=cached();
    if (operation || !item?.generated || item.data.map.provenance) return null;
    const score=summary();
    const {working,hashes,engine,version}=item.data;
    if (!score || !working || (working.diagnostic!==undefined && !score.hlg) ||
        engine!==(desktop?'videobench-mac-vmaf/2':'videobench-web-vmaf/2')) return null;
    return {
      schema:'videobench.vmaf.v1',scope:'full-files',engine,version,player,
      source_sha256:hashes.slice(),models:{...nativeModels},
      mean_milli:Object.fromEntries(Object.keys(nativeModels).map(k=>[k,Math.round(score.means[k]*1000)])),
      counts:[score.referenceCount,score.candidateCount],scored:score.count,
      target:score.target.slice(),signal:score.hlg?'hlg-code-values':'bt709',
      assumed709:working.assumed709.slice(),kernel:working.kernel,format:working.scoring_format
    };
  }
  // A tape stores exactly the numeric series shown by the original scorer.
  // Unlike an imported quality.json it contains no arbitrary report fields.
  function graphEntry() {
    const item=cached();
    if (!operation && item?.generated && !item.data.map.provenance && summary()) return item;
  }
  function tapeSelection() {
    const cursor=graphEntry()?.selection;
    if (cursor) return {...cursor};
  }
  function tapeGraph() {
    const item=graphEntry();
    if (!item) return;
    const {series,map}=item.data;
    return {schema:'videobench.vmaf-graph.v1',columns:series.map(s=>s.key),
      rows:map.pairs.map((pair,i)=>[...pair,...series.map(s=>s.values[i])])};
  }

  // Called only for a verified, validated revision. Keep historical results
  // out of the scoring cache, live progress strip and new comparison settings.
  function openTapeGraph(v,graph,selection,opener) {
    if (view.open) return;
    if (operation) return open(false,undefined,opener);
    rememberFocus(opener);
    pause();
    const {columns,rows}=graph;
    const data={
      count:rows.length,
      map:{reference_count:v.counts[0],candidate_count:v.counts[1],pairs:rows.map(row=>row.slice(0,3))},
      working:{target:v.target,scoring_format:v.format,diagnostic:v.signal},
      series:columns.map((name,i)=>summarize(
        fields.find(([key])=>key===name) || diagnostics.find(([key])=>key===name),
        rows.map(row=>row[i+3])))
    };
    present({data,archived:true,selection,hashes:v.source_sha256});
    sync();
    el('json').hidden=true;
    note('Saved VMAF · '+v.target.join(' × ')+' · '+(v.kernel==='identity'?'No scaling':v.kernel)+
      (v.signal==='bt709'?' · BT.709':' · HLG signal only')+
      (v.assumed709.some(Boolean)?' · BT.709 assumed on '+['A','B'].filter((_,i)=>v.assumed709[i]).join(' and '):''));
    view.showModal();
    view.scrollTop=0;
  }
  function resetInline() {
    preview=null;
    if(operation?.inline) cancel();
    queue(false);
    hideStrip();
  }
  return {changed,open,busy:()=>!!operation,queue,recall,runAfterCompare,summary,measurements,tapeEvidence,tapeGraph,tapeSelection,openTapeGraph,resetInline,track,traces,frameScores};
}
