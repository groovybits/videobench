// Test-only. The browser receives generated files, never ffprobe results or user files.
const assert = require('node:assert/strict');
const {execFileSync} = require('node:child_process');
const {createHash} = require('node:crypto');
const {mkdtempSync,readFileSync,rmSync} = require('node:fs');
const {join,basename} = require('node:path');
const {chromium,webkit,firefox} = require('playwright');

const tarball = process.env.VIDEOBENCH_MP4BOX;
assert(tarball,'Set VIDEOBENCH_MP4BOX to the official mp4box-2.6.0.tgz file.');
const expected = 'qsq+0GXcZfbrDpG6CrSsooha4R9+lMBnYGaaIjKgD/7dSddyERe9Q2FaGceXFvGfRLuAJkFrbI6MOZZInAVpGQ==';
const bytes = readFileSync(tarball);
assert.equal(createHash('sha512').update(bytes).digest('base64'),expected,'unverified npm tarball');
const modules = new Map();
for(const name of ['mp4box.all.mjs','rolldown-runtime-CNh9ExCG.mjs','styp-BbiO7KT1.mjs']) {
  modules.set('/'+name,execFileSync('tar',['-xzOf','-','package/dist/'+name],{input:bytes}));
}
function media(dir) {
  const ff = args => execFileSync('ffmpeg',['-nostdin','-v','error','-n',...args]);
  const path = join(dir,'tail.mp4'), fast = join(dir,'head.mp4'), dual = join(dir,'two.mp4');
  const stamps = ['drawbox=x=0:y=0:w=104:h=12:c=black:t=fill'];
  for(let i=0;i<13;i++) stamps.push("drawbox=x="+8*i+":y=0:w=8:h=12:c=white:t=fill:enable='eq(mod(trunc(n/"+(1<<i)+"),2),1)'");
  ff(['-f','lavfi','-i','testsrc2=size=128x96:rate=60000/1001:duration=130',
    '-vf',stamps.join(','),'-c:v','libx264','-threads','2','-preset','veryfast','-bf','3',
    '-g','240','-sc_threshold','0','-pix_fmt','yuv420p',path]);
  ff(['-i',path,'-c','copy','-movflags','+faststart',fast]);
  ff(['-i',path,'-map','0:v','-map','0:v','-t','1','-c','copy',dual]);
  return [path,fast,dual];
}
function oracle(path) {
  const {packets,streams} = JSON.parse(execFileSync('ffprobe',['-v','error','-select_streams','v:0',
    '-show_entries','stream=time_base:packet=pts,dts,pos,size,flags','-of','json',path],{maxBuffer:8*1024*1024}));
  assert.equal(streams[0].time_base,'1/60000');
  assert(packets.some((p,i)=>i && p.pts < packets[i-1].pts));
  return packets.map(p=>[+p.pos,+p.size,p.dts,p.pts,p.flags.includes('K')]);
}
// The worker reads metadata in 64 KiB increments, skipping mdat where possible.
// These post-parse checks describe our fixtures. They do not harden a parser.
async function indexFile(file, createFile) {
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
  const avc = samples[0].description.avcC;
  const description = await file.slice(avc.start+avc.hdr_size,avc.start+avc.size).arrayBuffer();
  const packets = samples.map(s=>[s.offset,s.size,s.dts-edit.media_time,s.cts-edit.media_time,s.is_sync]);
  return {packets, codec:track.codec, description, scale:track.timescale, shift:edit.media_time, total};
}

async function exercise(input, windows) {
  const file = input.files[0];
  const worker = new Worker('/worker.mjs',{type:'module'});
  const table = await new Promise((resolve,reject)=>{
    const timer = setTimeout(()=>reject(Error('index timeout')),10000);
    worker.onmessage = e=>{clearTimeout(timer);resolve(e.data);};
    worker.onerror = e=>{clearTimeout(timer);reject(Error(e.message));};
    worker.postMessage(file);
  }).finally(()=>worker.terminate());
  if(table.skip) return table;
  const {packets,codec,description,scale,shift,total} = table;
  const ctx = Object.assign(document.createElement('canvas'),{width:128,height:96})
    .getContext('2d',{willReadFrequently:true});
  const reads = [];
  for(const [from,to] of windows) {
    const toUs = p=>Math.round(p[3]*1e6/scale);
    // Packet order is decode order. Stop at the last wanted packet, not first high PTS.
    const matches = p=>toUs(p)>=from && toUs(p)<to;
    let first = packets.findIndex(matches);
    const last = packets.findLastIndex(matches);
    while(first>=0 && !packets[first][4]) first--;
    if(first<0) throw Error('no sync picture');
    const frames = [];
    let failed;
    const decoder = new VideoDecoder({
      output(frame) {
        try {
          if(frame.timestamp<from || frame.timestamp>=to) return;
          ctx.drawImage(frame,0,0);
          const pixels=ctx.getImageData(0,6,104,1).data;
          let stamp=0;
          for(let i=0;i<13;i++) if(pixels[4*(8*i+4)]>128) stamp|=1<<i;
          frames.push([frame.timestamp,stamp]);
        } catch(e) { failed=e; } finally { frame.close(); }
      },
      error(e) {failed=e;}
    });
    try {
      decoder.configure({codec,description,codedWidth:128,codedHeight:96});
      for(let i=first;i<=last;i++) {
        const row=packets[i], [offset,size]=row;
        if(size<=0 || size>1024*1024 || offset<0 || offset+size>file.size) throw Error('packet bounds');
        const data=await file.slice(offset,offset+size).arrayBuffer();
        if(data.byteLength!==size) throw Error('short packet');
        const deadline=performance.now()+5000;
        while(decoder.decodeQueueSize>=12 && !failed) {
          if(performance.now()>deadline) throw Error('decoder queue timeout');
          await new Promise(r=>setTimeout(r,4));
        }
        if(failed) throw failed;
        decoder.decode(new EncodedVideoChunk({timestamp:toUs(row),type:row[4]?'key':'delta',data}));
      }
      await decoder.flush();
      if(failed) throw failed;
      reads.push({frames,first,last});
    } finally { if(decoder.state!=='closed') decoder.close(); }
  }
  return {scale,shift,packets,reads,total};
}

