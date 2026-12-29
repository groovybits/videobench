// node tests/ui/delivery-args.cjs
// Requires Node 18+, FFmpeg with scale=reset_sar, x264/x265, SVT-AV1,
// libvpx-vp9 and Opus, and ffprobe. Runs serially in a private temp folder.
// The sole source is a generated test pattern with a silent PCM track.
'use strict';
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const vm = require('node:vm');
const {execFileSync} = require('node:child_process');

const bench = fs.readFileSync(path.resolve(__dirname, '../../lab/videobench/bench.js'), 'utf8');
const start = '// BEGIN DELIVERY ARGS', end = '// END DELIVERY ARGS';
assert.equal(bench.split(start).length, 2);
assert.equal(bench.split(end).length, 2);
const body = bench.slice(bench.indexOf(start) + start.length, bench.indexOf(end));
const editor = bench.slice(bench.indexOf('function mountBroadcastEncoder('));
const definitions = editor.match(/const browserAVC\s*=[^;\n]+;\s*const presets\s*=\s*\[[\s\S]*?\n\s*\];/);
assert(definitions, 'Missing delivery preset declarations');
// Evaluate only the trusted recipe and the two declarations from the editor.
// Pass the platform flag explicitly so browserAVC uses the real UI defaults.
const context = vm.createContext(Object.create(null), {codeGeneration:{strings:false, wasm:false}});
vm.runInContext(body + '\nfunction readPresets(desktop) {\n' + definitions[0] +
  '\nreturn presets;\n}', context, {timeout:1000});
const [presets, web] = JSON.parse(vm.runInContext(
  'JSON.stringify([readPresets(true), readPresets(false)])', context, {timeout:1000}));
assert.deepEqual(presets[16], ['MP4 · HEVC · 8-bit · Source',
    {codec:'hevc',profile:'main',size:'source',fps:'source',bframes:0,bitrate:4000}]);
assert.deepEqual(presets[17], ['MP4 · AV1 · 8-bit · Source',
    {codec:'av1',size:'source',fps:'source',bframes:0,bitrate:4000}]);
