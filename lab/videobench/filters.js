// Only fixed templates below can reach the clipboard. Media, URLs, reports and
// search terms never participate in command construction.
const match = 'file_recovery=1:regional_recovery=1:texture=1:blend_guard=1:context=1:guard_chroma=1:guard_replays=1';
const video = '[0:v:0][1:v:0]';
const audio = '[0:a:0][1:a:0]';
const bridge = video + 'framealign=' + match;
const pair = bridge + '[a][b];';
const sink = '-f null -';
const paired = "-map '[a]' -map '[b]' " + sink;
const lossless = '-c:v ffv1 -fps_mode passthrough';
const batch = 'Use Beta 5 with equal even dimensions of at least 32 × 32, limited-range SDR yuv420p. Limit each input to 2,048 frames and 134,217,728 pixels (64 frames at 1080p).';
const sharedSound = 'Use continuous sound with at least 0.5 s in common, up to 12 s per input and ±2 s lag. Analysis mixes down to mono at 48 kHz.';
const frame = (id, title, info, graph, output = sink) =>
  ({id, title, info, group:'Matched pictures', engine:'Rust · FrameAlign', graph, output, limits:batch});
const inspect = (id, title, info, chain, track = 'v') =>
  ({id, title, info, group:track === 'v' ? 'Video checks' : 'Audio checks', track, chain});
const sound = (id, title, info, chain) => inspect(id, title, info, chain, 'a');
const scope = (id, title, info, chain, track = 'v') =>
  ({id, title, info, group:'Scope movies', track, chain, output:lossless + ' ' + id + '.mkv'});

