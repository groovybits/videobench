// Independent test oracle for the small, upright, 16:9 AVC fallback fixtures.
// The browser gets no source frames, timestamps or decoder information.
const {execFileSync} = require('node:child_process');

// Inject this function alone into the test page. Both 192×108 and 320×180
// reduce to 32×18 integer tiles. Include both common Y' matrices since the
// generated AVC has no explicit matrix and browsers convert it to RGB.
function signature({data,width,height}) {
  if (!width || !height || width%32 || height%18 || data.length!==width*height*4)
    throw Error('Expected an integral 32×18 grid of RGBA tiles');
  const w=width/32, h=height/18, area=w*h;
  const means=[];
  for (let y=0;y<height;y+=h) for (let x=0;x<width;x+=w) {
    let r=0, g=0, b=0;
    for (let row=y;row<y+h;row++) {
      let offset=4*(row*width+x);
      for (let j=0;j<w;j++,offset+=4) {
        r+=data[offset]; g+=data[offset+1]; b+=data[offset+2];
      }
    }
    means.push(Math.round((.299*r+.587*g+.114*b)/area),
               Math.round((.2126*r+.7152*g+.0722*b)/area));
  }
  return means;
}

function identify(plainFilePath, signatures, {webkitPlayback=false}={}) {
  // The untagged SD test video can be rendered with SMPTE-C primaries and
  // BT.709 transfer converted to sRGB. Set this before inspecting results,
  // only for the macOS WebKit video element, never its direct decoder.
  const transform=webkitPlayback ?
    'format=rgb24,format=yuv444p,colorspace=iall=smpte170m:iprimaries=smpte170m:itrc=bt709:all=smpte170m:primaries=bt709:trc=iec61966-2-1,' : '';
  const n=32*18;
  // Decode the Y' plane in presentation order, with no FPS resampling.
  const raw=execFileSync('ffmpeg',['-nostdin','-v','error','-threads','1',
    '-i',plainFilePath,'-map','0:v:0','-vf',transform+'scale=32:18:flags=area',
    '-fps_mode','passthrough','-pix_fmt','gray','-f','rawvideo','-']);
  if (raw.length%n || raw.length<2*n) throw Error('Invalid picture reference');
  const sources=raw.length/n;
  let maxRmse=0, minGap=Infinity, ambiguous=0;
  const ids=signatures.map(means=>{
    if (means.length!==2*n || !means.every(v=>Number.isInteger(v) && v>=0 && v<=255))
      throw Error('Invalid picture signature');
    let id=null, best=Infinity, second=Infinity;
    for (let k=0;k<sources;k++) {
      let a=0,b=0;
      for (let i=0;i<n;i++) {
        const y=raw[k*n+i];
        a+=(means[2*i]-y)**2;
        b+=(means[2*i+1]-y)**2;
      }
      // Assign one distance per source picture. The runner-up must be a
      // different picture, even when both matrix conversions are plausible.
      const distance=Math.sqrt(Math.min(a,b)/n);
      if (distance<best) {
        second=best; best=distance; id=k;
      } else if (distance<second) second=distance;
    }
    maxRmse=Math.max(maxRmse,best);
    minGap=Math.min(minGap,second-best);
    // Fixture-specific limits in 8-bit luma codes. A distant match or a lead
    // below two codes is inconclusive. Never use sequence order to break ties.
    if (best>6 || second-best<2) { ambiguous++; return null; }
    return id;
  });
  return {ids,maxRmse:ids.length?maxRmse:null,minGap:ids.length?minGap:null,ambiguous,sources};
}

module.exports={signature,identify};