assert.equal(presets.length, 18, 'Review new named delivery presets');
assert.deepEqual(presets[15], ['MPEG-TS · H.264 · 1080p · AAC', {container:'ts'}]);
assert.deepEqual(web.map(([name]) => name), presets.map(([name]) => name));
const make = vm.runInContext('text => JSON.stringify(deliveryArgs(JSON.parse(text)))', context);
const describe = JSON.parse(vm.runInContext('JSON.stringify(deliveryArgs({},true))',context));
assert.equal(describe.schema,'videobench.delivery-options.v1');
assert.equal(describe.encoders.av1,'libsvtav1');
assert.deepEqual(describe.numbers.gop,[60,1,600]);
assert.equal(describe.containers.ts.muxer,'mpegts');
assert.equal(describe.containers.mp4.text,true);
function args(settings) {
  const v = JSON.parse(make(JSON.stringify(settings)));
  assert(v.every(x => typeof x === 'string'));
  assert.deepEqual(v.slice(0,7), ['ffmpeg','-hide_banner','-n','-protocol_whitelist','file','-i','input.mov']);
  assert.equal(v.filter(x => x === '-i').length, 1);
  assert(!v.includes('-y'));
  assert.match(v.at(-1), /^output\.(mp4|mov|webm|mxf|ts|m3u8)$/);
  return v;
}
// FFmpeg accepts excessive mono AAC targets but reduces them at encode time.
for (const container of ['hls','ts']) {
  for (const [audioHz,limit] of [[44100,264],[48000,288]]) {
    const mono={container,audio:'aac',channels:'1',audioHz:String(audioHz)};
    assert(args({...mono,audioRate:String(limit)}).includes(limit+'k'));
    assert.throws(()=>args({...mono,audioRate:String(limit+1)}),new RegExp('mono AAC.*'+limit+' kb/s','i'));
    assert(args({...mono,channels:'2',audioRate:'512'}).includes('512k'));
  }
  assert(args({container,channels:1,audioHz:96000,audioRate:512}).includes('512k'));
  assert(args({container,audio:'none',channels:1,audioRate:512}).includes('-an'));
}
assert(args({container:'ts',audio:'ac3',channels:1,audioRate:384}).includes('384k'));
// Full-range ProRes MOV decodes with limited-range tags. MXF can carry the flag.
for (const pixel of ['yuv422p10le','yuv444p10le']) {
  const pro={codec:'prores',container:'mov',pixel,audio:'pcm',range:'full'};
  assert.throws(()=>args(pro),/ProRes.*MOV.*[Ll]imited/);
  assert(args({...pro,range:'limited'}).includes('tv'));
  assert(args({...pro,container:'mxf'}).includes('pc'));
}
assert(args({container:'mov',range:'full'}).includes('pc'));
// Saved tapes refer to presets by index. Only these three AVC presets
// change on the web. Exercise each distinct FFmpeg plan once.
const webVariants = [];
const avc = new Map([
  [0, ['Web MP4 · H.264 · 1080p', {}]],
  [13, ['QuickTime MOV · H.264 · Source', {container:'mov',size:'source',fps:'source',bitrate:4000}]],
  [14, ['MP4 · H.264 · 720p', {size:'1280x720',bitrate:4000}]]
]);
presets.forEach(([title, desktop], index) => {
  const browser = web[index][1];
  if (!avc.has(index)) return assert.deepEqual(browser, desktop, title);
  assert.deepEqual([title, desktop], avc.get(index));
  assert.deepEqual(browser, {...desktop, fps:'source', bframes:'0'});
  for (const [settings, bframes] of [[desktop,'2'], [browser,'0']]) {
    const plan = args(settings);
    assert.equal(plan[plan.indexOf('-bf') + 1], bframes, title);
    const filters = plan[plan.indexOf('-vf') + 1].split(',');
    assert.equal(filters.find(f => f.startsWith('fps=')), settings.fps === 'source' ? undefined : 'fps=30000/1001', title);
  }
  webVariants.push(['Browser · ' + title, browser]);
});
const mpegTS = {container:'ts',codec:'mpeg2',fps:'25',size:'320x180',gop:25,bframes:2};
assert.deepEqual(args(mpegTS),args({...mpegTS,keyPlacement:'target'}));
assert(!args(mpegTS).includes('-force_key_frames:v'));
const forced = args({...mpegTS,keyPlacement:'force'});
assert.equal(forced[forced.indexOf('-force_key_frames:v')+1],'expr:gte(n,n_forced*25)');
assert.equal(forced[forced.indexOf('-bf')+1],'2');
const invalid = [
  {...mpegTS,keyPlacement:'other'}, {container:'ts',codec:'mpeg2',keyPlacement:'force'},
  {...mpegTS,codec:'h264',keyPlacement:'force'},
  {...mpegTS,container:'mxf',audio:'pcm',keyPlacement:'force'},
  [],null,123,false,JSON.parse('{"__proto__":"mp4"}'),{constructor:3},{toString:'x'},
  {container:'webm'},{codec:'prores',container:'mov'},{codec:'hevc',container:'mxf'},
  {codec:'vp9',container:'webm',audio:'none',mode:'cbr'},{container:'ts',videoPid:257},
  ...[{pmtPid:31},{pmtPid:8187},{pmtPid:256},{pmtPid:257},{transportId:0},{networkId:65536},
      {tableVersion:32},{pcrPeriod:1001},{patPeriod:'50ms'},{sdtPeriod:-1}].map(item=>({container:'ts',...item})),
  {container:'ts',muxrate:8000},{container:'ts',service:'1 -i xyz'},{codec:'vp9 x'},
  {size:'640x480,foo'},{size:'65x80'},{gop:'foo'},{bframes:1,gop:1},{refs:17},
  {cropTop:1},{trimLength:'0.0012'},{trimStart:null},{audioIndex:2.5},{audioRate:-1},
  {audioHz:50000},{channels:4},{scan:'bff',fps:'60'},{color:'bt2020-hlg'},{videoIndex:true},
  {audio:'none -i'},{fps:'30000/1001\n'},{range:'y'},{profile:'blarg'},{pixel:'abc'},
  {speed:'x'},{bitrate:['5']},{scaler:'lanczos;'},{s:0},{output:'../overwrite'},
  {captions:'text -i URL'},{captions:'text',container:'hls'},{captions:'text',trimStart:1}
];
for (const item of invalid) assert.throws(() => make(JSON.stringify(item)), undefined, JSON.stringify(item));
assert.deepEqual(args({}),args({bitrate:'8000',codec:'h264',gop:'60'}));
const trackPlan = args({videoIndex:'3',audioIndex:2});
assert(trackPlan.includes('0:v:3') && trackPlan.includes('0:a:2'));
console.log(invalid.length + ' invalid settings rejected');

