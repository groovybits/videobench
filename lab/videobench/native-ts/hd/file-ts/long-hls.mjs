// Index only sealed full-length VideoBench AVC/AAC output.
// Adapted from the short HLS writer's table, IDR and AAC boundary rules.
// The caller supplies the existing file-ts/profile.mjs writerProfile and
// a bounded positional reader. No DOM, filesystem, network or codec dependencies.
// Whole-file transport bytes for Save TS and HLS. ZIP overhead is reserved separately.
export const MAX_STANDALONE_BYTES=8192*1024*1024;
export const MAX_BLOCK=174*188;
// Sample tables have independent bounds. Fast picture rates can exhaust
// the video table first. An AAC track includes one priming packet.
export const MAX_SAMPLES=250000;
export const MAX_PICTURES=MAX_SAMPLES;
export const MAX_PARTS=Math.ceil((MAX_SAMPLES-1)*1024/44100);

// Fixed-rate pictures use a single rounded endpoint. Audio stays on the input clock.
// Periods in 90 kHz ticks. Keep these in step with conversion_period in pump.c.
export const conversionTicks=Object.freeze([3753.75,3750,3600,3003,3000,1800,1501.5,1500]);
export function rateValue(ticks){
    return Number.isInteger(90000/ticks)?String(groupSize(ticks)):groupSize(ticks)*1000+'/1001';
}
export function displayRate(ticks){
    switch(ticks){
    case 3753.75:return '23.976 (24000/1001)';
    case 3003:return '29.97 (30000/1001)';
    case 1501.5:return '59.94 (60000/1001)';
    default:return String(90000/ticks);
    }
}
export function targetPictures(frames,inputTicks,outputTicks){
    if(!conversionTicks.includes(inputTicks) || !conversionTicks.includes(outputTicks) ||
       !Number.isSafeInteger(frames) || frames<1 || frames>MAX_PICTURES)return 0;
    // In integer quarters of a 90 kHz tick. Half frames round up as in the writer.
    const period=4*outputTicks,span=frames*inputTicks*4;
    const count=Math.floor((2*span+period)/(2*period));
    return count>=1 && count<=MAX_PICTURES?count:0;
}

export function expectedAudioPackets(frames,ticks,audioRate=48000){
    if(audioRate!==48000 && audioRate!==44100)return 0;
    if(!groupSize(ticks) || !Number.isSafeInteger(frames) || frames<1 || frames>MAX_PICTURES)return 0;
    const samples=frames*ticks*audioRate/90000;
    if(!Number.isSafeInteger(samples))return 0;
    const packets=Math.ceil(samples/1024)+1;
    return packets<=MAX_SAMPLES?packets:0;
}

// The picture count can change. Never calculate the AAC packet count from the
// resampled rate. AAC-LC has one priming packet, then fixed 1024-sample blocks.
export function deliverySpan(sourceFrames,sourceTicks,pictureTicks,audioRate){
    const frames=targetPictures(sourceFrames,sourceTicks,pictureTicks);
    if(!frames || (audioRate!==44100 && audioRate!==48000))return null;
    const audioPackets=expectedAudioPackets(sourceFrames,sourceTicks,audioRate);
    if(!audioPackets)return null;
    const sourceQ=4*sourceFrames*sourceTicks,outputQ=4*frames*pictureTicks;
    const tailQ=(audioPackets-1)*1024*360000-outputQ*audioRate;
    if(Math.abs(tailQ)>1024*360000 || 2*Math.abs(outputQ-sourceQ)>4*pictureTicks)return null;
    return Object.freeze({sourceFrames,sourceTicks,frames,pictureTicks,audioRate,audioPackets,
      sourceQ,outputQ,deltaQ:outputQ-sourceQ,tailQ});
}
// Fractional rates have nominal groups of 1.001 s. Keep the
// exact duration until checking an individual 90 kHz timestamp.
export function groupSize(ticks){
    switch(ticks){
    case 1500: case 1501.5:return 60;
    case 1800:return 50;
    case 3000: case 3003:return 30;
    case 3600:return 25;
    case 3750: case 3753.75:return 24;
    default:return 0;
    }
}
export function validGroup(ticks,pictures){
    const unit=groupSize(ticks);
    return unit>0 && (pictures===unit || pictures===2*unit);
}
// Only the manifest stays in memory. Both its writes and comparisons
// use the same fixed-size views as the much larger video payloads.
export const maxPlaylistBytes=parts=>256+40*parts;
// Periodic task yields allow a worker's stop message or AbortSignal to
// run even when a caller supplies only synchronous disk operations.
const yieldTask=()=>new Promise(resolve=>setTimeout(resolve,0));
const packet=188, clock=90000;
const check=(x,msg)=>{if(!x)throw new Error(msg)};
const word=(a,i)=>a[i]*256+a[i+1];
const u32=(a,i)=>word(a,i)*65536+word(a,i+2);
const name=i=>'part-'+('00000'+i).slice(-5)+'.ts';

