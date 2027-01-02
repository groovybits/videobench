// SPDX-License-Identifier: LGPL-2.1-or-later
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const {execFileSync} = require("node:child_process");
const wasm = new WebAssembly.Module(fs.readFileSync(process.argv[2]));
assert.deepEqual(WebAssembly.Module.imports(wasm), [{module:"env", name:"read_at", kind:"function"}]);
if (process.argv.includes("--imports-only")) process.exit(0);

const directory = fs.mkdtempSync(path.join(os.tmpdir(), "decoder-tests-"));
function run(cmd, args) {
  return execFileSync(cmd, ["-v", "error", ...args], {cwd:directory, maxBuffer:32 * 1024 * 1024});
}
function generate(file, options, high = false) {
  const size = high ? "1920x1080:rate=60" : "640x360:rate=25";
  run("ffmpeg", ["-nostdin", "-filter_threads", "1", "-f", "lavfi", "-i", "testsrc2=size=" + size,
    "-frames:v", high ? "24" : "6", "-threads:v", "2", ...options, file]);
}
function read(file, {scale=1, assumed=1, short=false, monitor=false}={}) {
  const data = fs.readFileSync(path.join(directory, file));
  const e = new WebAssembly.Instance(wasm, {env:{read_at(offset, dest, n) {
    assert(offset >= 0 && n > 0 && n <= 131072 && offset + n <= data.length);
    if (short) return -1;
    new Uint8Array(e.memory.buffer, dest, n).set(data.subarray(offset, offset+n));
    return n;
  }}}).exports;
  e._initialize();
  assert.equal(e.video_open(256 * 1024 * 1024 + 1, assumed), -1);
  const times = [];
  try {
    let result = monitor ? e.video_open_ts_preview(data.length) : e.video_open(data.length, assumed);
    if (result < 0) return {result};
    result = e.video_output_scale(scale);
    if (result < 0) return {result};
    const width = e.video_width() / scale, height = e.video_height() / scale;
    const hint = e.video_count_hint();
    let first;
    while ((result = e.video_next()) > 0) {
      if (!times.length) {
        first = Buffer.from(new Uint8Array(e.memory.buffer, result, width * height * 3 / 2));
        assert.equal(e.video_output_scale(1), -5);
      }
      times.push(e.video_time_us());
    }
    if (result < 0) return {result};
    const probe = JSON.parse(run("ffprobe", ["-select_streams", "v:0", "-show_entries",
      "frame=best_effort_timestamp_time", "-of", "json", file]));
    assert.deepEqual(times, probe.frames.map(f => Math.round(Number(f.best_effort_timestamp_time) * 1e6)));
    return {result, first, times, hint, width, height, sd43:e.video_sd43(), dar:[e.video_dar_num(),e.video_dar_den()],sd:e.video_sd_matrix(),rotation:e.video_rotation(),
      hlg:e.video_hlg(), assumed:e.video_assumed(),
      depth:e.video_depth(), chroma:e.video_chroma()};
  } finally {
    e.video_close();
  }
}
function original(file) {
  return run("ffmpeg", ["-i", file, "-frames:v", "1", "-f", "rawvideo", "-"]);
}
// Write the fixed-point tkhd matrix of a generated, single-track movie.
function matrix(file, values) {
  const data = fs.readFileSync(path.join(directory, file));
  const start = data.indexOf("tkhd");
  assert(start>0 && data[start+4]===0);
  const at = start + 44;
  assert.equal(data.readInt32BE(at), 65536);
  assert.equal(data.readInt32BE(at+32), 1<<30);
  values.forEach((value,i) => data.writeInt32BE(value*(i%3===2 ? 1<<30 : 65536), at+i*4));
  fs.writeFileSync(path.join(directory, "matrix.mov"), data);
  return "matrix.mov";
}
// Independent check of every sample on a reduced, auto-oriented 10-bit I420 picture.
function reduced(raw, w=1920, h=1080, factor=3) {
  assert.equal(raw.length, w * h * 3);
  const pixels = Buffer.alloc(w * h * 3 / (2*factor*factor));
  let dst=0, src=0;
  for (const sub of [1,2,2]) {
    const width=w/sub, height=h/sub;
    for (let y=0; y<height; y+=factor) {
      for (let x=0; x<width; x+=factor) {
        let sum=0;
        for (let i=0; i<factor*factor; ++i)
          sum += raw.readUInt16LE(src + 2 * ((y + Math.floor(i/factor)) * width + x + i%factor));
        pixels[dst++] = Math.min(255, Math.round(sum / (factor*factor*4)));
      }
    }
    src += 2 * width * height;
  }
  return pixels;
}