function exec(cwd, tool, argv) {
  return execFileSync(tool, argv, {cwd, encoding:'utf8', timeout:60000,
    stdio:['ignore','pipe','pipe'], maxBuffer:2**20, env:{PATH:process.env.PATH, HOME:cwd, TMPDIR:cwd, LC_ALL:'C', OMP_NUM_THREADS:'1'}});
}
function verifyPlaylist(dir, hevc) {
  const playlist = fs.readFileSync(path.join(dir,'output.m3u8'),'utf8').trim().split(/\r?\n/);
  assert.equal(playlist[0], '#EXTM3U');
  assert.equal(playlist.at(-1), '#EXT-X-ENDLIST');
  assert(playlist.includes('#EXT-X-PLAYLIST-TYPE:VOD'));
  assert(playlist.includes('#EXT-X-INDEPENDENT-SEGMENTS'));
  const media = playlist.filter(line => line && !line.startsWith('#'));
  assert(media.length >= 2, 'Must cross a segment boundary');
  assert.equal(playlist.filter(l => l.startsWith('#EXTINF:')).length, media.length);
  assert.deepEqual(playlist.filter(l => l.includes('URI=')), hevc ? ['#EXT-X-MAP:URI="output-init.mp4"'] : []);
  const expected = media.map((_,i) => 'output-' + String(i).padStart(5,'0') + (hevc ? '.m4s' : '.ts'));
  assert.deepEqual(media, expected);
  if (hevc) expected.push('output-init.mp4');
  for (const name of expected) assert(fs.statSync(path.join(dir,name)).size > 0, name);
  assert.deepEqual(fs.readdirSync(dir).sort(), [...expected,'input.mov','output.m3u8'].sort());
  // Probe each standalone TS, or initialize each fMP4 fragment separately.
  let segmentFrames=0;
  for (const name of media) {
    let input=name;
    if (hevc) {
      input='fragment.mp4';
      fs.writeFileSync(path.join(dir,input),Buffer.concat(['output-init.mp4',name].map(file=>
        fs.readFileSync(path.join(dir,file)))));
    }
    const {streams} = JSON.parse(exec(dir,'ffprobe',['-v','error','-protocol_whitelist','file',
      '-count_frames','-show_entries','stream=codec_name,nb_read_frames','-of','json',input]));
    assert.deepEqual(streams.map(s=>s.codec_name),[hevc?'hevc':'h264','aac']);
    assert(streams.every(s=>Number(s.nb_read_frames)>0));
    segmentFrames+=Number(streams[0].nb_read_frames);
  }
  // EOF and frame count are independent of the playlist duration metadata.
  const progress = exec(dir, 'ffmpeg', ['-v','error','-xerror','-nostdin','-protocol_whitelist','file',
    '-i','output.m3u8','-map','0:v:0','-map','0:a:0','-progress','pipe:1','-f','null','-']);
  assert.match(progress,/progress=end\s*$/);
  const count = Number([...progress.matchAll(/^frame=(\d+)$/gm)].at(-1)[1]);
  assert.equal(count, Math.round(2.3 * 30000 / 1001), 'HLS missed source frames');
  assert.equal(segmentFrames, count, 'Independent segments lost pictures');
  console.log('  HLS EOF verified. ' + media.length + ' segments, ' + count + ' frames and audio.');
}