function pes(a,pid) {
    check(a.length>=14 && u32(a,0)===(pid===256?480:448) && a[6]===128 && a[7]===128 &&
          a[8]===5 && (a[9]&241)===33 && (a[11]&1) && (a[13]&1),'Expected PTS-only PES');
    return (a[9]&14)*536870912+a[10]*4194304+(a[11]>>1)*32768+a[12]*128+(a[13]>>1);
}

// Check Annex B NAL headers across packet and block boundaries, without
// assembling even one access unit. Stop at its first slice. This narrow
// profile permits AUD, SPS, PPS and SEI before the VCL.
function prefix(idr) {
    let zeros=0,header=false,sps=false,pps=false,bytes=0;
    return a=>{
        for(const v of a){
            check(++bytes<=4096,'Unsupported AVC prefix length');
            if(header){
                const type=v&31;
                check(!(v&128) && [1,5,6,7,8,9].includes(type),'Unexpected AVC unit');
                if(type===1 || type===5){
                    check(idr ? type===5 && sps && pps : type===1,'RAP flag and SPS/PPS/IDR disagree');
                    return true;
                }
                if(type===7)sps=true;
                if(type===8){check(sps,'PPS before SPS');pps=true}
                zeros=0;header=false;
            }else if(v===1 && zeros>=2){header=true;zeros=0}
            else zeros=v===0?zeros+1:0;
        }
        return false;
    };
}

