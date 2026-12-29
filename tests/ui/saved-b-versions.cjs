// SPDX-License-Identifier: LGPL-2.1-or-later
// Mac delivery UI, generated clips and a simulated private file bridge.
// Native grants, media validation and storage are tested separately.
const assert=require('node:assert/strict');
const {randomUUID}=require('node:crypto');
const {readFileSync}=require('node:fs');
const {advanced}=require('./encoder-panels.cjs');

require('./local-player.cjs')(async(p,fixture)=>{
    const movie=readFileSync(fixture('sound-b.mp4'));
    const tokens=Array.from({length:32},()=>randomUUID());
    const q=id=>p.locator('#'+id),menu=q('tape-take-b'),stats=q('saved-b-stats');
    await p.addInitScript(({tokens,size})=>{
        const test=window.versionTest={calls:[],saves:[],serial:0};
        const token=()=>tokens[test.serial++];
        window.webkit={messageHandlers:{videoBenchCapture:{async postMessage(msg) {
            if (msg.op==='modelAvailability') return 'unsupported';
            if (msg.op==='deliveryCapabilities') return {
                encoders:['libx264','aac'],pixelFormats:{libx264:['yuv420p']}};
            if (msg.op==='vmaf') {
                test.calls.push(msg);
                throw Error('Unexpected scoring request');
            }
            if (msg.op==='encodeDeliveryFileB') {
                if (test.cancel) return null;
                const i=test.saves.length;
                const savedB={name:'output.mp4',size,modified:1798498800000+i*1000,token:token(),
                    videoCodec:'h264',width:320,height:180,audioCodec:'aac',duration:2};
                test.saves.push(savedB);
                return {folder:'VideoBench Delivery '+(i+1),file:savedB.name,files:1,savedB,
                    ...(test.legacy?{}:{recallSavedB:true})};
            }
            if (msg.op==='selectSavedB') {
                const next=test.saves.at(-1);
                if (msg.token!==next.token) return false;
                test.current=next;
                return true;
            }
            if (msg.op==='recallSavedB') {
                test.calls.push(msg);
                const i=test.saves.findIndex(item=>item.token===msg.token);
                if (i<0 || test.current?.token!==msg.current || test.refuse) return false;
                const old=test.saves[i];
                if (test.stale) return old;
                if (test.delay) await new Promise(resolve=>test.finish=resolve);
                const fresh={...old,token:token()};
                test.saves[i]=test.current=fresh;
                return fresh;
            }
            if (msg.op==='verifySavedBPicture') {
                test.calls.push(msg);
                return ['name','size','modified','token'].every(k=>test.current[k]===msg[k]);
            }
            return true;
        }}}};
    },{size:movie.length,tokens});
    await p.reload();
    await q('options-open').click();
    await q('auto-preview').uncheck();
    await q('options-close').click();
    await q('a').setInputFiles(fixture('sound-a.mp4'));
    const configure=flags=>p.evaluate(flags=>{Object.assign(window.versionTest,flags);},flags);
    const calls=op=>p.evaluate(op=>window.versionTest.calls.filter(msg=>msg.op===op),op);
    const select=index=>menu.evaluate((el,i)=>{
        el.selectedIndex=i;
        el.dispatchEvent(new Event('change',{bubbles:true}));
    },index);
    const selected=()=>menu.evaluate(el=>el.selectedIndex);
    const labels=()=>menu.locator('option').allTextContents();
    const folder=i=>'VideoBench Delivery '+i+' / output.mp4';
    async function expectFolder(i) {
        await p.waitForFunction(name=>document.getElementById('name-b').title===name,folder(i));
        await stats.waitFor({state:'attached'});
    }
    async function save(i) {
        await q('encoder-open').click();
        await advanced(p);
        await q('delivery-preset').selectOption('14');
        await q('delivery-file-b').click();
        if (i) await expectFolder(i);
        else await q('delivery-feedback').filter({hasText:/cancelled.*B is unchanged/i}).waitFor();
        await q('encoder-close').click();
    }
    async function noMenu() {
        assert(await menu.isHidden());
        assert.deepEqual(await labels(),[]);
    }
    async function manual(enabled) {
        await q('tab-vmaf').click();
        await q('vmaf-inspect').click();
        await q('vmaf-view').waitFor();
        assert.equal(await q('vmaf-run').isEnabled(),enabled);
        await q('vmaf-close').click();
    }
    await save(1);
    await noMenu();
    await save(2);
    await menu.waitFor();
    assert.equal(await selected(),1);
    const order=await labels();
    assert.equal(new Set(order).size,2);
    assert(order.every(label=>label.includes('output.mp4')));
    await q('start-a').fill('0.125');
    await configure({cancel:true});
    await save(0);
    await configure({cancel:false});
    await expectFolder(2);
    assert.deepEqual(await labels(),order);

    // Reject both a refused selection and a replayed grant. Keep B intact.
    for (const flag of ['refuse','stale']) {
        await configure({[flag]:true});
        await select(0);
        await p.waitForFunction(()=>!document.getElementById('tape-take-b').disabled);
        await expectFolder(2);
        assert.equal(await selected(),1);
        assert.equal(await q('start-a').inputValue(),'0.125');
        await configure({[flag]:false});
    }
    await configure({delay:true});
    await select(0);
    await p.waitForFunction(()=>!!window.versionTest.finish);
    assert(await menu.isDisabled());
    await expectFolder(2);
    await p.evaluate(()=>window.versionTest.finish());
    await configure({delay:false});
    await expectFolder(1);
    assert.equal(await selected(),0);
    assert.equal(await q('start-a').inputValue(),'0.125');
    assert.deepEqual(await labels(),order);
    const first={op:'recallSavedB',current:tokens[1],token:tokens[0]};
    assert.deepEqual(await calls('recallSavedB'),[first,first,first]);
    await manual(false);

    // Only opening the newly granted file should enable manual scoring.
    await p.evaluate(async data=>{
        const picker=document.getElementById('saved-b-picker'),transfer=new DataTransfer();
        const bytes=Uint8Array.from(atob(data),c=>c.charCodeAt(0));
        transfer.items.add(new File([bytes],'output.mp4',{type:'video/mp4',
            lastModified:window.versionTest.current.modified}));
        picker.files=transfer.files;
        await picker.onchange();
    },movie.toString('base64'));
    assert.equal((await calls('verifySavedBPicture')).at(-1).token,tokens[2]);
    assert.deepEqual(await labels(),order);
    await manual(true);
    await select(1);
    await expectFolder(2);
    assert.deepEqual((await calls('recallSavedB')).at(-1),
        {op:'recallSavedB',current:tokens[2],token:tokens[1]});
    assert.deepEqual(await labels(),order);
    assert(await q('play-b').isDisabled());
    await manual(false);
    assert.deepEqual(await calls('vmaf'),[]);

    // Only the six most recent successful saves are available in creation order.
    for (let i=3;i<=7;i++) await save(i);
    const last=await labels();
    assert.equal(last.length,6);
    assert.equal(last[0],order[1]);
    assert.equal(await selected(),5);
    await select(0);
    await expectFolder(2);
    assert.deepEqual((await calls('recallSavedB')).at(-1),
        {op:'recallSavedB',current:tokens[8],token:tokens[3]});
    // A delayed change from the picker must be harmless after eject.
    await menu.evaluate(el=>window.versionTest.lastChange=el.onchange);
    await q('eject-b').click();
    await noMenu();
    await menu.evaluate(el=>window.versionTest.lastChange.call(el,new Event('change')));
    assert.equal((await calls('recallSavedB')).length,5);
    await save(8);
    await save(9);
    await menu.waitFor();
    await q('b').setInputFiles(fixture('b.mp4'));
    await noMenu();
    await save(10);
    await save(11);
    await menu.waitFor();
    await q('a').setInputFiles(fixture('a.mp4'));
    await noMenu();
    await configure({legacy:true});
    await save(12);
    await save(13);
    await noMenu();
    assert.equal((await calls('recallSavedB')).length,5);
    assert.deepEqual(await calls('vmaf'),[]);
    console.log('PASS Mac B versions, refusal, fresh selection, picture eligibility, retention, reset and legacy bridge');
});
