// SPDX-License-Identifier: LGPL-2.1-or-later
// node tests/quicktime-readout.mjs with Node 24 and FFmpeg with libx264.
// Inspect the actual deck fields without a browser or audio output device.
import assert from 'node:assert/strict';
import {execFileSync} from 'node:child_process';
import {mkdtempSync,readFileSync,rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';

globalThis.ResizeObserver=class {};
const {mountTapeFormats,trackBitrates}=await import('../lab/videobench/console.js');
class Element {
    children=[];
    dataset={};
    classList={toggle(){}};
    append(child) { this.children.push(child); }
    replaceChildren() { this.children=[]; }
    setAttribute(key,value) { this[key]=value; }
    showModal() { this.open=true; }
}
async function inspect(bytes,name) {
    const file=new File([bytes],name);
    const nodes=new Map(), get=id=>{
        if (!nodes.has(id)) nodes.set(id,new Element());
        return nodes.get(id);
    };
    globalThis.document={createElement:()=>new Element(),getElementById:get};
    get('format-a').children=[new Element(),new Element()];
    get('name-a').textContent=name;
    const ready=Promise.withResolvers(), update=mountTapeFormats(null,ready.resolve);
    const timeout=setTimeout(()=>ready.reject(Error('Missing video header for '+name)),3000);
    update('a',file);
    try { await ready.promise; } finally { clearTimeout(timeout); }
    get('format-a').onclick();
    const fields=get('format-fields').children.map(el=>el.textContent);
    const rows=new Map();
    for (let i=0;i<fields.length;i+=2) rows.set(fields[i],fields[i+1]);
    return {rows,verified:update.video('a'),tracks:await trackBitrates(file,null,true)};
}

const dir=mkdtempSync(join(tmpdir(),'deck-readout-'));
try {
    function make(name,...args) {
        execFileSync('ffmpeg',['-nostdin','-v','error','-n',...args,name],{cwd:dir,timeout:30000});
        return readFileSync(join(dir,name));
    }
    const raw=make('take.mov','-f','lavfi','-i','testsrc2=size=320x180:rate=60000/1001:duration=0.6',
        '-f','lavfi','-i','sine=sample_rate=96000:duration=0.6','-map','0:v','-map','1:a',
        '-c:v','libx264','-threads:v','1','-g','12','-bf','2','-c:a','aac','-ac','2');
    const mov=await inspect(raw,'take.mov');
    assert.equal(mov.tracks.find(t=>t.kind==='audio').hz,96000);
    assert.match(mov.rows.get('Audio #2'),/^AAC-LC · 96 kHz · 2 ch/);
    assert.equal(mov.rows.get('Frame rate'),'59.94 fps · track average');
    assert.ok(mov.verified);
    const pcm=make('pcm.mov','-i','take.mov','-map','0','-c:v','copy','-c:a','pcm_s24le');
    assert.match((await inspect(pcm,'pcm.mov')).rows.get('Audio #2'),/^PCM · 96 kHz · 2 ch/);
    const mp4=make('take.mp4','-i','take.mov','-map','0','-c','copy');
    assert.match((await inspect(mp4,'take.mp4')).rows.get('Audio #2'),/^AAC-LC · 96 kHz · 2 ch/);
    // The media clock alone cannot disambiguate a 48 kHz placeholder.
    const esds=mp4.lastIndexOf('esds'), entry=mp4.lastIndexOf('mp4a',esds);
    assert.ok(esds>entry && entry>0);
    if (mp4.readUInt32BE(entry+28)===48000*65536) {
        mp4.write('free',esds);
        assert.doesNotMatch((await inspect(mp4,'take.mp4')).rows.get('Audio #2'),/kHz/);
    }

    const split=make('split.mov','-i','take.mov','-map','0:a','-map','0:v','-c','copy',
        '-movflags','+frag_keyframe+empty_moov+separate_moof+default_base_moof');
    // Stop before the second moof. The first contains audio alone.
    let cut=0, count=0;
    while (cut<split.length) {
        if (split.toString('ascii',cut+4,cut+8)==='moof' && ++count===2) break;
        const size=split.readUInt32BE(cut);
        assert.ok(size>=8 && cut+size<=split.length);
        cut+=size;
    }
    assert.equal(count,2);
    for (const partial of [true,false]) {
        const view=await inspect(partial?split.subarray(0,cut):split,'split.mov');
        assert.equal(view.rows.get('Frame rate'),partial?undefined:'59.94 fps · first fragment average');
        assert.equal(view.rows.get('Audio #1'),'AAC-LC · 96 kHz · 2 ch');
        assert.ok(view.rows.has('Video #2'));
        assert.ok(!view.rows.has('Video samples'));
        assert.equal(view.verified,undefined);
        assert.deepEqual(view.tracks,[]);
    }
    console.log('PASS 96 kHz PCM and AAC, audio-first MOV and unfinished fragment gating');
} finally {
    rmSync(dir,{recursive:true,force:true});
}