const extra = [
  ['AV1 WebM', {codec:'av1',container:'webm',audio:'opus',bframes:0,avSpeed:8}],
  ['AV1 PQ tags', {codec:'av1',audio:'none',pixel:'yuv420p10le',color:'bt2020-pq',mode:'crf',avSpeed:8}],
  ['VP9 4:4:4', {codec:'vp9',container:'webm',audio:'opus',pixel:'yuv444p10le',mode:'crf',avSpeed:5}],
  ['MPEG-2 MXF', {codec:'mpeg2',container:'mxf',pixel:'yuv422p',audio:'pcm',size:'1280x720',fps:'25'}],
  ['ProRes LT', {codec:'prores',container:'mov',pixel:'yuv422p10le',profile:'lt',audio:'pcm',audioHz:96000,channels:6,gop:1,bframes:0}],
  ['ProRes TFF', {codec:'prores',container:'mov',pixel:'yuv444p10le',profile:'4444',scan:'tff',audio:'pcm',gop:1,bframes:0}],
  ['HEVC CBR TS', {codec:'hevc',container:'ts',pixel:'yuv420p10le',speed:'ultrafast',mode:'cbr',bitrate:1000,audio:'ac3',service:5}],
  ['HEVC HLG tags', {codec:'hevc',pixel:'yuv444p10le',profile:'main444-10',audio:'none',speed:'veryfast',range:'full',color:'bt2020-hlg'}],
  ['HEVC PQ tags', {codec:'hevc',pixel:'yuv422p10le',profile:'main422-10',refs:3,lookahead:12,sceneThreshold:20,tune:'animation',audio:'ac3',channels:6,range:'limited',color:'bt2020-pq'}],
  ['TS PID collision avoidance', {container:'ts',cropRight:4,cropLeft:6,cropTop:8,cropBottom:6,size:'576x320',mode:'crf',maxrate:4500,bufsize:9000,crf:22,range:'full',color:'bt709',videoPid:4096,audioPid:4097}],
  ['TS BFF', {container:'ts',scan:'bff',service:40,videoPid:400,audioPid:401,mode:'cbr',size:'720x480',fps:'30000/1001',color:'bt601-ntsc'}],
  ['TS tables and clock', {container:'ts',size:'640x360',fps:'25',mode:'cbr',bitrate:2000,muxrate:4000,
    service:35,videoPid:510,audioPid:511,pmtPid:520,transportId:33,networkId:441,tableVersion:12,
    pcrPeriod:15,patPeriod:65,sdtPeriod:180,trimLength:1.3}],
  ['TS key placement', {...mpegTS,keyPlacement:'force',trimLength:2}],
  ['TS TFF mux rate', {codec:'mpeg2',container:'ts',size:'720x576',fps:'25',scan:'tff',audio:'mp2',mode:'cbr',gop:12,service:901,videoPid:513,audioPid:514,muxrate:12000,color:'bt601-pal'}],
  ['MOV trimmed', {container:'mov',mode:'crf',scan:'deinterlace',pixel:'yuv422p10le',profile:'high422',tune:'film',refs:4,sceneThreshold:30,lookahead:12,range:'limited',color:'bt709',cropLeft:16,cropTop:16,trimStart:0.01,trimLength:0.2,audio:'none'}],
  ['Baseline', {profile:'baseline',bframes:0,tune:'zerolatency',size:'source',fps:'source',color:'bt709',range:'full'}],
  ['4:4:4 AAC 5.1', {pixel:'yuv444p10le',audioHz:96000,channels:6,profile:'high444',range:'full',color:'bt709',size:'720x576'}]
];

