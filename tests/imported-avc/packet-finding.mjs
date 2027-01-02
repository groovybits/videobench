// SPDX-License-Identifier: LGPL-2.1-or-later
import assert from 'node:assert/strict';
import {execFileSync} from 'node:child_process';
import {readFileSync} from 'node:fs';
import {createPacketMeter, selectTransportVideo, verifiedImportedAVCMap} from '../../lab/videobench/transport-picture.js';
import {transportClock} from '../../lab/videobench/transport.js';
import {packetFinding, packetPictureClock, setPacketPictureContext} from '../../lab/videobench/packet-finding.js?v=studio023';

const packetSize=188, program=202, pid=512, previousPID=513, adjacentProgram=303, adjacentPID=514;
const clean=execFileSync('ffmpeg',['-nostdin','-v','error','-f','lavfi','-i',
    'testsrc2=size=320x180:rate=24:duration=1,setparams=range=tv:color_primaries=bt709:color_trc=bt709:colorspace=bt709',
    '-filter_complex','[0:v]split=3[alternate][a][b];[a]setpts=PTS+2/TB[main];[b]setpts=PTS+4/TB[adjacent]',
    '-map','[main]','-map','[alternate]','-map','[adjacent]','-c:v','libx264','-threads:v','1','-bf','2',
    '-x264-params','b-adapt=0:slices=1','-streamid','0:512','-streamid','1:513','-streamid','2:514',
    '-program','program_num=202:st=0:st=1','-program','program_num=303:st=2','-f','mpegts','pipe:1']);
const {packets}=JSON.parse(execFileSync('ffprobe',['-v','error','-select_streams','v:0',
    '-show_packets','-show_entries','packet=pts,pos','-of','json','pipe:0'],{input:clean}));
const pictures=packets.map(({pts,pos})=>({pts:Number(pts),byte:Number(pos)})).sort((a,b)=>a.pts-b.pts);
assert.equal(pictures.length,24);
assert(pictures.some(({byte},i)=>i>0 && byte<pictures[i-1].byte),'Fixture must reorder AVC pictures');
const section=byte=>Math.floor(byte*96/(clean.length+packetSize));
const sample=pictures.findIndex(({byte},i)=>i>=8 && section(byte)===section(byte+packetSize) &&
    pictures.every((other,j)=>i===j || section(other.byte+(other.byte>byte?packetSize:0))!==section(byte)));
assert(sample>=8,'Fault needs one mapped picture in its scan bin');
const {byte,pts}=pictures[sample];
const faultByte=byte+packetSize;
// Preserve the video PES and continuity counter while reporting invalid PCR bits.
const fault=Buffer.alloc(packetSize,255);
fault.set([0x47,pid>>8,pid&255,0x20|(clean[byte+3]&15),183,0x10,0,0,0,0,0,0]);
const damaged=Buffer.concat([clean.subarray(0,faultByte),fault,clean.subarray(faultByte)]);
const file=bytes=>new File([bytes],'generated.ts',{type:'video/mp2t'});
const decoder=new WebAssembly.Module(readFileSync(new URL('../../lab/videobench/engine/decoder.wasm',import.meta.url)));

async function deck(input,program,videoPID) {
    const selected=await selectTransportVideo(input,program,videoPID);
    const {skippedPackets,omittedSEI,tail}=selected.transportTrim;
    assert.deepEqual([skippedPackets,omittedSEI,tail],[0,0,0]);
    const bytes=new Uint8Array(await selected.arrayBuffer());
    const e=new WebAssembly.Instance(decoder,{env:{read_at(offset,dest,size) {
        new Uint8Array(e.memory.buffer,dest,size).set(bytes.subarray(offset,offset+size));
        return size;
    }}}).exports;
    e._initialize();
    const decodedTimes=[];
    try {
        assert.equal(e.video_open_ts_preview(bytes.length),0);
        let next;
        while ((next=e.video_next())>0) decodedTimes.push(e.video_time_us());
        assert.equal(next,0);
    } finally { e.video_close(); }
    assert.equal(decodedTimes.length,pictures.length);
    const evidence=await verifiedImportedAVCMap(input,{program,pid:videoPID,decodedTimes});
    assert(evidence,'Expected verified original AVC packet positions');
    const clock=transportClock(evidence,{rebaseAbsolutePTS:true});
    assert(clock);
    return {context:{file:input,clock},program,videoPID,decodedTimes,
        samples:evidence.times.map(timeUs=>({timeUs})),metadata:{decoded:decodedTimes.length}};
}

function scan(bytes) {
    const meter=createPacketMeter(bytes.length);
    meter.push(bytes);
    return meter.finish();
}

const input=file(damaged), cleanInput=file(clean);
const data=scan(damaged);
assert.deepEqual(data.programs.map(({program})=>program),[202,303]);
assert.equal(data.programs[0].pcr,previousPID,'Selected program must carry PCR on the alternate PID');
assert.deepEqual(data.firstFaults.filter(Boolean).map(event=>[event.kind,event.pid,event.packet]),
    [['invalid',pid,faultByte/packetSize]]);
