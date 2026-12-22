// Offline experiment only. ffprobe supplies packet offsets and PTS for a generated fixture.
// No BMFF parser in this project. Never use this fixture reader on user-provided files.
const assert = require('node:assert/strict');
const {execFileSync} = require('node:child_process');
const {readFileSync} = require('node:fs');
const run = require('./browser.cjs');
run(async ({p,fixture,requests}) => {
  const path = fixture('stamped.mov');
  const stamps = ['drawbox=x=0:y=0:w=320:h=16:color=black:t=fill'];
  for (let i=0; i<10; i++) stamps.push("drawbox=x="+32*i+":y=0:w=32:h=16:color=white:t=fill:enable='eq(mod(trunc(n/"+(1<<i)+"),2),1)'");
  execFileSync('ffmpeg',['-nostdin','-v','error','-n','-f','lavfi','-i','testsrc2=size=360x640:rate=30:duration=24',
    '-vf', stamps.join(','), '-c:v','libx264','-threads','2','-preset','veryfast',
    '-pix_fmt','yuv420p','-movflags','+faststart',path]);
  const {packets} = JSON.parse(execFileSync('ffprobe',['-v','error','-select_streams','v:0',
    '-show_packets','-show_entries','packet=pts_time,dts_time,pos,size,flags','-of','json',path]));
  assert.equal(packets.length,720);
  assert(packets.some(packet => packet.pts_time !== packet.dts_time));
  const buf = readFileSync(path);
  const avcC = buf.indexOf('avcC');
  assert(avcC>4 && avcC < buf.indexOf('mdat'));
  const start=avcC+4, end=avcC-4+buf.readUInt32BE(avcC-4);
  const codec='avc1.'+buf.subarray(start+1,start+4).toString('hex');
  await p.evaluate(()=>document.body.appendChild(Object.assign(document.createElement('input'),{id:'proof',type:'file'})));
  await p.locator('#proof').setInputFiles(path);
  const info = await p.evaluate(async ({packets,start,end,codec}) => {
    const file = document.getElementById('proof').files[0];
    const canvas = Object.assign(document.createElement('canvas'),{width:360,height:640});
    const ctx = canvas.getContext('2d',{willReadFrequently:true});
    function marker(frame) {
      ctx.drawImage(frame,0,0,360,640);
      const data=ctx.getImageData(0,8,320,1).data;
      let id=0;
      for (let i=0; i<10; i++) if (data[(16+32*i)*4]>128) id|=1<<i;
      return id;
    }
    const counts = rows => ({
      frames:rows.length, pts:new Set(rows.map(r=>r.us)).size, pixels:new Set(rows.map(r=>r.id)).size,
      ptsDisagree: rows.filter(r=>Math.abs(Math.round(r.id/30*1e6)-r.us)>2).length,
      disorder:rows.filter((r,i)=>i && rows[i-1].us >= r.us).length,
      last:rows.at(-1), sample:rows.slice(0,7),
    });
    const info={codec, api:typeof VideoDecoder, encoder:typeof VideoEncoder, secure:isSecureContext};
    if (typeof VideoDecoder !== 'undefined') {
      const config={codec,codedWidth:360,codedHeight:640,description:await file.slice(start,end).arrayBuffer()};
      info.supported = (await VideoDecoder.isConfigSupported(config)).supported;
      if (info.supported) {
        const decoded=[];
        const decoder=new VideoDecoder({
          output(frame) {
            try {decoded.push({us:frame.timestamp,id:marker(frame)});}
            finally { frame.close(); }
          },
          error(err) {info.error=err.toString();}
        });
        try {
          decoder.configure(config);
          for (const {pos,size,pts_time,flags} of packets) {
            if (decoder.decodeQueueSize>=12) await new Promise(resolve=>decoder.addEventListener('dequeue',resolve,{once:true}));
            decoder.decode(new EncodedVideoChunk({
              timestamp:Math.round(+pts_time*1e6),type:flags.includes('K')?'key':'delta',
              data:await file.slice(+pos,+pos+(+size)).arrayBuffer(),
            }));
          }
          await decoder.flush();
        } catch (err) {info.error=err.toString();}
        finally {if (decoder.state!=='closed') decoder.close();}
        info.decoder=counts(decoded);
        info.first4=counts(decoded.filter(r=>r.us<4000000));
        info.zoom=counts(decoded.filter(r=>r.us>=8500000 && r.us<11000000));
      }
    }
    const v=Object.assign(document.createElement('video'),{muted:true,playsInline:true});
    document.getElementById('decoding').appendChild(v);
    const blob=URL.createObjectURL(file);
    const raw=[];
    try {
      await new Promise((resolve,reject) => {
        const timer=setTimeout(()=>reject(Error('No playback')),18000);
        const frame=(now,m)=>{
          const us=m.mediaTime*1e6;
          if (us>=4000000) {
            info.boundary=m.presentedFrames;
            clearTimeout(timer);
            return resolve();
          }
          raw.push({us,id:marker(v)});
          v.requestVideoFrameCallback(frame);
        };
        v.onloadedmetadata=()=>{
          v.playbackRate=.5;
          v.requestVideoFrameCallback(frame);
          v.play().catch(reject);
        };
        v.src=blob;
      });
    } finally {v.pause();v.remove(); URL.revokeObjectURL(blob);}
    info.callback=counts(raw);
    info.roundedCount = new Set(raw.map(r=>Math.round(r.us))).size;
    return info;
  },{packets,start,end,codec});
  console.log(JSON.stringify(info,null,2));
  assert.deepEqual(requests,[]);
  if (info.decoder) {
    assert.equal(info.decoder.pts,720);
    assert.equal(info.decoder.pixels,720);
    assert.equal(info.decoder.ptsDisagree,0);
    assert.equal(info.decoder.disorder,0);
    assert.equal(info.first4.pts,120);
    assert.equal(info.zoom.pts,75);
  }
});