(async()=>{
  const dir=mkdtempSync(join(require('node:os').tmpdir(),'bench-demux-'));
  let browser, server;
  try {
    const files=media(dir);
    const engine=process.env.VIDEOBENCH_WEBKIT ? webkit : process.env.VIDEOBENCH_FIREFOX ? firefox : chromium;
    browser=await engine.launch(engine===chromium ? {
      executablePath:process.env.CHROME_PATH||undefined,
      args:['--disable-background-networking','--mute-audio','--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE 127.0.0.1']
    } : {});
    const ctx=await browser.newContext({serviceWorkers:'block'});
    const page=await ctx.newPage(), unexpected=[];
    modules.set('/worker.mjs',Buffer.from("import {createFile} from './mp4box.all.mjs';\n"+indexFile.toString()+
      "\nself.onmessage = async event=>self.postMessage(await indexFile(event.data,createFile));"));
    // Some browser drivers do not intercept imports inside module workers.
    // An ephemeral loopback host serves only the test page and pinned modules.
    server=require('node:http').createServer((req,res)=>{
      res.setHeader('Content-Security-Policy', "default-src 'none'; script-src 'self'; worker-src 'self'");
      if(req.method==='GET' && req.url==='/') {
        res.setHeader('Content-Type','text/html');
        return res.end('<input type="file">');
      }
      if(req.method==='GET' && modules.has(req.url)) {
        res.setHeader('Content-Type','text/javascript');
        return res.end(modules.get(req.url));
      }
      if(req.url!=='/favicon.ico') unexpected.push(req.url);
      res.writeHead(404).end();
    });
    await new Promise((resolve,reject)=>server.once('error',reject).listen(0,'127.0.0.1',resolve));
    const origin='http://127.0.0.1:'+server.address().port;
    await ctx.route('**/*',route=>{
      const url=new URL(route.request().url());
      if(url.origin===origin) return route.continue();
      unexpected.push(url.href);return route.abort();
    });
    await page.goto(origin+'/');
    const windows=[[0,4000000],[125000000,128000000],[8520000,11000000]];
    console.log(engine.name(),browser.version());
    for(const path of files) {
      const input=page.locator('input');
      await input.setInputFiles(path);
      const result=await input.evaluate(exercise,windows,{timeout:45000});
      if(path===files[2]) {
        assert.deepEqual(result,{skip:'track layout'});
        console.log('PASS rejected dual video tracks');continue;
      }
      const reference=oracle(path);
      assert.equal(result.scale,60000);
      assert(result.total<1024*1024);
      assert(result.shift>0);
      assert.equal(reference.length,7793);
      assert.equal(result.packets.length,reference.length);
      for(let i=0;i<reference.length;i++) assert.deepEqual(result.packets[i],reference[i],'packet '+i);
      const expected=reference.map(p=>p[3]).sort((a,b)=>a-b).map((pts,i)=>[Math.round(pts*1e6/result.scale),i]);
      const attempts=[];
      for(const [i,[from,to]] of windows.entries()) {
        const {first,last,frames}=result.reads[i];
        const wanted=expected.filter(([us])=>us>=from && us<to);
        assert.equal(wanted.length,[240,180,149][i]);
        assert(reference[first][4]);
        assert.equal(first,reference.findLastIndex(p=>p[4] && Math.round(p[3]*1e6/result.scale)<=wanted[0][0]));
        assert.equal(frames.length,wanted.length);
        for(let j=0;j<frames.length;j++) assert.deepEqual(frames[j],wanted[j],'timestamp and picture '+j);
        attempts.push({first,last,count:frames.length});
      }
      console.log(JSON.stringify({file:basename(path),packets:reference.length,
        metadataBytes:result.total,editTicks:result.shift,attempts}));
    }
    assert.deepEqual(unexpected,[]);
    console.log("PASS packet table, edited timestamps, random access and numbered pictures");
  } finally {
    if(server) {server.close(); server.closeAllConnections();}
    if(browser) await browser.close();
    rmSync(dir,{recursive:true,force:true});
  }
})().catch(e=>{console.error(e);process.exitCode=1;});