const eventDeck=await deck(input,program,pid);
const otherDeck=await deck(cleanInput,adjacentProgram,adjacentPID);
const adjacent=await deck(input,adjacentProgram,adjacentPID);
const previous=await deck(input,program,previousPID);
assert.deepEqual([previous,adjacent,otherDeck].map(d=>d.context.clock.shift-eventDeck.context.clock.shift),
    [-180000,180000,180000]);
const wrongTimes=eventDeck.decodedTimes.map((timeUs,i)=>timeUs+Number(i===sample));
assert.equal(await verifiedImportedAVCMap(input,{program,pid,decodedTimes:wrongTimes}),null);

for (const [side,decks] of [['a',[eventDeck,otherDeck]],['b',[otherDeck,eventDeck]]]) {
    const i=side==='a'?0:1, otherSide=i?'a':'b';
    const result={sequences:decks.map(d=>d.samples),metadata:decks.map(d=>d.metadata),
        // A repeated picture should open its first pair on the reporting deck.
        pairs:[{reference:0,candidate:0},...[1,2].map(other=>
            i?{reference:other,candidate:sample}:{reference:sample,candidate:other})]};
    setPacketPictureContext(result,otherDeck.context,otherSide);
    const job={data,file:input,program,videoPID:pid};
    const finding=override=>packetFinding(side,{...job,...override},result);
    setPacketPictureContext(result,eventDeck.context,side);
    const clock=packetPictureClock(side,job,result);
    assert.equal(clock,eventDeck.context.clock);
    assert.deepEqual(clock.locate(result.sequences[i][sample],result.metadata[i]),{pts,byte,packet:byte/packetSize});
    const jump=finding();
    assert.deepEqual([jump.side,jump.pid,jump.packet,jump.byte,jump.pair],[side,pid,faultByte/packetSize,faultByte,1]);
    assert.match(jump.text,new RegExp(`sample ${sample+1} .*packet ${byte/packetSize} · PTS ${pts}`));
    assert.equal(finding({program:adjacentProgram,playback:{program,pid}}).pair,1,
        'Browsing another program in the graph must preserve the playback picture map');
    assert.equal(finding({playback:{program:adjacentProgram,pid:adjacentPID}}).pair,null,
        'An earlier picture map must be rejected after playback selection changes');

    for (const selection of [adjacent,previous]) {
        const override={program:selection.program,videoPID:selection.videoPID};
        assert.equal(packetPictureClock(side,{...job,...override},result),null,'Stale selection must lose its clock');
        assert.equal(finding(override).pair,null);
        setPacketPictureContext(result,selection.context,side);
        result.sequences[i]=selection.samples;
        const outside=finding(override);
        assert.equal(outside.pair,null);
        assert.match(outside.text,/Outside the selected video PID/);
        setPacketPictureContext(result,eventDeck.context,side);
    }
    result.sequences[i]=wrongTimes.map(timeUs=>({timeUs:timeUs-wrongTimes[0]}));
    const wrong=finding();
    assert.equal(wrong.pair,null);
    assert.match(wrong.text,/No mapped picture in this interval/);

    result.sequences[i]=eventDeck.samples;
    assert.equal(finding({file:cleanInput}).pair,null,'The opposite deck file must not supply a clock');
    assert.equal(finding().pair,1);
}

function withDiscontinuity(bytes,targetPID) {
    for (let offset=0;offset<bytes.length;offset+=packetSize) {
        if ((((bytes[offset+1]&31)<<8)|bytes[offset+2])!==targetPID || !(bytes[offset+3]&16)) continue;
        const flag=Buffer.alloc(packetSize,255);
        flag.set([0x47,targetPID>>8,targetPID&255,0x20|(bytes[offset+3]&15),183,0x80]);
        const next=offset+packetSize;
        return Buffer.concat([bytes.subarray(0,next),flag,bytes.subarray(next)]);
    }
    assert.fail('Missing discontinuity target PID '+targetPID);
}

for (const [target,label,reject] of [
    [0,'PAT',true],
    [data.programs[0].pmt,'selected PMT',true],
    [pid,'selected video',true],
    [previousPID,'selected PCR on alternate video',true],
    [data.programs[1].pmt,'other program PMT',false],
    [adjacentPID,'other program video and PCR',false]
]) {
    const flagged=withDiscontinuity(damaged,target), flaggedInput=file(flagged);
    const report=scan(flagged);
    assert.equal(report.pids.find(row=>row.pid===target)?.discontinuities,1,label);
    const result={sequences:[[],eventDeck.samples],metadata:[null,eventDeck.metadata],
        pairs:[{reference:1,candidate:sample},{reference:2,candidate:sample}]};
    const job={data:report,file:flaggedInput,program,videoPID:pid};
    setPacketPictureContext(result,eventDeck.context,'b');
    assert.equal(packetFinding('b',job,result).pair,null,label+' must not reuse the original file map');
    if (reject) {
        assert.equal(await verifiedImportedAVCMap(flaggedInput,{program,pid,decodedTimes:eventDeck.decodedTimes}),
            null,label+' must reject mapping');
    } else {
        const mapped=await deck(flaggedInput,program,pid);
        setPacketPictureContext(result,mapped.context,'b');
        assert.equal(packetFinding('b',job,result).pair,0,label+' must leave navigation available');
    }
}
console.log('PASS two-program imported AVC navigation on both decks, shifted clocks, repeated indices and discontinuities');

