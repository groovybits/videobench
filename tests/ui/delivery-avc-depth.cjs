// SPDX-License-Identifier: LGPL-2.1-or-later
// Generated MP4/MOV files. Exercise only the editor recipe and header readers.
'use strict';
const assert=require('node:assert/strict');
const {execFileSync}=require('node:child_process');
const fs=require('node:fs');
const path=require('node:path');
const os=require('node:os');
const source=name=>fs.readFileSync(path.resolve(__dirname,'../../lab/videobench',name+'.js'),'utf8');
const bench=source('bench'), panel=source('console');
const plan=Function(bench.split('// BEGIN DELIVERY ARGS\n')[1].split('// END DELIVERY ARGS')[0]+'\nreturn deliveryArgs')();
const {isoDeckInfo,trackBitrates}=Function(panel.slice(panel.indexOf('// BEGIN TRACK BITRATES'),
    panel.indexOf('function isMatroska(')).replace('export async function','async function')+
    '\nreturn {isoDeckInfo,trackBitrates}')();

async function test() {
    const dir=fs.mkdtempSync(path.join(os.tmpdir(),'avc-depth-'));
    const run=(tool,args,cwd=dir)=>execFileSync(tool,args,{cwd,timeout:30000,stdio:['ignore','pipe','pipe']});
    try {
        run('ffmpeg',['-v','error','-n','-nostdin','-f','lavfi','-i','testsrc2=size=320x180:rate=25:duration=0.6',
            '-c:v','libx264','-preset','ultrafast','input.mov']);
        for (const [codec,container,profile,pixel,depth] of [
            ['h264','mp4','high','yuv420p',8],['h264','mp4','high10','yuv420p10le',10],
            ['h264','mov','high422','yuv422p10le',10],['h264','mov','high444','yuv444p',8],
            ['hevc','mp4','main10','yuv420p10le',10]]) {
            const cwd=path.join(dir,profile);
            fs.mkdirSync(cwd);
            fs.linkSync(path.join(dir,'input.mov'),path.join(cwd,'input.mov'));
            const args=plan({codec,container,profile,pixel,size:'256x144',fps:'25',speed:'veryfast',bitrate:550,
                color:'bt709',range:'limited',audio:'none',bframes:2});
            // Keep B-pictures but use signed composition offsets so the fixture
            // starts at media time zero without an edit to remove a CTS shift.
            args.splice(-1,0,'-movflags','+negative_cts_offsets');
            run(args[0],args.slice(1),cwd);
            const name=args.at(-1), bytes=fs.readFileSync(path.join(cwd,name));
            const {streams:[probe],packets}=JSON.parse(run('ffprobe',['-v','error','-select_streams','v:0',
                '-show_entries','stream=codec_name,pix_fmt,time_base,duration_ts:packet=pts,dts,duration',
                '-of','json',name],cwd));
            assert.equal(probe.codec_name,codec);
            assert.equal(probe.pix_fmt,pixel);
            const [num,den]=probe.time_base.split('/').map(Number), frameTicks=den/(25*num);
            assert.equal(probe.duration_ts,15*frameTicks);
            assert.deepEqual(packets.map(p=>p.pts).sort((a,b)=>a-b),Array.from({length:15},(_,i)=>i*frameTicks));
            assert(packets.some((p,i)=>i>0 && p.pts<packets[i-1].pts),'Missing presentation reordering');
            assert(packets.every((p,i)=>p.duration===frameTicks &&
                (!i || p.dts-packets[i-1].dts===frameTicks)),'Unexpected decode intervals');
            const media=bytes.indexOf('mdat');
            assert(media>4 && media+bytes.readUInt32BE(media-4)-4===bytes.length);
            const header=async data=>{
                const file=new File([data],name), slice=file.slice.bind(file);
                let lastRead=0;
                file.slice=(start,end)=>{
                    lastRead=Math.max(lastRead,end);
                    return slice(start,end);
                };
                const {video}=await isoDeckInfo(file);
                assert(lastRead<=media+4,'Header inspection read media payload');
                return video;
            };
            const video=await header(bytes);
            console.log(name,profile,probe.pix_fmt,'stream info',video.depth??'missing');
            assert.equal(video.depth,depth);
            assert.equal(video.count,15);
            assert.equal(video.fps,25);
            assert.equal(video.duration,0.6);
            assert.equal(video.displayOnly,true);
            const [index]=await trackBitrates(new File([bytes],name),null,true);
            assert(!('depth' in index),'Display metadata leaked into the verified index');
            if (profile==='high') {
                // Give each timing guard an independent inconsistency while
                // preserving the codec description and the original media.
                for (const [type,offset] of [['stts',16],['stsz',12]]) {
                    const box=bytes.indexOf(type), altered=Buffer.from(bytes);
                    assert(box>4 && box+offset+4<=media);
                    altered.writeUInt32BE(bytes.readUInt32BE(box+offset)+1,box+offset);
                    const partial=await header(altered);
                    assert.equal(partial.depth,depth);
                    assert.equal(partial.count,undefined);
                    assert.equal(partial.fps,undefined);
                    assert.deepEqual(await trackBitrates(new File([altered],name),null,true),[]);
                }
            }
            if (codec!=='h264') continue;
            const i=bytes.indexOf('avcC'), end=i-4+bytes.readUInt32BE(i-4);
            assert(i>4 && end<=bytes.length);
            // Corrupt the reserved bits, depth, trailing extension count, SPS size
            // or SPS profile separately. Never guess from the profile alone.
            for (const offset of [end-4,end-3,end-2,end-1,i+10,i+13]) {
                const altered=Buffer.from(bytes);
                altered[offset]^=offset===end-2?1:128;
                const partial=await header(altered);
                assert.equal(partial.depth,undefined);
                assert.equal(partial.count,15);
                assert.equal(partial.profile,video.profile);
            }
        }
        console.log('PASS four AVC files, one HEVC file, 24 malformed descriptions and two inconsistent timing tables');
    } finally {fs.rmSync(dir,{recursive:true,force:true});}
}
test().catch(err=>{console.error(err);process.exitCode=1;});
