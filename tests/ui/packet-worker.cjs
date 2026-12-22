// Test-only. The browser receives generated files, never ffprobe results or user files.
const assert = require('node:assert/strict');
const {execFileSync} = require('node:child_process');
const {createHash} = require('node:crypto');
const {readFileSync} = require('node:fs');
const packetBudget = require('./packet-budget.cjs');
const tarball = process.env.VIDEOBENCH_MP4BOX;
assert(tarball,'Set VIDEOBENCH_MP4BOX to the official mp4box-2.6.0.tgz file.');
const expected = 'qsq+0GXcZfbrDpG6CrSsooha4R9+lMBnYGaaIjKgD/7dSddyERe9Q2FaGceXFvGfRLuAJkFrbI6MOZZInAVpGQ==';
const bytes = readFileSync(tarball);
assert.equal(createHash('sha512').update(bytes).digest('base64'),expected,'unverified npm tarball');
const modules = new Map();
for(const name of ['mp4box.all.mjs','rolldown-runtime-CNh9ExCG.mjs','styp-BbiO7KT1.mjs']) {
  modules.set('/'+name,execFileSync('tar',['-xzOf','-','package/dist/'+name],{input:bytes}));
}
// The worker reads metadata in 64 KiB increments, skipping mdat where possible.
// Apply the fixture budget before creating the index. Keep post-parse checks too.
async function indexFile(file, createFile) {
  if(!await packetBudget(file)) return {skip:'track layout'};
  const reader = createFile(false);
  let cursor = 0, total = 0, info;
  reader.onReady = snapshot => {info = snapshot;};
  reader.onError = (_,message) => {throw Error(message);};
  while(!info) {
    const bytes = await file.slice(cursor,cursor+65536).arrayBuffer();
    total += bytes.byteLength;
    if(!bytes.byteLength || total > 1024*1024) throw Error('metadata budget');
    bytes.fileStart = cursor;
    const next = reader.appendBuffer(bytes);
    if(!info && !(next>cursor && next<file.size)) throw Error('metadata offset');
    cursor = next;
  }
  if(info.isFragmented || info.videoTracks.length !== 1) return {skip:'track layout'};
  const track = info.videoTracks[0], edit = track.edits?.[0];
  if(!track.codec.startsWith('avc1.') || track.edits?.length!==1 || edit.media_time<0 ||
     edit.media_rate_integer!==1 || edit.media_rate_fraction!==0) return {skip:'format'};
  const samples = reader.getTrackSamplesInfo(track.id);
  if (!samples.length || samples.length>65536 || !Number.isSafeInteger(track.timescale) || track.timescale<=0)
    throw Error('sample table');
  const avc = samples[0].description.avcC;
  const {width,height} = track.video;
  if(!avc || avc.size<=avc.hdr_size || avc.size>65536 || avc.start<0 ||
      avc.start+avc.size>file.size || width<=0 || height<=0 || width*height>3840*2160)
    throw Error('configuration');
  const description = await file.slice(avc.start+avc.hdr_size,avc.start+avc.size).arrayBuffer();
  const packets = samples.map(s=>[s.offset,s.size,s.dts-edit.media_time,s.cts-edit.media_time,s.is_sync]);
  return {packets, width, height, codec:track.codec, description, scale:track.timescale, shift:edit.media_time, total};
}

modules.set('/worker.mjs',Buffer.from("import {createFile} from './mp4box.all.mjs';\n"+packetBudget.toString()+"\n"+indexFile.toString()+
      "\nself.onmessage = async event=>self.postMessage(await indexFile(event.data,createFile));"));

// Serve the exact same worker beside the real queue and audio worklet for the
// graph and fallback tests. No server changes or new files in the player.
function startServer() {
  const {spawn}=require('node:child_process'), {join}=require('node:path');
  const child=spawn('python3',['-B','tests/ui/packet-server.py'],{
    cwd:join(__dirname,'../..'),stdio:['pipe','pipe','inherit']});
  const data=Object.fromEntries(Array.from(modules,([key,value])=>[key,value.toString()]));
  child.stdin.end(JSON.stringify(data));
  return child;
}
module.exports={modules,startServer};