if (process.argv.includes('--browser')) {
    const {default:localPlayer}=await import('../ui/local-player.cjs');
    const {default:{selectReel}}=await import('../ui/test-card.cjs');
    await localPlayer(async page=>{
        const q=id=>page.locator('#'+id);
        const setup=async()=>{
            const edit=q('deck-setup[aria-expanded=false]');
            if (await edit.isVisible()) await edit.click();
        };
        async function select(side,service,videoPID) {
            await setup();
            await q('ts-video-'+side).selectOption(service+':'+videoPID);
            await page.waitForFunction(({side,title})=>
                document.querySelector('#ready-'+side).dataset.state==='loaded' &&
                document.querySelector('#name-'+side).title===title,
                {side,title:`Program ${service} · Video PID ${videoPID}`});
        }
        async function compare(service,videoPID) {
            if (await q('compare').isVisible()) await q('compare').click();
            else {
                await q('tab-report').click();
                await q('report-action').filter({hasText:/^Compare clips$/}).click();
            }
            await page.waitForFunction(()=>Number(document.querySelector('#count').textContent)>0 &&
                !document.querySelector('#show-tapes').disabled,null,{timeout:30000});
            await q('tab-ts').click();
            await q('ts-tab-overview').click();
            const map=q('ts-picture-map');
            await map.getByText(`A · Program ${service} · Video PID ${videoPID} · 24/24 samples located`,
                {exact:true}).waitFor({timeout:30000});
            await map.getByRole('slider',{name:'Seek matched TS pictures'}).press('Home');
            assert.equal(await q('timeline').inputValue(),'1');
        }
        async function openFault(reason) {
            await q('tab-report').click();
            const mux=q('report-mux-a');
            const label=await mux.innerText();
            assert.match(label,/Original · 2 programs/);
            assert(label.includes(`Detection at packet ${faultByte/packetSize}`),label);
            if (reason) {
                assert(label.includes(reason),label);
                assert.doesNotMatch(label,/Picture packet|PTS/);
            } else {
                assert(label.includes(`Picture packet ${byte/packetSize} · PTS ${pts} (90 kHz) · Program ${program} · Video PID ${pid}`),label);
            }
            await mux.getByRole('button',{name:/0 CC · 0 TEI · 0 CRC · 1 malformed/}).click();
            const finding=q('ts-finding');
            await finding.waitFor();
            const text=await finding.innerText();
            assert(text.includes(`packet ${faultByte/packetSize} · byte ${faultByte} · PID ${pid}`),text);
            return text;
        }

        // Use the real Two programs shelf action with the generated fault fixture.
        await page.route(new URL('demo-mpts.js',page.url()).href,route=>route.fulfill({
            contentType:'text/javascript',body:`export default '${damaged.toString('base64')}';`
        }));
        await q('options-open').click();
        for (const id of ['auto-preview','auto-vmaf','auto-audio','auto-ai']) await q(id).uncheck();
        await q('auto-mux').check();
        await q('options-close').click();
        await selectReel(page,'mpts');
        await q('demo-mpts').click();
        await select('a',program,pid);
        await setup();
        await q('b').setInputFiles({name:'control.ts',mimeType:'video/mp2t',buffer:clean});
        await select('b',program,pid);
        await compare(program,pid);
        await q('ts-side-a').click();
        await q('ts-program').selectOption(String(adjacentProgram));
        assert.match(await openFault(),/nearest mapped sample/);
        const matched=Number(await q('timeline').inputValue());
        assert(matched>1);

        await select('a',adjacentProgram,adjacentPID);
        const before=await q('timeline').inputValue();
        assert.match(await openFault('No verified picture map'),/No verified picture map/);
        assert.equal(await q('timeline').inputValue(),before);
        await compare(adjacentProgram,adjacentPID);
        assert.match(await openFault('Outside the selected video PID'),/Outside the selected video PID/);
        assert.equal(await q('timeline').inputValue(),'1');

        await select('a',program,pid);
        await compare(program,pid);
        assert.match(await openFault(),/nearest mapped sample/);
        assert.equal(Number(await q('timeline').inputValue()),matched);
        console.log('PASS Two programs shelf, verified jump, stale and other-program refusal, and re-selection');
    },'empty');
}
