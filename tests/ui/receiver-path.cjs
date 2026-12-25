// Generated MPEG-TS, real loopback receiver and the local player. See ANALYZERS.md.
const assert=require('node:assert/strict');
const {execFileSync,execFile}=require('node:child_process');
const {createSocket}=require('node:dgram');
const {readFileSync}=require('node:fs');
const {promisify}=require('node:util');
const {setTimeout:delay}=require('node:timers/promises');
const receiver=process.env.TRANSPORT_IAT||'transport-iat';
const host='127.0.0.1';

async function capture(bytes,out){
    execFileSync(receiver,['--help']);
    const bind=async()=>{
        const socket=createSocket('udp4');
        await new Promise((resolve,reject)=>socket.once('error',reject).bind(0,host,resolve));
        return socket;
    };
    const sender=await bind();
    try {
        const probe=await bind(), port=probe.address().port;
        await new Promise(resolve=>probe.close(resolve));
        const child=promisify(execFile)(receiver,['--listen',host+':'+port,'--mode','udp',
            '--source',host+':'+sender.address().port,'--seconds','2','--sample',out],{timeout:6000});
        const send=async()=>{
            await delay(200);
            for(let i=0;i<bytes.length;i+=1316) {
                await new Promise((resolve,reject)=>sender.send(bytes.subarray(i,i+1316),port,host,
                    err=>err?reject(err):resolve()));
                await delay(1);
            }
        };
        const [{stdout}]=await Promise.all([child,send()]);
        assert(readFileSync(out).equals(bytes),'UDP sample must match every input packet');
        const report=JSON.parse(stdout);
        assert.equal(report.transport_errors,1);
        assert.equal(report.ts_packets,bytes.length/188);
        assert.equal(report.iat.intervals,Math.ceil(bytes.length/1316)-1);
        return report;
    } finally {sender.close();}
}

function flag(bytes,pid) {
    assert.equal(bytes.length%188,0);
    const copy=Buffer.from(bytes);
    for(let n=Math.floor(bytes.length/376);n<copy.length/188;n++){
        const i=n*188;
        if((copy.readUInt16BE(i+1)&8191)!==pid)continue;
        copy[i+1]|=128; // TEI. Preserve packet count, timestamps and all other services.
        return {bytes:copy,packet:n};
    }
    assert.fail('Missing PID '+pid);
}

require('./local-player.cjs')(async(page,file)=>{
    const q=id=>page.locator('#'+id);
    const select=async(side,program)=>q('ts-video-'+side).selectOption(program);
    const mux=(...args)=>execFileSync('ffmpeg',['-nostdin','-v','error','-i',file('a.mp4'),...args,
        '-c:v','copy','-f','mpegts','pipe:1'],{maxBuffer:4*1024*1024});
    const one=mux('-map','0:v','-streamid','0:256','-mpegts_service_id','101');
    const two=mux('-i',file('b.mp4'),'-map','0:v','-map','1:v','-streamid','0:256','-streamid','1:512',
        '-program','program_num=101:st=0','-program','program_num=202:st=1');
    const fault=flag(two,512);
    const report=await capture(fault.bytes,file('air.ts'));
    // Known independently from the receiver's packet counts in arrival order.
    let end=0;
    const bin=report.timeline.bins.findIndex(b=>(end+=b.ts_packets)>fault.packet);
    assert.equal(report.timeline.bins[bin].transport_errors,1);
    const load=async(side,buffer,errors)=>{
        await q(side).setInputFiles({name:'video.ts',mimeType:'video/mp2t',buffer});
        await q('ts-video-'+side).waitFor();
        await q('tab-ts').click();
        await q('ts-tab-overview').click();
        await q('ts-faults').filter({hasText:new RegExp('^'+errors+'$')}).waitFor();
        assert.equal(await q('ts-meter').getAttribute('data-side'),side);
        assert.equal(await q('ts-packets').innerText(),(buffer.length/188).toLocaleString('en-US'));
    };
    const graph=async(program,pid)=>{
        assert.equal(await q('ts-program').inputValue(),String(program));
        assert.equal(await q('ts-stream').inputValue(),String(pid));
    };
    const compare=async(count)=>{
        await q('compare').click();
        await q('tab-report').click();
        await q('results').waitFor({timeout:30000});
        assert.equal(await q('count').textContent(),String(count),await q('status').textContent());
    };
    await load('a',one,0);
    assert.equal(await q('ts-video-a').inputValue(),'101:256');
    await graph(101,256);
    await load('b',two,0);
    assert.equal(await q('ts-video-b').inputValue(),'');
    await select('b','202:512');
    await q('ts-ready-b').filter({hasText:/Meter uses original/}).waitFor();
    await graph(202,512);
    await compare(47);
    assert.match(await q('unpaired-a').textContent(),/^1 of 48 unpaired/);
    console.log('PASS single program, explicit second service, 47 pairs and one real gap.');

    await load('b',fault.bytes,1);
    await select('b','202:512');
    await q('ts-ready-b').filter({hasText:/damaged/}).waitFor();
    assert(await q('compare').isDisabled());
    assert.equal(await q('count').textContent(),'');
    await select('b','101:256');
    await q('ts-ready-b').filter({hasText:/Meter uses original/}).waitFor();
    await graph(101,256);
    await q('ts-tab-iat').click();
    await q('ts-arrival-file').setInputFiles({name:'air.json',mimeType:'application/json',
        buffer:Buffer.from(JSON.stringify(report))});
    await q('ts-arrival-binding').filter({hasText:/Recording verified · Deck B/}).waitFor({state:'attached'});
    await compare(48);
    await q('next').click();
    const pair=await q('timeline').inputValue();
    await q('tab-gsi').click();
    if(!await q('gi-review').evaluate(el=>el.open))await q('gi-review').locator('summary').click();
    await q('gi-read').click();
    if (!await q('gi-references').evaluate(e=>e.open)) await q('gi-reference-label').click();
    const finding=q('gi-notes').locator('button').filter({hasText:/transport error flag set/});
    const evidence=await finding.textContent();
    assert(evidence.includes('packet '+fault.packet+' · byte '+fault.packet*188+' · PID 512'),evidence);
    assert.match(evidence,/Program 202.*Receiver .*peak IAT/);
    await finding.click();
    await graph(202,512);
    assert.equal(await q('ts-arrival-slider').inputValue(),String(bin));
    assert.equal(await q('ts-video-b').inputValue(),'101:256');
    assert.equal(await q('timeline').inputValue(),pair);
    assert.equal(await q('count').textContent(),'48');
    console.log('PASS impaired multiplex, protected deck, verified PID, packet and receiver window.');

    await load('b',two,0);
    await q('ts-arrival-binding').filter({hasText:/Independent/}).waitFor({state:'attached'});
    await select('b','202:512');
    await q('ts-ready-b').filter({hasText:/Meter uses original/}).waitFor();
    const bad=flag(one,256);
    await load('a',bad.bytes,1);
    await graph(101,256);
    await q('tab-report').click();
    await q('report-mux-a').locator('button').click();
    assert((await q('ts-finding').innerText()).includes('packet '+bad.packet+' · byte '+bad.packet*188+' · PID 256'));
    assert.doesNotMatch(await q('ts-finding').innerText(),/Receiver/);
    await load('a',one,0);
    await compare(47);
    assert.equal(await q('ts-video-b').inputValue(),'202:512');
    console.log('PASS same-size mismatch, single-program fault, reload and recovery with original gap.');
},'video');
