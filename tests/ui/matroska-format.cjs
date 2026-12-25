// SPDX-License-Identifier: LGPL-2.1-or-later
// Generated inputs only. Declared Matroska metadata must stay out of measured rates.
const assert=require('node:assert/strict');
const {execFileSync}=require('node:child_process');

require('./local-player.cjs')(async(p,fixture)=>{
    const q=id=>p.locator('#'+id);
    await q('options-open').click();
    await q('auto-preview').uncheck();
    await q('options-close').click();
    async function details(side) {
        await q('format-'+side).click();
        await p.waitForFunction(()=>!document.querySelector('#format-fields').textContent.includes('Reading stream'));
        const rows=await q('format-fields').evaluate(el=>Object.fromEntries(
            [...el.querySelectorAll('dt')].map(dt=>[dt.textContent,dt.nextElementSibling.textContent])));
        assert(await q('format-view').evaluate(el=>el.scrollWidth<=el.clientWidth+1));
        await q('format-close').click();
        return rows;
    }
    for (const [side,ext,container,encoder,codec] of [
            ['a','mkv','Matroska','libx264','H.264'],['b','webm','WebM','libvpx-vp9','VP9']]) {
        const file=fixture('sample.'+ext);
        execFileSync('ffmpeg',['-nostdin','-v','error','-n','-f','lavfi','-i',
            'testsrc2=size=320x180:rate=30000/1001:duration=1','-f','lavfi','-i',
            'sine=sample_rate=48000:duration=1','-map','0:v','-map','1:a','-map','1:a',
            '-c:v',encoder,'-threads','1','-c:a','libopus','-ac:a:1','2',
            '-metadata','BPS=2777777','-metadata:s:v:0','BPS=1500000',
            '-metadata:s:a:0','BPS=111777','-metadata:s:a:1','BPS=999junk',file],{timeout:30000});
        const {format,streams}=JSON.parse(execFileSync('ffprobe',['-v','error','-show_entries',
            'stream=channels,sample_rate:stream_tags=BPS:format=duration,bit_rate','-of','json',file]));
        assert.deepEqual(streams.map(s=>s.tags.BPS),['1500000','111777','999junk']);
        await q(side).setInputFiles(file);
        const button=q('format-'+side);
        await button.filter({hasText:/320×180.*29\.97 fps/}).waitFor();
        const rate=Math.round(format.bit_rate/1e3)+' kb/s';
        assert((await button.textContent()).endsWith(codec+' · '+rate),await button.textContent());
        assert.match(await button.getAttribute('aria-label'),/File bitrate/);
        const info=await details(side);
        assert.equal(info.Format,container);
        assert.equal(info.Duration,Number(format.duration).toFixed(3)+' s');
        assert.equal(info['File average'],rate);
        assert.equal(info['Frame rate'],'29.97 fps · nominal');
        assert.equal(info['Video #1'],codec+' · 320×180 · 29.97 fps nominal · tagged 1.50 Mb/s');
        for (const [i,s] of streams.slice(1).entries()) {
            const audio='Opus · '+s.sample_rate/1000+' kHz · '+s.channels+' ch';
            assert.equal(info['Audio #'+(i+2)],audio+(i?'':' · tagged 112 kb/s'));
        }
        console.log('PASS',container,codec,rate,'matches FFprobe. Track tags remain separate.');
    }
    for (const [width,height] of [[1440,900],[390,844],[320,640]]) {
        await p.setViewportSize({width,height});
        for (const side of ['a','b']) {
            assert(await q('format-'+side).evaluate(b=>[...b.children].every(
                el=>el.scrollWidth<=el.clientWidth+1)),width+' '+side);
            assert.match((await details(side))['Audio #2'],/tagged 112 kb\/s/);
        }
    }

    // Deliberately adjacent 64-bit UIDs, conflicting, global and misplaced tags.
    const hex=s=>Buffer.from(s,'hex');
    function field(id,...parts) {
        const value=Buffer.concat(parts);
        assert(value.length<16383);
        return Buffer.concat([hex(id),Buffer.from([0x40+(value.length>>8),value.length&255]),value]);
    }
    const uid=hex('feffffffffffff01'), other=hex('feffffffffffff02');
    assert.equal(Number(uid.readBigUInt64BE()),Number(other.readBigUInt64BE()));
    const track=(n,key)=>field('ae',field('d7',Buffer.from([n])),field('73c5',key),field('83',hex('01')),
        field('86',Buffer.from('V_VP9')),field('e0',field('b0',hex('80')),field('ba',hex('48'))));
    const header=Buffer.concat([field('1a45dfa3',field('4282',Buffer.from('webm'))),
        hex('18538067ff'),field('1654ae6b',track(7,uid),track(19,other))]);
    const tag=(key,value)=>field('7373',field('63c0',field('63c5',key)),field('67c8',
        field('45a3',Buffer.from('BPS')),field('4487',Buffer.from(value))));
    const tags=field('1254c367',tag(uid,'500000'),tag(other,'670000'),tag(other,'680000'),
        tag(hex('00'),'990000'));
    const cluster=field('1f43b675',field('1254c367',tag(uid,'555000')));
    async function load(...parts) {
        await q('a').setInputFiles({name:'test.webm',mimeType:'video/webm',buffer:Buffer.concat(parts)});
        return details('a');
    }
    const sparse=await load(header,tags,cluster);
    assert.equal(sparse['Video #7'],'VP9 · 128×72 · tagged 500 kb/s');
    assert.equal(sparse['Video #19'],'VP9 · 128×72');
    assert(!sparse.Duration && !sparse['File average'] && !sparse['Frame rate']);
    const malformed=await load(header,field('1254c367',hex('7373ff')),cluster);
    assert.equal(malformed['Video #7'],'VP9 · 128×72');
    const budget=await load(header,field('1254c367',...Array(2050).fill(hex('ec80'))),tags,cluster);
    assert.equal(budget['Video #7'],'VP9 · 128×72');
    const split=await load(header,hex('1254c36740'));
    assert(!split['Video #7'] && !split['File average']);
    // Hold a real deck read across a source swap. It must stay bounded and
    // never overwrite the new source, even if its bytes arrive afterwards.
    await p.evaluate(()=>{
        const slice=File.prototype.slice;
        window.headerReads=[];
        File.prototype.slice=function(start,end,...rest) {
            const blob=slice.call(this,start,end,...rest);
            if (this.name==='delayed.webm') {
                headerReads.push([start,end]);
                const bytes=blob.arrayBuffer();
                blob.arrayBuffer=()=>new Promise(resolve=>{window.releaseHeader=()=>resolve(bytes);});
            }
            return blob;
        };
    });
    await q('a').setInputFiles({name:'delayed.webm',mimeType:'video/webm',
        buffer:Buffer.concat([header,tags,cluster,Buffer.alloc(300000)])});
    await p.waitForFunction(()=>!!window.releaseHeader);
    await q('a').setInputFiles(fixture('sample.mkv'));
    await q('format-a').filter({hasText:'H.264'}).waitFor();
    assert.deepEqual(await p.evaluate(async()=>{
        releaseHeader();
        await new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve)));
        return headerReads;
    }),[[0,256*1024]]);
    assert.equal((await details('a')).Format,'Matroska');
    await q('eject-a').click();
    assert(await q('format-a').isHidden());
    assert.match((await details('b'))['Video #1'],/VP9/);
    console.log('PASS 64-bit track IDs, absent timing, conflicting and invalid tags, read bounds, source swap, layouts and eject');
},'empty');
