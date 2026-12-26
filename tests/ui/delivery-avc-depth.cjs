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
        for (const [container,profile,pixel,depth] of [['mp4','high','yuv420p',8],['mp4','high10','yuv420p10le',10],
            ['mov','high422','yuv422p10le',10],['mov','high444','yuv444p',8]]) {
            const cwd=path.join(dir,profile);
            fs.mkdirSync(cwd);
            fs.linkSync(path.join(dir,'input.mov'),path.join(cwd,'input.mov'));
            const args=plan({container,profile,pixel,size:'256x144',fps:'25',speed:'veryfast',bitrate:550,
                color:'bt709',range:'limited',audio:'none'});
            run(args[0],args.slice(1),cwd);
            const name=args.at(-1), bytes=fs.readFileSync(path.join(cwd,name));
            const probe=JSON.parse(run('ffprobe',['-v','error','-select_streams','v:0','-show_entries',
                'stream=pix_fmt','-of','json',name],cwd)).streams[0];
            assert.equal(probe.pix_fmt,pixel);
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
            assert.equal(video.displayOnly,true);
            const [index]=await trackBitrates(new File([bytes],name),null,true);
            assert(!('depth' in index),'Display metadata leaked into the verified index');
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
        console.log('PASS four AVC files and 24 malformed descriptions');
    } finally {fs.rmSync(dir,{recursive:true,force:true});}
}
test().catch(err=>{console.error(err);process.exitCode=1;});