export async function indexRecording({size,frames,gop,pictureTicks,channels=2,audioRate=48000,sourceFrames=frames,sourceTicks=pictureTicks}, {read,writerProfile,poll,block=MAX_BLOCK}) {
    check(Number.isSafeInteger(size) && size>0 && size<=MAX_STANDALONE_BYTES && !(size%packet),'Invalid sealed file length');
    const span=deliverySpan(sourceFrames,sourceTicks,pictureTicks,audioRate);
    check(span && frames===span.frames,'Unverified transport timing');
    const expectedAudio=span.audioPackets;
    // At 44.1 kHz a 1024-sample unit spans a fractional number of ticks.
    // Round absolute packet positions once. Never accumulate rounded durations.
    const audioTime=i=>Math.round(i*1024*clock/audioRate);
    const audioTicks=audioTime(1);
    check((channels===1 || channels===2) && expectedAudio && validGroup(pictureTicks,gop),'Unsupported receipt');
    check(Number.isInteger(block) && block>0 && block<=MAX_BLOCK && !(block%packet),'Invalid read bound');
    const parts=[],buffer=new Uint8Array(block),profile=writerProfile(true,channels,audioRate);
    let video=0,audio=0,audioRemaining=0,head=null,last=-1,before=-1,third=-1;
    let start=0,videoStart=0,audioStart=0,minAudioSkew=Infinity,maxAudioSkew=-Infinity;
    function boundary(offset){
        // Picture zero follows a priming unit. AAC starts at 0.
        // Associate each cut with the next complete AAC access unit.
        const skew=audioTime(audio)-(audioTicks+Math.round(video*pictureTicks));
        check(Math.abs(skew)<=audioTicks,'AAC coverage at cut exceeds one access unit');
        minAudioSkew=Math.min(minAudioSkew,skew);
        maxAudioSkew=Math.max(maxAudioSkew,skew);
        if(!video){check(!offset && !audio,'Unbound TS prefix');return}
        check(offset>start && audio>audioStart && video>videoStart &&
            video-videoStart<=gop && parts.length<MAX_PARTS,'Unexpected segment size');
        parts.push(Object.freeze({name:name(parts.length),start,end:offset,ticks:(video-videoStart)*pictureTicks,
            frames:video-videoStart,audio:audio-audioStart}));
        start=offset;videoStart=video;audioStart=audio;
    }
    for(let at=0;at<size;at+=block){
        if(at && !(at/block%128))await yieldTask();
        poll('scan',at);
        const slice=buffer.subarray(0,Math.min(size-at,block));
        check(await read(at,slice)===slice.length,'Incomplete TS scan');
        profile.inspect(slice);
        for(let j=0;j<slice.length;j+=packet) {
            const a=slice.subarray(j,j+packet),pid=word(a,1)&8191,begin=!!(a[1]&64);
            check(pid!==8191 && (a[3]&16),'Unexpected null or adaptation-only packet');
            const off=(a[3]&32)?5+a[4]:4,flags=off>5?a[5]:0;
            if(audioRemaining)check(!begin && pid===257,'Incomplete AAC unit');
            if(head)check(!begin && pid===256,'Truncated AVC prefix');
            if(pid===256){
                let payload=a.subarray(off);
                if(begin){
                    const pts=pes(payload,pid),key=!!(flags&64);
                    check(video<frames && pts===Math.round(video*pictureTicks)+audioTicks,'Unexpected video PTS');
                    check((flags&16) && a[4]>=7 && u32(a,6)*2+(a[10]>>7)===pts &&
                        !(word(a,10)&511),'Expected PCR at picture time');
                    check(key===(video%gop===0),'Unexpected keyframe interval');
                    if(key){
                        check(last===4096 && before===0,'Missing PAT/PMT at keyframe');
                        boundary(at+j-(third===17?3:2)*packet);
                    }
                    head=prefix(key);video++;payload=payload.subarray(14);
                }
                if(head && head(payload))head=null;
            }else if(pid===257){
                let payload=a.subarray(off);
                if(begin){
                    check(pes(payload,pid)===audioTime(audio),'Unexpected AAC PTS');
                    audioRemaining=word(payload,4)-8;
                    payload=payload.subarray(14);
                    check(payload.length>=7 && payload[0]===255 && payload[1]===241 &&
                        payload[2]===(audioRate===48000?76:80) && (payload[3]&252)===channels*64 && !(payload[6]&3) &&
                        audioRemaining===((payload[3]&3)*2048+payload[4]*8+(payload[5]>>5)),
                        'Expected one AAC-LC unit with the selected rate and channel count');
                    audio++;
                }
                check(audioRemaining>=payload.length,'Bad AAC length');
                audioRemaining-=payload.length;
            }else{
                check(begin && (pid===0||pid===4096||pid===17) && !a[off] &&
                    off+4+(word(a,off+2)&4095)<=packet,'Expected complete writer table');
            }
            third=before;before=last;last=pid;
        }
    }
    const stats=profile.finish();
    check(!head && !audioRemaining && video===frames && audio===expectedAudio &&
        stats.videoPES===frames && stats.audioPES===audio && stats.pcr===frames && last===257,
        'Missing pictures or incomplete final AAC coverage');
    boundary(size);
    poll('indexed',size);
    return Object.freeze({size,frames,gop,audio,parts:Object.freeze(parts),minAudioSkew,maxAudioSkew,...stats});
}

export function playlist(index){
    check(index.parts.length>0 && index.parts.length<=MAX_PARTS,'Unexpected part count');
    const rows=['#EXTM3U','#EXT-X-VERSION:6','#EXT-X-PLAYLIST-TYPE:VOD',
        '#EXT-X-TARGETDURATION:'+Math.ceil(Math.max(...index.parts.map(p=>p.ticks))/clock),
        '#EXT-X-MEDIA-SEQUENCE:0','#EXT-X-INDEPENDENT-SEGMENTS'];
    for(const p of index.parts)rows.push('#EXTINF:'+(p.ticks/clock).toFixed(6)+',',p.name);
    return new TextEncoder().encode(rows.join('\n')+'\n#EXT-X-ENDLIST\n');
}
