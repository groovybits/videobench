// Keep the command independent of filenames, URLs and imported reports.
const controls = [
  ['VMAF', 'Perceptual quality'],
  ['PSNR', 'Signal error', 'name=psnr'],
  ['SSIM', 'Structure', 'name=float_ssim'],
  ['CAMBI', 'Added banding', 'name=cambi\\\\:full_ref=true'],
];
const filter = '[0:v:0][1:v:0]framealign=relock=1:texture=1:blend_guard=1:context=1:guard_chroma=1:guard_replays=1[vr][vc]';

export function qualityCommand(selected) {
  const features = controls.filter(([name, , feature]) => feature && selected.has(name)).map(c => c[2]);
  // An explicit empty model disables libvmaf's implicit default VMAF model.
  const model = selected.has('VMAF') ? 'version=vmaf_v0.6.1' : '';
  const options = features.length ? ':feature=' + features.join('|') : '';
  const score = model || options
    ? ';[vc][vr]libvmaf=model=' + model + options + ':log_fmt=json:log_path=quality.json[q]' : '';
  return [
    'ffmpeg-phalign -hide_banner -nostdin -nostats',
    '  -protocol_whitelist file -f mov -enable_drefs 0 -use_absolute_path 0 -i reference.mp4',
    '  -protocol_whitelist file -f mov -enable_drefs 0 -use_absolute_path 0 -i encode.mp4',
    "  -filter_complex '" + filter + score + "'",
    (score ? "  -map '[q]'" : "  -map '[vr]' -map '[vc]'") + ' -f null - 2>alignment.log',
  ].join(' \\\n');
}

const maxBytes = 4 * 1024 * 1024;
const fields = [
  ['vmaf', 'VMAF', 2],
  ['psnr_y', 'PSNR Y · dB', 2],
  ['psnr_cb', 'PSNR Cb · dB', 2],
  ['psnr_cr', 'PSNR Cr · dB', 2],
  ['float_ssim', 'SSIM', 5],
  ['cambi_full_reference', 'CAMBI · added', 3],
];

// Recompute the means from individual pairs. Never render unknown keys or strings.
export function parseQualityReport(text) {
  const invalid = new Error('Invalid or incomplete FFmpeg quality report');
  if (typeof text !== 'string' || !text || text.length > maxBytes) throw invalid;
  const frames = JSON.parse(text)?.frames;
  if (!Array.isArray(frames) || !frames.length || frames.length > 2048 ||
      frames.some((f,i) => f?.frameNum !== i || !f.metrics || typeof f.metrics !== 'object' || Array.isArray(f.metrics))) throw invalid;
  const rows = [];
  for (const [key, label, precision] of fields) {
    if (!frames.some(f => Object.hasOwn(f.metrics, key))) continue;
    const lowerIsBetter = key === 'cambi_full_reference';
    let sum = 0, worst = 0;
    for (const [i, {metrics}] of frames.entries()) {
      const value = metrics[key];
      if (!Object.hasOwn(metrics, key) || !Number.isFinite(value) || Math.abs(value) > 10000) throw invalid;
      sum += value;
      const prev = frames[worst].metrics[key];
      if (lowerIsBetter ? value > prev : value < prev) worst = i;
    }
    rows.push({key, label, precision, mean: sum / frames.length, worst, value: frames[worst].metrics[key]});
  }
  if (!rows.length) throw invalid;
  return {count: frames.length, rows};
}

function add(parent, tag, className, text) {
  const el = document.createElement(tag);
  if (className) el.className = className;
  if (text) el.textContent = text;
  if (tag === 'button') el.type = 'button';
  parent.append(el);
  return el;
}

function showReport(container, {count, rows}) {
  const table = add(container, 'table');
  add(table, 'caption', '', 'Imported FFmpeg report · ' + count + (count === 1 ? ' pair' : ' pairs'));
  const head = add(add(table, 'thead'), 'tr');
  for (const name of ['Metric', 'Mean', 'Worst', 'Pair #']) add(head, 'th', '', name).scope = 'col';
  const body = add(table, 'tbody');
  for (const r of rows) {
    const row = add(body, 'tr');
    add(row, 'th', '', r.label).scope = 'row';
    for (const value of [r.mean, r.value]) add(row, 'td', '', value.toFixed(r.precision));
    add(row, 'td', '', String(r.worst));
  }
  add(container, 'p', '', 'Means use only matched pictures. Lower CAMBI means less added banding. Pair # starts at 0 and points to the worst value in alignment.log. Check the skipped frames before relying on the mean.');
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
  add(panel, 'p', 'q-guide', 'Choose metrics, then run the command in a fresh folder with two trusted, self-contained MP4 files named reference.mp4 and encode.mp4. The custom ffmpeg-phalign build runs locally. Open its JSON report here.');
  const consoleBox = add(panel, 'div', 'q-console');
  const command = add(consoleBox, 'pre');
  command.tabIndex = 0;
  command.setAttribute('aria-label', 'Local shell command');
  const copy = add(consoleBox, 'button', 'q-copy', 'Copy command');
  const info = add(panel, 'div', 'q-info');
  const details = add(info, 'details');
  add(details, 'summary', '', 'Input limits & outputs');
  add(details, 'p', '', 'Use a POSIX shell and ffmpeg-phalign with the Rust framealign filter and libvmaf. Tested on bridge.12. Use short, equal-size, limited-range 8-bit YUV420P clips. Both must finish before scoring. The limits are 2,048 frames per input and 268,435,456 pixels combined, about 64 frames per side at 1080p.');
  add(details, 'p', '', 'The command replaces alignment.log and, when scoring, quality.json. The log maps each pair to the original frame numbers. The report uses full-resolution matched pairs, per-plane PSNR, floating-point SSIM and full-reference CAMBI when selected. Browser previews use a separate sample map.');
  const files = add(info, 'div', 'q-files');
  const pick = add(files, 'input');
  pick.type = 'file';
  pick.accept = '.json,application/json';
  pick.hidden = true;
  const open = add(files, 'button', 'q-open', 'Open quality.json');
  const remove = add(files, 'button', '', 'Clear report');
  remove.hidden = true;
  const status = add(panel, 'p', 'q-status');
  status.setAttribute('role', 'status');
  const report = add(panel, 'div', 'q-report');
  const selected = new Set(controls.map(c => c[0]));
  let revision = 0;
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
    try {
      const text = await file.text();
      if (revision !== current) return;
      showReport(report, parseQualityReport(text));
      remove.hidden = false;
      status.textContent = 'Report loaded locally. Check that it belongs to the clips you intended to test.';
    } catch {
      if (revision === current) status.textContent = 'Could not read this report. Choose the quality.json from a successful run with at least one metric.';
    }
  });
  return {clear};
}