const catalog = [
  frame('compare', 'Side by side', 'Inspect accepted pairs with A on the left and B on the right. Gaps disappear from this silent review copy.',
    pair + '[a][b]hstack=inputs=2[out]', lossless + ' pairs.mkv'),
  frame('scenes', 'Scenes & gaps', 'Log hard cuts, repeated shots and timing candidates. Gap candidates stay out of the score.',
    bridge + ':scenes=1:trace_gaps=1[a][b]', paired),
  frame('psnr', 'PSNR', 'Measure signal error by plane in dB. Check the accepted pair count alongside the score.',
    pair + '[b][a]psnr=stats_file=-[out]'),
  frame('ssim', 'SSIM', 'Inspect structural similarity by plane on every accepted pair.',
    pair + '[b][a]ssim=stats_file=-[out]'),
  {...frame('vmaf', 'VMAF NEG + CAMBI', 'Measure quality without enhancement gain and compare banding against A. Requires libvmaf with NEG 0.6.1 and full-reference CAMBI.',
    pair + '[b][a]libvmaf=model=version=vmaf_v0.6.1neg:feature=name=cambi\\\\:full_ref=true:n_threads=1:log_fmt=json:log_path=metrics.json[out]'),
    report:'metrics.json'},
  {id:'native', title:'Native PHAlign', group:'Matched pictures', engine:'C · PHAlign',
    info:'Compare the bounded, eight-frame look-ahead matcher with the Rust run. Log skips and Y/Cb/Cr differences.',
    graph:video + 'phalign=window=8:sadd=1:log=1[a][b]', output:paired, limits:'Use equal-size SDR yuv420p clips.'},
  {id:'av', title:'A/V offset change', group:'Sync', engine:'Rust · AVAlign',
    info:'Sound can support a proposed picture match. Read av_delta_us for the change in sound timing relative to picture. A single estimate cannot describe drift. Edits can make it unknown.',
    graph:video + audio + 'avalign=' + match + '[a][b][ar][br]',
    output:"-map '[ar]' -map '[br]' " + paired, limits:batch + ' ' + sharedSound},
  {id:'audio', title:'Audio delay', group:'Sync', engine:'Rust · AudioAlign',
    info:'Check lag_samples and correlation on the shared interval. Positive lag means B is later. Silence or repeating sound can prevent a lock.',
    graph:audio + 'audioalign[a][b]', output:paired, limits:sharedSound},
  {...inspect('hash', 'Perceptual hashes', 'Print the 64-bit pHash attached to each frame for content and repeat analysis.', 'phash,metadata=print'), engine:'C · pHash'},
  inspect('black', 'Black & frozen video', 'Locate black runs over 100 ms and near-still intervals of at least half a second.',
    'blackdetect=d=0.1,freezedetect=n=-50dB:d=0.5,metadata=print'),
  inspect('cuts', 'Scene cuts', 'Inspect frame change scores and likely hard cuts. Break detection needs additional evidence.', 'scdet=threshold=10,metadata=print'),
  inspect('fields', 'Field order & repeats', 'Inspect interlacing, repeated fields and field dominance before choosing a deinterlacer.', 'idet,metadata=print'),
  inspect('cadence', 'Timing & frame rate', 'Check frame timestamps, durations and the variable frame rate summary.', 'showinfo,vfrdet'),
  inspect('range', 'Broadcast range', 'Find range excursions, temporal outliers and repeated lines. Interpret levels against the source range tag.', 'signalstats=stat=brng+tout+vrep,metadata=print'),
  inspect('edges', 'Macroblocking & blur', 'Estimate visible block boundary artifacts and weak edges. Use the block overlay below for actual decoder partitions.', 'blockdetect,blurdetect,metadata=print'),
  inspect('activity', 'Spatial & temporal activity', 'Trace spatial detail and frame-to-frame luma change through the excerpt.', 'siti,metadata=print'),
  inspect('bars', 'Letterbox & pillarbox', 'Estimate the active picture rectangle from dark borders. Review it before cropping.', 'cropdetect=round=2,metadata=print'),
  sound('loudness', 'Loudness & true peak', 'Read integrated loudness, loudness range and true peak. Requires a build with libswresample.', 'ebur128=peak=true'),
  sound('levels', 'Channel statistics', 'Inspect peak, RMS and DC offset per channel and audio frame.', 'astats=metadata=1:reset=1,ametadata=print'),
  sound('silence', 'Silence by channel', 'Locate channels below −50 dB for at least half a second.', 'silencedetect=noise=-50dB:duration=0.5:mono=1'),
  sound('phase', 'Stereo phase', 'Check stereo compatibility and possible phase reversal. Use a stereo source.', 'aphasemeter=video=0:phasing=1,ametadata=print'),
  sound('timing', 'Audio timestamps', 'Inspect sample counts, formats and timestamps for unexpected discontinuities.', 'ashowinfo'),
  {...scope('blocks', 'Macroblock overlay', 'Draw reported codec block partitions on the video. Requires a decoder that exports encoding parameters, such as software H.264.', 'codecview=block=1'), sideData:'venc_params'},
  {...scope('motion', 'Motion vectors', 'Draw forward and backward prediction vectors on P and B frames. Requires decoder motion-vector support.', 'codecview=mv=pf+bf+bb'), sideData:'mvs'},
  scope('waveform', 'Luma waveform', 'Inspect picture levels across each scan line with a scale overlay.', 'waveform=graticule=green'),
  scope('vectorscope', 'Chroma vectorscope', 'Follow hue and saturation against the chroma axes.', 'vectorscope=mode=color2:graticule=green'),
  scope('histogram', 'Level histogram', 'Review the distribution of levels across all three planes.', 'histogram=display_mode=stack'),
  scope('spectrum', 'Audio spectrum', 'Watch frequency content evolve on a logarithmic frequency scale.', 'showspectrum=s=960x480:slide=scroll:fscale=log', 'a'),
  scope('waves', 'Audio waveform', 'View individual channel envelopes at 25 scope frames per second.', 'showwaves=s=960x360:mode=line:split_channels=1:r=25', 'a'),
  {id:'fps', title:'24 → 29.97 fps', group:'Cadence experiments', track:'v',
    info:'Compare before and after timestamps and checksums for dropped or repeated frames. Uses a constant 30000/1001 fps output clock.',
    chain:'showinfo@before,fps=30000/1001,showinfo@after', output:lossless + ' cadence.mkv'},
  {id:'blend', title:'Half speed · blends', group:'Cadence experiments', track:'v',
    info:'Stretch progressive 24 fps video to twice its duration. Blend intermediate frames at 24 fps. Check the endpoints and compare checksums.',
    chain:'showinfo@before,setpts=2*(PTS-STARTPTS),minterpolate=fps=24:mi_mode=blend,showinfo@after', output:lossless + ' blends.mkv'},
  {id:'ivtc', title:'Inverse telecine', group:'Cadence experiments', track:'v',
    info:'Reconstruct film frames from top-field-first 3:2 telecine at 29.97 fps. Removes one frame per five. Confirm cadence before using this on mixed material.',
    chain:'showinfo@before,fieldmatch=order=tff,decimate=cycle=5,showinfo@after', output:lossless + ' film.mkv'},
  {id:'proxy', title:'Review proxy', group:'Delivery', track:'v',
    info:'Create a silent H.264 review copy, scaled to a 720p box. Use square-pixel SDR material and an FFmpeg build with libx264.',
    chain:'scale=w=1280:h=720:force_original_aspect_ratio=decrease:force_divisible_by=2,format=yuv420p',
    output:'-c:v libx264 -crf 18 -movflags +faststart proxy.mp4'},
  {id:'deinterlace', title:'Field-rate review', group:'Delivery', track:'v',
    info:'Deinterlace to one picture per field. Confirm field order and interlacing first. Produces a silent FFV1 review copy.',
    chain:'bwdif=mode=send_field:parity=auto:deint=all', output:lossless + ' progressive.mkv'},
];

