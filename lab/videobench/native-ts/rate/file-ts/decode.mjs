// Private limited-range AVC decoding path. Proof comes from the complete read-only inspection.
const hash=async data=>Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',data)),v=>v.toString(16).padStart(2,'0')).join('');
const ensure=(ok,why)=>{if(!ok)throw Error(why)};
const decoded=rc=>{ensure(rc>=0,'decoder returned '+rc);return rc};
export const colorSpace=Object.freeze({primaries:'bt709',transfer:'bt709',matrix:'bt709',fullRange:false});
export const frameFor=({planes,timestamp,width,height})=>new VideoFrame(planes,{format:'I420',codedWidth:width,codedHeight:height,timestamp,colorSpace});
export async function scan(file,binary,recipe,accept,firstOnly=false) {
  const start=performance.now();
  const frames=recipe.sourceFrames??recipe.frames;
  const {step,clockHz}=recipe;
  ensure(file instanceof File&&file.size>0&&file.size<=256*1024*1024,'Choose a local movie up to 256 MiB.');
  ensure(Number.isInteger(frames)&&frames>0&&(frames<=18000 ||
      (frames<=54000 && clockHz===30*step && recipe.channels===2 && recipe.audioRate===48000 &&
       recipe.audioPackets<=84376)),'Longer inputs require 1080p30 and one 48 kHz stereo AAC track.');
  ensure(Number.isSafeInteger(step)&&step>0&&Number.isSafeInteger(clockHz)&&clockHz>0,'Missing source clock.');
  ensure(binary instanceof ArrayBuffer && binary.byteLength===2515081 && await hash(binary)==='d3946024a37f45e061680e079711d59c51665e7f4b0f5e93fce9aa41ab953dcc','unexpected decoder');
  const compile=performance.now(),module=await WebAssembly.compile(binary);
  const imports=WebAssembly.Module.imports(module);
  ensure(imports.length===1 && imports[0].module==='env' && imports[0].name==='read_at' && imports[0].kind==='function','unexpected imports');
  const reader=new FileReaderSync();
  let e,readBytes=0,reads=0,largestRead=0;
  const adapter=await WebAssembly.instantiate(module,{env:{read_at(offset,dest,n){
    if(offset<0||n<=0||n>131072||offset+n>file.size||dest<0||dest+n>e.memory.buffer.byteLength)return -1;
    try{
       const data=reader.readAsArrayBuffer(file.slice(offset,offset+n));
       if(data.byteLength!==n)return -1;
       new Uint8Array(e.memory.buffer,dest,n).set(new Uint8Array(data));
       reads++;readBytes+=n;largestRead=Math.max(largestRead,n);
       return n;
    }catch{return -1}
  }}});
  e=adapter.exports;e._initialize();
  const compiled=performance.now(),initialBytes=e.memory.buffer.byteLength;
  let peakBytes=initialBytes,index=0,clock=0,copy=0,callback=0;
  try{
    decoded(e.video_open(file.size,0));decoded(e.video_output_scale(1));
    const opened=performance.now(),width=e.video_width(),height=e.video_height(),size=3*width*height/2;
    ensure(width===1920 && height===1080 && e.video_rotation()===0,'geometry changed');
    while(true){
      const before=performance.now(),ptr=decoded(e.video_next()),after=performance.now();clock+=after-before;
      peakBytes=Math.max(peakBytes,e.memory.buffer.byteLength);
      if(!ptr)break;
      ensure(e.video_depth()===8 && e.video_chroma()===420 && e.video_hlg()===0 && e.video_assumed()===0,'unexpected decoder color');
      ensure(index<frames && ptr>0 && ptr+size<=e.memory.buffer.byteLength,'unexpected decode length');
      const timestamp=e.video_time_us(),planes=new Uint8Array(e.memory.buffer,ptr,size).slice();
      ensure(timestamp===Math.round(index*step*1000000/clockHz),'unexpected sequence time');
      const received=performance.now();copy+=received-after;
      await accept({planes,timestamp,width,height,index});
      callback+=performance.now()-received;
      ++index;
      if(firstOnly)break;
    }
    ensure(index===(firstOnly?1:frames),'incomplete movie');
    return {width,height,pictures:index,reads,readBytes,largestRead,initialBytes,peakBytes,frameBytes:size,
      ms:{check:compile-start,compile:compiled-compile,open:opened-compiled,next:clock,copy,callback,total:performance.now()-start}};
  }finally{e.video_close()}
}