try {
  const avc = ["-c:v", "libx264", "-preset", "ultrafast"];
  generate("sdr.mp4", ["-vf", "setparams=range=tv:color_primaries=bt709:color_trc=bt709:colorspace=bt709", ...avc]);
  const sdr = read("sdr.mp4", {assumed:0});
  assert.equal(sdr.result, 0);
  assert.equal(sdr.hlg, 0);
  assert.equal(sdr.assumed, 0);
  assert.equal(sdr.times.length, 6);
  assert(sdr.first.equals(original("sdr.mp4")));
  assert.equal(read("sdr.mp4", {scale:3}).result, -5);
  assert.equal(read("sdr.mp4", {scale:0}).result, -5);
  for (const [cw, values] of [
    [90, [0,1,0,-1,0,0,360,0,1]],
    [180, [-1,0,0,0,-1,0,640,360,1]],
    [270, [0,-1,0,1,0,0,0,640,1]],
    [90, [0,1,0,-1,0,0,0,0,1]],
  ]) {
    const rotated=matrix("sdr.mp4",values), got=read(rotated);
    assert.equal(got.result,0);
    assert.equal(got.rotation,cw);
    assert.deepEqual([got.width,got.height],cw===180 ? [640,360] : [360,640]);
    assert(got.first.equals(original(rotated)), "FFmpeg orientation "+cw);
  }
  for (const values of [
    [-1,0,0,0,1,0,640,0,1], [1,0,0,0.5,1,0,0,0,1],
    [0,1,0,-1,0,0,359,0,1], [1,0,0,0,1,0,1,0,1],
    [1,0,0.25,0,1,0,0,0,1],
  ]) assert.equal(read(matrix("sdr.mp4",values)).result,-13);
  generate("sar.mov", ["-vf","setsar=4/3",...avc]);
  assert.equal(read("sar.mov").result,-14);
  assert.equal(read("sar.mov", {monitor:true}).result,-14);
  function sd(file, sar, color) {
    run("ffmpeg", ["-nostdin","-filter_threads","1","-f","lavfi","-i","testsrc2=size=720x480:rate=30000/1001",
      "-frames:v","6","-vf","setsar="+sar+",setparams=range=tv:color_primaries="+color+
      ":color_trc="+color+":colorspace="+color,"-c:v","mpeg2video","-threads:v","1",file]);
  }
  sd("bars.ts","8/9","smpte170m");
  for (const assumed of [0,1]) assert.equal(read("bars.ts",{assumed}).result,-14);
  const bars=read("bars.ts",{monitor:true});
  assert.deepEqual([bars.result,bars.sd43,bars.width,bars.height,bars.times.length,bars.assumed],[0,1,720,480,6,0]);
  sd("wide.ts","32/27","smpte170m");
  assert.equal(read("wide.ts").result,-14);
  const wide=read("wide.ts",{monitor:true});
  assert.deepEqual([wide.result,wide.dar,wide.sd,wide.times.length],[0,[16,9],1,6]);
  sd("other.ts","8/9","bt709");
  assert.equal(read("other.ts").result,-14);
  const tagged=read("other.ts",{monitor:true});
  assert.deepEqual([tagged.result,tagged.dar,tagged.sd,tagged.times.length],[0,[4,3],0,6]);
  generate("portrait.mov", ["-vf","transpose=clock",...avc]);
  const portrait = read("portrait.mov");
  assert.deepEqual([portrait.result,portrait.rotation,portrait.width,portrait.height],[0,0,360,640]);
  assert(portrait.first.equals(original("portrait.mov")));
  assert.equal(read("sdr.mp4", {short:true}).result, -12);
  generate("missing.mp4", avc);
  assert.equal(read("missing.mp4", {assumed:0}).result, -8);
  assert.equal(read("missing.mp4").assumed, 1);
  generate("pq.mp4", ["-vf", "setparams=range=tv:color_primaries=bt2020:color_trc=smpte2084:colorspace=bt2020nc", ...avc]);
  assert.equal(read("pq.mp4").result, -7);
  generate("fields.mov", ["-vf", "setfield=tff", "-c:v", "libx264", "-flags", "+ilme+ildct"]);
  assert.equal(read("fields.mov").result, -6);
  for (const [file, options, depth, chroma] of [
    ["in.mov", ["-c:v", "prores_ks", "-pix_fmt", "yuv422p10le"], 10, 422],
    ["in.mkv", ["-c:v", "ffv1", "-pix_fmt", "yuv444p10le"], 10, 444],
    ["in.avi", ["-c:v", "mpeg4", "-bf", "0"], 8, 420],
    ["in.ts", ["-c:v", "mpeg2video"], 8, 420],
    ["in.mxf", ["-vf", "scale=1280:720", "-c:v", "dnxhd", "-pix_fmt", "yuv422p", "-b:v", "90M"], 8, 422]
  ]) {
    generate(file, options);
    const got = read(file);
    assert.equal(got.result, 0, file);
    assert.equal(got.depth, depth);
    assert.equal(got.chroma, chroma);
    assert.equal(got.times.length, 6);
  }
  for (const [file, options] of [
    ["hlg.mov", ["-c:v", "libx265", "-preset", "ultrafast", "-tag:v", "hvc1", "-x265-params",
      "pools=2:frame-threads=1:log-level=error"]],
    ["hlg.mp4", avc]
  ]) {
    generate(file, ["-vf", "settb=1/60000,setpts=N*1000+floor(N/7)*100,format=yuv420p10le," +
      "setparams=range=tv:color_primaries=bt2020:color_trc=arib-std-b67:colorspace=bt2020nc",
      "-fps_mode", "passthrough", "-enc_time_base", "filter", "-video_track_timescale", "60000",
      ...options], true);
    const got = read(file, {scale:3, assumed:0});
    assert.equal(got.result, 0, file);
    assert.equal(got.hlg, 1);
    assert.equal(got.assumed, 0);
    assert.equal(got.depth, 10);
    assert.equal(got.hint, 24);
    assert.equal(got.times.length, 24);
    assert(got.first.equals(reduced(original(file))), file);
  }
  run("ffmpeg", ["-nostdin", "-filter_threads", "1", "-f", "lavfi", "-i", "testsrc2=size=3840x2160:rate=30",
    "-frames:v","6","-vf","format=yuv420p10le,setparams=range=tv:color_primaries=bt2020:color_trc=arib-std-b67:colorspace=bt2020nc",
    "-c:v","libx265","-preset","ultrafast","-tag:v","hvc1","-x265-params","pools=2:frame-threads=1:log-level=error","uhd.mov"]);
  const phone=matrix("uhd.mov",[0,1,0,-1,0,0,2160,0,1]);
  const upright=original(phone);
  for (const scale of [2,6]) {
    const got=read(phone,{scale,assumed:0});
    assert.equal(got.result,0);
    assert.equal(got.times.length,6);
    assert.deepEqual([got.hlg,got.depth,got.rotation,got.width,got.height],[1,10,90,2160/scale,3840/scale]);
    assert(got.first.equals(reduced(upright,2160,3840,scale)), "UHD oriented scale "+scale);
  }
  console.log("Decoder checks passed. Portrait, rotation, UHD reduction, SDR, HLG VFR, source times, I420 pixels, formats and refusals.");
} finally {
  fs.rmSync(directory, {recursive:true, force:true});
}
