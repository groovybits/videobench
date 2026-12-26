// SPDX-License-Identifier: LGPL-2.1-or-later
// Independent checks on the generated manifests used by test-feed.sh.
// No playlist-supplied path is used to open a file or issue a request.
import assert from 'node:assert/strict';
import {execFileSync} from 'node:child_process';
import {readFileSync} from 'node:fs';
import {join} from 'node:path';

// Apple's authoring specification 8.1 concerns every contiguous run. The
// largest absolute drift is max(prefix error) minus min(prefix error).
function drift(declared,actual) {
    let error=0,min=0,max=0;
    assert.equal(declared.length,actual.length);
    for (let i=0;i<declared.length;i++) {
        error+=declared[i]-actual[i];
        min=Math.min(min,error);
        max=Math.max(max,error);
    }
    return max-min;
}

function boundaries(folder,fps) {
    const load=name=>readFileSync(join(folder,name));
    const manifest=load('list.m3u8').toString('utf8');
    const durations=[...manifest.matchAll(/^#EXTINF:([\d.]+),/gm)].map(m=>Number(m[1]));
    assert.deepEqual(durations,[2,2]);
    const starts=[],actual=[];
    for (const i of [0,1]) {
        const input=Buffer.concat([load('init.mp4'),load('list'+i+'.m4s')]);
        const {streams,packets}=JSON.parse(execFileSync('ffprobe',['-v','error','-protocol_whitelist','pipe',
            '-f','mov','-enable_drefs','0','-use_absolute_path','0','-select_streams','v:0','-show_entries',
            'stream=time_base:packet=pts,duration,flags','-of','json','pipe:0'],{input,timeout:15000}));
        const [num,den]=streams[0].time_base.split('/').map(Number);
        assert(packets[0].flags.includes('K'));
        assert.equal(packets.length,fps*2);
        starts.push(packets[0].pts*num/den);
        for (const [j,p] of packets.entries()) {
            assert.equal((p.pts-packets[0].pts)*num*fps,j*den);
            assert.equal(p.duration*num*fps,den);
        }
        actual.push(packets.reduce((sum,p)=>sum+p.duration,0)*num/den);
    }
    assert.equal(drift(durations,actual),0);
    // Each declaration can be within one frame while the sum exceeds it.
    assert(drift([2.025,2.025],actual)>1/fps);
    return [...starts,starts.at(-1)+actual.at(-1)];
}

const root=process.argv[2];
const high=boundaries(root,24),low=boundaries(join(root,'lower'),25);
assert.deepEqual(high,[0,2,4]);
assert.deepEqual(low,high);
assert.notDeepEqual([0,low[1]+1/25,4],high);
console.log('PASS HLS picture clocks at 24/25 fps, aligned 0/2/4 s boundaries, and accumulated EXTINF drift control.');