// Keep the graph and output arguments private, including when tests enumerate recipes.
export const FILTERS = Object.freeze(catalog.map(({id,title,group,track}) => Object.freeze({id,title,group,track})));
export function filterCommand(id, deck = 'a') {
  const item = catalog.find(entry => entry.id === id);
  if (!item || !['a','b'].includes(deck)) throw new RangeError('Unknown filter or deck');
  const sideData = item.sideData ? '-export_side_data +' + item.sideData + ' ' : '';
  const input = '  ' + sideData + '-protocol_whitelist file -f mov -enable_drefs 0 -use_absolute_path 0 -i ';
  const paths = ['reference.mp4','encode.mp4'];
  const files = item.track ? [paths[deck === 'a' ? 0 : 1]] : paths;
  const graph = item.graph || '[0:' + item.track + ':0]' + item.chain + '[out]';
  const output = item.output || sink;
  const guard = item.report ? 'test ! -e metrics.json && test ! -L metrics.json && ' : '';
  return [
    guard + (item.engine ? 'ffmpeg-phalign' : 'ffmpeg') + ' -hide_banner -nostdin -nostats -n -xerror -filter_complex_threads 1',
    ...files.map(name => input + name),
    "  -filter_complex '" + graph + "'",
    '  ' + (graph.endsWith('[out]') ? "-map '[out]' " : '') + output,
  ].join(' \\\n');
}

function element(tag, className, text) {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text) node.textContent = text;
  return node;
}

