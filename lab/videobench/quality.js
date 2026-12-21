// Keep the command independent of filenames, URLs and imported reports.
const controls = [
  ['VMAF', 'NEG · v1 · legacy'],
  ['PSNR', 'Signal error', 'name=psnr'],
  ['SSIM', 'Structure', 'name=float_ssim'],
  ['CAMBI', 'Added banding', 'name=cambi\\\\:full_ref=true'],
];
const filter = '[0:v:0][1:v:0]framealign=relock=1:texture=1:blend_guard=1:context=1:guard_chroma=1:guard_replays=1[vr][vc]';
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
  if (typeof text !== 'string' || !text || text.length > maxBytes) throw invalid;
  const data = JSON.parse(text);
  const frames = data?.frames;
  if (!Array.isArray(frames) || !frames.length || frames.length > 2048 ||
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
  ['block', 'Blockiness', 3, 'max', 'Peak'],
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
  add(stats, 'span', '', 'Mean ' + (row.activity ? row.mean.toFixed(2) : format(row.mean)));
  const jump = add(stats, 'button', '', row.mark + ' ' + format(row.value) + ' · #' + row.worst);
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

function importer(panel, info, filename, parse, render) {
  const files = add(info, 'div', 'q-files');
  const pick = add(files, 'input', filename === 'signals.json' ? 's-file' : 'q-file');
  pick.type = 'file';
  pick.accept = '.json,application/json';
  pick.hidden = true;
  const open = add(files, 'button', 'q-open', 'Open ' + filename);
  const sample = add(files, 'button', 'q-example', filename === 'signals.json' ? 'Sample signals' : 'Sample with CAMBI');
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
  sample.addEventListener('click', async () => {
    clear();
    const current = revision;
    status.textContent = 'Loading the generated example…';
    try {
      const {examples} = await import('./example-reports.js?v=beta2-vmaf321');
      if (current !== revision) return;
      render(report, parse(JSON.stringify(examples[filename])));
      const heading = report.querySelector('h3');
      if (filename === 'quality.json') heading.textContent = 'Test pattern · ' + heading.textContent.replace('Imported FFmpeg report', 'FFmpeg');
      const source = add(report, 'p', 'q-notice', 'Separate FFmpeg example · A has 48 pictures. B drops picture 15 and closes the gap. These readings belong to the test pattern only.');
      report.prepend(source);
      remove.hidden = false;
      status.textContent = 'Sample report · generated H.264 test pattern at 24 fps.';
    } catch {
      if (current !== revision) return;
      clear();
      status.textContent = 'Could not load this example. Try opening a local report.';
    }
  });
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
  add(panel, 'h2', '', 'Signal analysis');
  add(panel, 'p', 'q-guide', 'Inspect perceptual activity, black frames, freezes, blockiness, color, cadence and precision. In the VideoBench checkout, use Python 3 with FFmpeg and ffprobe to inspect two trusted local MP4s. Each deck reports up to 2,048 frames.');
  const box = add(panel, 'div', 'q-console');
  add(box, 'pre', '', 'python3 tools/inspect_video.py reference.mp4 encode.mp4 > signals.json');
  return importer(panel, box, 'signals.json', parseSignalsReport, showSignals);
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
  const guide = add(panel, 'p', 'q-guide', 'For VMAF use libvmaf 3.2.1, Python 3 and ffprobe. Use 1–64 progressive, limited-range BT.709 SDR frames at 1920×1080 and up to 30 fps. For smaller SDR clips, switch VMAF off. For HDR or unknown color tags, use Signal analysis. Save this Netflix model beside both clips as ');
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
  add(details, 'p', '', 'Use a POSIX shell and ffmpeg-phalign with the Rust framealign filter and libvmaf. The VMAF command verifies the file digest and video tags before running NEG, standard v1 and legacy on the same pairs. Use short, equal-size, limited-range 8-bit YUV420P clips. Both must finish before scoring. The bridge limits are 2,048 frames per input and 268,435,456 pixels combined.');
  add(details, 'p', '', 'The command replaces alignment.log and, when scoring, quality.json. The log maps each pair to the original frame numbers. The report uses full-resolution matched pairs, per-plane PSNR, floating-point SSIM and full-reference CAMBI when selected. Browser previews use a separate sample map.');
  const home = add(details, 'a', '', 'Run both reports with Docker or Podman ↗');
  home.href = 'https://github.com/groovybits/videobench/blob/main/HOME.md#offline-analysis';
  const quality = importer(panel, info, 'quality.json', parseQualityReport, showReport);
  const {status} = quality;
  const signalReport = mountSignals(document.getElementById('signals-panel'));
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