// Inspect single-packet PSI sections and clock repetition in our generated CBR fixture.
function verifyTables(bytes,s) {
  const arrivals = new Map([[0,[]],[17,[]],[s.pmtPid,[]],[s.videoPid,[]]]);
  for (let i=0; i<bytes.length; i+=188) {
    const p=bytes.subarray(i,i+188);
    assert.equal(p[0],0x47);
    const pid=p.readUInt16BE(1)&8191;
    if (!arrivals.has(pid)) continue;
    const adaptation=p[3]&32;
    if (pid===s.videoPid) {
      if (!adaptation || p[4]<7 || !(p[5]&16)) continue;
    } else {
      if (!(p[1]&64) || !(p[3]&16)) continue;
      const start=4+(adaptation ? 1+p[4] : 0);
      const section=p.subarray(start+1+p[start]);
      assert.equal(section[0],pid===0 ? 0 : pid===17 ? 0x42 : 2);
      assert.equal(section.readUInt16BE(3),pid===s.pmtPid ? s.service : s.transportId);
      assert.equal(section[5]>>1 & 31,s.tableVersion);
      if (pid===17) assert.equal(section.readUInt16BE(8),s.networkId);
    }
    arrivals.get(pid).push(i*8/s.muxrate);
  }
  for (const [pid,period] of [[0,s.patPeriod],[s.pmtPid,s.patPeriod],[17,s.sdtPeriod],[s.videoPid,s.pcrPeriod]]) {
    const times=arrivals.get(pid);
    assert(times.length>=4,'Too few packets for PID '+pid);
    const average=(times.at(-1)-times[0])/(times.length-1);
    assert(Math.abs(average-period)<2,'PID '+pid+' average interval '+average+' ms, expected '+period);
  }
}

function verifyOutput(dir, settings, output) {
  const {container='mp4',codec='h264',audio='aac',fps='30000/1001',size='1920x1080',pixel='yuv420p'} = settings;
  if (container === 'hls') verifyPlaylist(dir, codec === 'hevc');
  const info = JSON.parse(exec(dir,'ffprobe',['-v','error','-protocol_whitelist','file',
    '-show_streams','-show_programs','-of','json',output]));
  const [video, sound] = info.streams;
  assert.equal(info.streams.length, audio === 'none' ? 1 : 2);
  assert.equal(video.codec_name, codec === 'mpeg2' ? 'mpeg2video' : codec);
  if (settings.bframes === '0') assert.equal(video.has_b_frames, 0);
  assert.equal(video.width + 'x' + video.height, size === 'source' ? '320x180' : size);
  assert.equal(video.r_frame_rate, fps === 'source' ? '50/1' : fps.includes('/') ? fps : fps + '/1');
  // ProRes 4444 accepts a ten-bit input and is decoded by FFmpeg as twelve-bit.
  const decoded = codec === 'prores' && pixel === 'yuv444p10le' ? 'yuv444p12le' : pixel;
  assert.equal(video.pix_fmt.replace(/^yuvj/,'yuv'), decoded);
  if (settings.scan === 'tff') assert.match(video.field_order,/^(tt|tb)$/);
  if (settings.scan === 'bff') assert.match(video.field_order,/^(bb|bt)$/);
  if (settings.range) assert.equal(video.color_range,settings.range === 'full' ? 'pc' : 'tv');
  const transfers = {'bt2020-pq':'smpte2084','bt2020-hlg':'arib-std-b67','bt601-ntsc':'smpte170m','bt601-pal':'bt470bg',bt709:'bt709'};
  if (transfers[settings.color]) assert.equal(video.color_transfer,transfers[settings.color]);
  if (sound) {
    assert.equal(sound.codec_name, audio === 'pcm' ? 'pcm_s16le' : audio);
    assert.equal(Number(sound.sample_rate), settings.audioHz || 48000);
    assert.equal(sound.channels, settings.channels || 2);
  }
  if (container === 'ts') {
    assert.equal(info.programs[0].program_id,settings.service || 1);
    if (settings.keyPlacement==='force') {
      const {frames} = JSON.parse(exec(dir,'ffprobe',['-v','error','-select_streams','v:0',
        '-show_entries','frame=pts,pict_type,key_frame','-of','json',output]));
      assert.equal(frames.length,50);
      assert.deepEqual(frames.flatMap((f,i)=>f.key_frame?[i]:[]),[0,25]);
      assert(frames.every((f,i)=>f.pts===frames[0].pts+i*3600));
      assert.match(frames.map(f=>f.pict_type).join(''),/BB/);
    }
    if (settings.pmtPid) {
      assert.equal(info.programs[0].pmt_pid,settings.pmtPid);
      assert.equal(info.programs[0].pcr_pid,settings.videoPid);
      verifyTables(fs.readFileSync(path.join(dir,output)),settings);
    }
    assert.equal(Number(video.id),settings.videoPid || 256);
    if (sound) assert.equal(Number(sound.id),settings.audioPid || 257);
  }
}