export function mountFilters(host) {
  const panel = element('div', 'fx');
  const bar = element('div','fx-bar');
  function control(label, tag) {
    const field = element('label', '', label);
    const input = element(tag);
    field.append(input);
    bar.append(field);
    return input;
  }
  const search = control('Find a filter', 'input');
  search.type = 'search';
  search.placeholder = 'Search ' + catalog.length + ' chains';
  search.maxLength = 80;
  const list = control('FFmpeg chain', 'select');
  const source = control('Input', 'select');
  source.add(new Option('A · Reference', 'a'));
  source.add(new Option('B · Encode', 'b'));
  source.add(new Option('A + B', 'pair'));
  const empty = element('p', 'fx-none', 'No matching filters. Clear the search to see all chains.');
  empty.setAttribute('role','status');
  const details = element('div', 'fx-details');
  const route = element('div', 'fx-route');
  const engine = element('span');
  const destination = element('span');
  route.append(engine, destination);
  const info = element('p');
  const code = element('pre');
  code.tabIndex = 0;
  code.setAttribute('aria-label','Local shell command');
  const foot = element('div','fx-foot');
  const copy = element('button','','Copy command');
  copy.type = 'button';
  const note = element('p');
  const status = element('span');
  status.setAttribute('role','status');
  foot.append(copy,note,status);
  details.append(route,info,code,foot);
  panel.append(bar,empty,details,inventory());
  host.replaceChildren(panel);
  let deck = 'a';
  function show() {
    const item = catalog.find(row => row.id === list.value);
    details.hidden = !item;
    empty.hidden = Boolean(item);
    list.disabled = !item;
    source.disabled = !item?.track;
    source.options[2].disabled = Boolean(item?.track);
    source.value = item?.track ? deck : 'pair';
    status.textContent = '';
    code.textContent = '';
    if (!item) return;
    engine.textContent = item.engine ? 'ffmpeg-phalign · ' + item.engine :
      'Stock FFmpeg · ' + (item.track === 'a' ? 'Audio' : 'Video');
    destination.textContent = '→ ' + (item.report || (item.output?.endsWith('.mkv') || item.output?.endsWith('.mp4')
      ? item.output.split(' ').at(-1) : 'Terminal'));
    info.textContent = item.info;
    code.textContent = filterCommand(item.id, deck);
    const scopeNote = item.output?.includes(lossless) ? 'Silent FFV1 copy. Allow space for lossless video. ' : '';
    note.textContent = 'Run in a local POSIX shell with the named MP4 files in a fresh folder. ' + scopeNote + (item.limits || '');
  }
  function find() {
    const previous = list.value;
    const terms = search.value.trim().toLowerCase().split(/\s+/);
    const groups = new Map();
    list.replaceChildren();
    for (const item of catalog) {
      const keywords = [item.title, item.group, item.engine || 'stock FFmpeg', item.info, item.chain, item.graph,
        item.track === 'a' ? 'audio' : item.track === 'v' ? 'video' : 'pair'].join(' ').toLowerCase();
      if (!terms.every(word => keywords.includes(word))) continue;
      if (!groups.has(item.group)) {
        const group = element('optgroup');
        group.label = item.group;
        groups.set(item.group, group);
        list.append(group);
      }
      groups.get(item.group).append(new Option(item.title, item.id));
      if (item.id === previous) list.value = previous;
    }
    show();
  }
  copy.addEventListener('click', async () => {
    const text = code.textContent;
    if (!text) return;
    try {
      await navigator.clipboard.writeText(text);
      if (code.textContent === text) status.textContent = 'Copied';
    } catch {
      if (code.textContent !== text) return;
      const range = document.createRange();
      range.selectNodeContents(code);
      const selection = window.getSelection();
      selection.removeAllRanges();
      selection.addRange(range);
      status.textContent = 'Selected. Use Copy.';
    }
  });
  search.addEventListener('input',find);
  list.addEventListener('change',show);
  source.addEventListener('change',() => { deck = source.value === 'b' ? 'b' : 'a'; show(); });
  find();
}

// Older FFmpeg versions include a third flag for commands. Preserve dynamic
// and source/sink pads rather than treating every filter as audio or video.
const listBytes = 256 * 1024;
export function parseFilterList(text) {
  if (typeof text !== 'string' || text.length > listBytes || new TextEncoder().encode(text).length > listBytes)
    throw new Error('Select a filter list up to 256 KiB.');
  const entries = [];
  const row = /^\s*[T.][S.][C.]?\s+([A-Za-z0-9_]{1,80})\s+([AVN|]{1,32})->([AVN|]{1,32})\s+(.+)$/;
  for (const line of text.split(/\r?\n/)) {
    if (line.length > 1024) continue;
    const fields = line.match(row);
    if (!fields) continue;
    const [,name,input,output,description] = fields;
    if (entries.length >= 2048) throw new Error('Filter list exceeds 2,048 entries.');
    entries.push({name,input,output,description});
  }
  if (!entries.length) throw new Error('No FFmpeg filters found. Choose the text output of -filters.');
  return entries;
}

