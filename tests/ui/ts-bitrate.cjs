// SPDX-License-Identifier: LGPL-2.1-or-later
// Generated two-program mux. Known packet positions and PCR deltas are the
// oracle, independent of the scanner. No captured material or network input.
const assert=require('node:assert/strict');
function mux(ms) {
    const cc=new Map(), packets=[];
    function packet(pid) {
        const buf=Buffer.alloc(188,255), n=cc.get(pid)??0;
        buf.set([0x47,pid>>8,pid&255,0x10+n]);
        cc.set(pid,(n+1)%16);
        packets.push(buf);
        return buf;
    }
    function section(pid,program,body) {
        const p=packet(pid);
        p[1]|=64;
        p[4]=0;
        const data=[pid?2:0,0xb0,9+body.length,0,program,0xc1,0,0,...body];
        let crc=-1;
        for (const byte of data) {
            crc^=byte<<24;
            for(let i=0;i<8;i++) crc=(crc<<1)^(crc<0?0x04c11db7:0);
        }
        p.set(data,5);
        p.writeUInt32BE(crc>>>0,5+data.length);
    }
    function tables() {
        section(0,1,[0,101,0xf0,0,0,202,0xf0,1]);
        // Both programs reference the same audio PID 257.
        section(4096,101,[0xe1,0,0xf0,0,27,0xe1,0,0xf0,0,15,0xe1,1,0xf0,0,21,0xe1,3,0xf0,0]);
        section(4097,202,[0xe1,2,0xf0,0,27,0xe1,2,0xf0,0,15,0xe1,1,0xf0,0]);
    }
    function clock(pid,time) {
        const p=packet(pid);
        if (!ms) return;
        p[3]|=32;
        p.set([7,16],4);
        p.writeUInt32BE(time*45,6);
        p.set([126,0],10);
    }
    tables();
    for (let i=0;i<3;i++) {
        clock(256,i*ms);
        clock(258,i*ms*2);
        packet(257);packet(259);packet(8191);
        tables();
        packet(256);packet(333);packet(8191);packet(17);
    }
    return Buffer.concat(packets);
}
require('./local-player.cjs')(async page=>{
    const q=id=>page.locator('#'+id), panel=q('ts-rates');
    const card=side=>panel.locator('.ts-rate-card[data-side="'+side+'"]');
    const a=card('a'), b=card('b'), delta=panel.locator('.ts-rate-delta');
    const tab=name=>q('ts-tab-'+name).click();
    const send=async(side,buffer)=>{
        await tab('overview');
        await q('ts-scan-'+side).setInputFiles({name:side+'.ts',mimeType:'video/mp2t',buffer});
        await q('ts-readings').waitFor();
        await tab('rates');
    };
    const total=side=>card(side).locator('header strong').getAttribute('data-bps');
    await q('tab-ts').click();
    await tab('rates');
    assert(await panel.isHidden());
    await send('a',mux(10));
    await a.waitFor();
    assert.equal(await total('a'),'1804800'); // 24 × 188 × 8 bits in 20 ms.
    assert.equal(await delta.count(),0);
    assert.match(await a.innerText(),/PCR PID 256.*3 samples.*Packets 4–27/);
    await send('b',mux(20));
    await b.waitFor();
    assert.equal(await total('b'),'902400');
    assert(await panel.evaluate(el=>el.scrollWidth<=el.clientWidth+1));
    if (process.env.EVID) await panel.screenshot({path:process.env.EVID+'/mux-'+page.viewportSize().width+'.png'});
    assert.match(await delta.innerText(),/−902.4 kb\/s/);
    const largest=q('ts-top-pids');
    await largest.locator('summary').click();
    await q('ts-breakdown').locator('meter').first().waitFor();
    assert.match(await q('ts-breakdown').innerText(),/PID 256/);
    await largest.locator('summary').click();
    for (const [box,scale] of [[a,1],[b,.5]]) {
        const rates=await box.locator('dl dd').evaluateAll(items=>items.map(x=>Number(x.dataset.bps)));
        assert.deepEqual(rates,[451200,150400,300800,601600,300800].map(n=>n*scale));
        const width=await box.locator('.ts-rate-bar i').evaluateAll(items=>items.reduce((n,x)=>n+parseFloat(x.style.width),0));
        assert(Math.abs(width-100*scale)<.001);
        await box.locator('summary').click();
        await box.locator('tbody').waitFor();
        assert.equal(await box.locator('tbody tr').count(),10);
        assert.match(await box.locator('tr[data-pid="257"]').innerText(),/AAC · P101.*AAC · P202/);
        assert.match(await box.locator('tr[data-pid="333"]').innerText(),/Unmapped/);
        const sum=await box.locator('tbody td[data-bps]').evaluateAll(items=>items.reduce((n,x)=>n+Number(x.dataset.bps),0));
        assert.equal(sum,1804800*scale);
    }
    for (const width of [1440,390,320]) {
        await page.setViewportSize({width,height:860});
        assert(await panel.evaluate(el=>el.clientWidth+1>=el.scrollWidth && document.documentElement.scrollWidth<=innerWidth+1));
    }
    await tab('overview');
    await q('ts-side-a').click();
    await q('ts-program').selectOption('202');
    await tab('rates');
    assert.equal(await total('a'),'902400');
    assert.match(await a.innerText(),/PCR PID 258/);
    assert.match(await delta.innerText(),/ 0 bit\/s/);
    await send('b',mux(0));
    await b.getByText(/Rate unavailable/).waitFor();
    assert.equal(await total('b'),null);
    assert.equal(await delta.count(),0);
    assert.equal(await b.locator('.ts-rate-bar').count(),0);
    // The details can stay expanded when switching to the replacement scan.
    if (!await b.locator('details').evaluate(el=>el.open)) await b.locator('summary').click();
    await b.locator('tbody').waitFor();
    assert.match(await b.locator('thead').innerText(),/Packets/);
    assert.equal(await b.locator('tr[data-pid="257"] td').last().innerText(),'3');
    await q('eject-a').click();
    assert.equal(await a.count(),0);
    assert(await b.isVisible());
    const corrupt=mux(10);
    corrupt[corrupt.length-187]|=128; // TEI after final PCR invalidates the window.
    await send('a',corrupt);
    await a.getByText(/Rate unavailable/).waitFor();
    assert.equal(await panel.locator('[data-bps]').count(),0);
    await send('b',mux(60));
    await b.getByText(/PCR PID 256.*3 samples/).waitFor();
    assert.equal(await total('b'),'300800');
    await tab('overview');
    await q('ts-program').selectOption('202'); // 120 ms between PCRs exceeds the good window.
    await tab('rates');
    await b.getByText(/PCR PID 258.*Rate unavailable/).waitFor();
    assert.equal(await total('b'),null);
    await q('deck-more').locator('summary').click();
    await q('clear').click();
    assert(await panel.isHidden());
    assert.equal(await panel.locator('.ts-rate-card').count(),0);
    console.log('PASS A/B mux rates, all PID layers, independent PCR windows, shared audio, no clock, late fault and reset');
},'empty');