const tmp = fs.mkdtempSync(path.join(os.tmpdir(),'videobench-delivery-'));
try {
  console.log(exec(tmp,'ffmpeg',['-version']).split('\n')[0]);
  exec(tmp,'ffmpeg',['-v','error','-n','-nostdin','-f','lavfi','-i','testsrc2=size=320x180:rate=50',
    '-f','lavfi','-i','anullsrc=cl=stereo:r=48000','-t','2.3','-c:v','libx264','-preset','ultrafast',
    '-c:a','pcm_s16le','input.mov']);
  const text = path.join(tmp,'captions');
  fs.mkdirSync(text);
  const plan = args({captions:'text',size:'source',fps:'source'});
  assert.throws(()=>exec(tmp,'ffmpeg',plan.slice(1)), /matches no streams|does not match any streams/);
  fs.writeFileSync(path.join(text,'captions.srt'),'1\n00:00:00,200 --> 00:00:01,200\nGenerated check\n');
  exec(text,'ffmpeg',['-v','error','-n','-i','../input.mov','-i','captions.srt','-map','0','-map','1',
    '-c','copy','-c:s','mov_text','input.mov']);
  for (const container of ['mp4','mov']) {
    const job = args({container,captions:'text',size:'source',fps:'source'});
    exec(text,'ffmpeg',job.slice(1));
    assert.match(exec(text,'ffmpeg',['-v','error','-i',job.at(-1),'-map','0:s:0','-f','srt','-']),
      /00:00:00,200 --> 00:00:01,200\s+Generated check/);
  }
  console.log('PASS MP4 and MOV timed text, cue times and missing track rejection');
  [...presets, ...webVariants, ...extra].forEach(([title, recipe], i) => {
    // Check the full preset plan. Keep HD/4K work small except one default
    // 1080p encode. Keep actual SD interlace, source-sized and custom sizes.
    const unmodified = args(recipe);
    const v = {...recipe};
    if (v.container === 'hls') v.segment = 1;
    else if (!v.trimLength) v.trimLength = 0.4;
    if (i && (!v.size || v.size === '3840x2160')) v.size = '320x180';
    const plan = args(v);
    assert.equal(plan.at(-1),unmodified.at(-1));
    const dir = path.join(tmp,String(i));
    fs.mkdirSync(dir);
    fs.copyFileSync(path.join(tmp,'input.mov'),path.join(dir,'input.mov'));
    console.log((i + 1) + '. ' + title + ' [' + (v.size || '1920x1080') + ']');
    exec(dir,'ffmpeg',plan.slice(1));
    verifyOutput(dir,v,plan.at(-1));
  });
  console.log('PASS ' + presets.length + ' named plans, ' + webVariants.length + ' browser variants, ' + extra.length + ' variations, both HLS playlists through EOF.');
} finally {
  fs.rmSync(tmp,{recursive:true,force:true});
}