export function searchFilterList(entries, track, query) {
  const term = query.trim().toLowerCase();
  return entries.filter(({name,input,output,description}) => {
    switch (track) {
      case 'pair': if (!/^(AA|VV)$/.test(input)) return false; break;
      case 'source': if (input !== '|') return false; break;
      case 'sink': if (output !== '|') return false; break;
      default: if (track && !input.includes(track)) return false;
    }
    return !term || (name + ' ' + description).toLowerCase().includes(term);
  });
}

function inventory() {
  const box = element('details','fx-inventory');
  box.append(element('summary','','Inspect an installed FFmpeg build'));
  box.append(element('p','','Save either list in a fresh folder. Browse it here locally. The list is read-only and leaves the commands above unchanged.'));
  box.append(element('pre','',[
    '(set -C; ffmpeg -hide_banner -filters > filters.txt)',
    '(set -C; ffmpeg-phalign -hide_banner -filters > phalign-filters.txt)',
  ].join('\n')));
  const label = element('label','','Filter list · TXT up to 256 KiB');
  const file = element('input');
  file.type = 'file';
  file.accept = '.txt,.log,text/plain';
  label.append(file);
  const fields = element('div','fx-bar');
  const find = element('label','','Search this build');
  const search = element('input');
  search.type = 'search';
  search.placeholder = 'Filter or description';
  search.maxLength = 80;
  find.append(search);
  const by = element('label','','Filter type');
  const track = element('select');
  for (const [value,name] of [['','All types'],['V','Video input'],['A','Audio input'],['pair','Two video or audio inputs'],
      ['N','Dynamic input'],['source','Sources'],['sink','Sinks']]) {
    track.add(new Option(name,value));
  }
  by.append(track);
  fields.append(find,by);
  const count = element('p','fx-count');
  count.setAttribute('role','status');
  const rows = element('ul');
  rows.tabIndex = 0;
  rows.setAttribute('aria-label','Imported FFmpeg filters');
  const key = element('p','fx-key','Input → output · V video · A audio · N dynamic · | source or sink');
  box.append(label,fields,count,key,rows);
  let entries = [];
  let revision = 0;
  function render() {
    fields.hidden = key.hidden = !entries.length;
    const hits = searchFilterList(entries,track.value,search.value);
    count.textContent = entries.length ? hits.length + ' of ' + entries.length + ' filters' : '';
    rows.hidden = !hits.length;
    const results = document.createDocumentFragment();
    for (const {name,input,output,description} of hits) {
      const row = element('li');
      row.append(element('b','',name),element('code','',input + ' → ' + output), element('span','',description));
      results.append(row);
    }
    rows.replaceChildren(results);
    rows.scrollTop = 0;
  }
  file.addEventListener('change', async () => {
    const id = ++revision;
    const selected = file.files[0];
    entries = [];
    search.value = track.value = '';
    render();
    if (!selected) return;
    if (selected.size > listBytes) {
      count.textContent = 'Select a filter list up to 256 KiB.';
      return;
    }
    try {
      const data = await selected.arrayBuffer();
      if (id !== revision) return;
      entries = parseFilterList(new TextDecoder('utf-8',{fatal:true}).decode(data));
      render();
    } catch (error) {
      if (id === revision) count.textContent = error.constructor === Error ? error.message : 'Choose a UTF-8 text list from FFmpeg.';
    }
  });
  search.addEventListener('input',render);
  track.addEventListener('change',render);
  render();
  return box;
}
