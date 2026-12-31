// SPDX-License-Identifier: LGPL-2.1-or-later
// Exercise the actual deck keys. No analysis, comparison, or autoplay.
const assert=require('node:assert/strict');
const {execFileSync}=require('node:child_process');
const {readFileSync}=require('node:fs');
const pcm=file=>execFileSync('ffmpeg',['-nostdin','-v','error','-i',file,'-map','0:a:0','-f','s16le','pipe:1']);
// Strip parameter sets and metadata. Merely rewriting the MP4 must not pass.
const slices=file=>execFileSync('ffmpeg',['-nostdin','-v','error','-i',file,'-map','0:v:0','-c:v','copy',
    '-bsf:v','h264_mp4toannexb,filter_units=pass_types=1-5','-f','h264','pipe:1']);
const webkit=process.env.VIDEOBENCH_WEBKIT==='1';

require('./local-player.cjs')(async(page,fixture)=>{
    const q=id=>page.locator('#'+id);
    const opposite=side=>side==='a'?'b':'a';
    const name=side=>'sound-'+side+'.mp4';
    const dialog=q('encoder-view');
    const close=()=>q('encoder-close').click();
    const load=side=>q(side).setInputFiles(fixture(name(side)));
    await q('options-open').click();
    for (const id of ['auto-preview','auto-audio','auto-ai','auto-mux','auto-vmaf']) await q(id).uncheck();
    // Record an explicit off choice even when the option starts unchecked.
    await q('auto-vmaf').dispatchEvent('change');
    await q('options-close').click();

    async function route(input,output,expected) {
        const origin=input.toUpperCase(), target=output.toUpperCase();
        assert.equal(await q('encoder-from').inputValue(),input);
        assert.equal(await q('encoder-to').inputValue(),output);
        assert.equal(await q('encoder-title').innerText(),'Encode '+origin+' → '+target);
        const take=await q('encoder-source').locator('span').textContent();
        assert(take.endsWith(expected || 'Choose source video'),take);
        assert.equal(await q('encoder-title').getAttribute('aria-label'),'Encode from '+origin+' to '+target+' · '+take);
        assert((await q('encoder-source').getAttribute('aria-label')).endsWith(take));
        assert(await dialog.evaluate(el=>el.scrollWidth<=el.clientWidth+1));
        return take;
    }
    async function open(side,input=side,expected='') {
        const tag=side.toUpperCase();
        const deck=page.locator('.deck-'+side);
        const key=deck.getByRole('button',{name:new RegExp('^ENC on deck '+tag+' · Encode from '+input.toUpperCase()+' to B · ')});
        assert(await key.isEnabled());
        assert.equal(await key.getAttribute('id'),side==='a'?'encoder-open':'encoder-open-b');
        assert(await deck.getByRole('button',{name:'Inspect '+tag+' only',exact:true}).isVisible());
        await key.focus();
        await page.keyboard.press('Enter');
        await dialog.waitFor();
        const take=await route(input,'b',expected);
        assert((await key.getAttribute('title')).endsWith(take));
        if (!expected) assert(await q('encoder-run').isDisabled(),'Empty decks must prompt for a source');
        return take;
    }

    for (const side of ['a','b']) {
        const target=opposite(side);
        assert(await q('inspect-'+side).isDisabled());
        await open(side);
        await close();
        await load(side);
        assert(await q('inspect-'+side).isEnabled());
        assert(await q('inspect-'+target).isDisabled());
        assert(await q('compare').isDisabled());
        await open(target,side,name(side));
        await close();
        await open(side,side,name(side));
        await close();
        await q('eject-'+side).click();
    }

    const original={a:pcm(fixture(name('a'))),b:pcm(fixture(name('b')))};
    assert(!original.a.equals(original.b) && Object.values(original).every(samples=>samples.some(n=>n!==0)));
    await q('b').setInputFiles(['a','b'].map(side=>fixture(name(side))));
    assert.match(await open('b','b',name('a')),/^B1 of 2 · /);
    await close();
    await q('variant').selectOption('1');
    assert.match(await open('b','b',name('b')),/^B2 of 2 · /);
    await close();
    assert.equal(await q('clear').getAttribute('aria-label'),'Eject both decks');
    async function replaceB(accept) {
        const [message]=await Promise.all([
            page.waitForEvent('dialog').then(async d=>{
                const text=d.message();
                if(accept)await d.accept();
                else await d.dismiss();
                return text;
            }),q('encoder-run').click()
        ]);
        assert.match(message,/Replace the original on deck B/);
    }
    const deckState=()=>page.evaluate(()=>['a','b'].map(side=>({
        name:document.getElementById('name-'+side).textContent,
        start:document.getElementById('start-'+side).value,
        selection:document.getElementById('tape-take-'+side).value,
        choices:document.getElementById('tape-take-'+side).options.length
    })));
    for (const [side,target] of [['b','b'],['a','b'],['b','a']]) {
        if (side===target) {
            assert.match(await open('a','b',name('b')),/^B2 of 2 · /);
        } else {
            if (side==='a') {
                await load('a');
                assert(await q('compare').isEnabled());
                assert.equal(await q('compare').innerText(),'Compare clips');
            }
            await open(side,'a',name('a'));
            // The selected B remains the source when changing settings.
            await q('encoder-from').selectOption('b');
            await route('b','b',name('b'));
            if (side==='a') await q('encoder-from').selectOption('a');
            else await q('encoder-to').selectOption('a');
        }
        await require('./encoder-panels.cjs').quick(page);
        await route(side,target,name(side));
        if (webkit) {
            // Some WebKit builds cannot encode this profile. Keep the routing check independent.
            await close();
            continue;
        }
        const source=fixture(name(side)), before=readFileSync(source);
        await q('encoder-preflight[data-state=ready]').waitFor();
        assert(await q('encoder-copy-audio').isChecked());
        assert.match(await q('encoder-run').innerText(),new RegExp('Replace '+target.toUpperCase()));
        const initial=await deckState();
        if (side===target) {
            await replaceB(false);
            assert.deepEqual(await deckState(),initial);
            // Catch a partial frame count even on a fast encoder.
            await q('encode-meter').evaluate(bar=>{
                const observer=new MutationObserver(()=>{
                    if(bar.value>0 && bar.value<99){
                        observer.disconnect();
                        document.getElementById('encoder-stop').click();
                    }
                });
                observer.observe(bar,{attributes:true,attributeFilter:['value']});
            });
            await replaceB(true);
            await q('encoder-status').filter({hasText:/cancelled/i}).waitFor({timeout:30000});
            assert.deepEqual(await deckState(),initial);
            assert(await q('record-handoff').isHidden());
            await q('encoder-preflight[data-state=ready]').waitFor();
            await replaceB(true);
        } else await q('encoder-run').click();
        const save=dialog.getByRole('button',{name:'Save MP4',exact:true});
        await save.waitFor({timeout:30000}).catch(async e=>{throw Error(await q('encoder-status').innerText(),{cause:e});});
        const [download]=await Promise.all([page.waitForEvent('download'),save.click()]);
        const output=await download.path();
        const other=opposite(target);
        assert.equal(await q('name-'+other).textContent(),initial[other==='a'?0:1].name);
        assert.equal(await q('name-'+target).textContent(),download.suggestedFilename());
        assert(readFileSync(source).equals(before));
        const {streams}=JSON.parse(execFileSync('ffprobe',['-v','error','-count_frames',
            '-show_entries','stream=codec_name,nb_read_frames','-of','json',output]));
        assert.deepEqual(streams.map(s=>s.codec_name).sort(),['aac','h264']);
        const frames=Number(streams.find(s=>s.codec_name==='h264').nb_read_frames);
        assert.equal(frames,side==='a'?48:47);
        const inputSlices=slices(source), outputSlices=slices(output);
        assert(inputSlices.length && outputSlices.length && !outputSlices.equals(inputSlices),'Expected a new H.264 encode');
        assert(pcm(output).equals(original[side]),'AAC samples must come from '+side);
        await close();
        assert.equal(await q('play').getAttribute('aria-pressed'),'false');
        assert(await q('stop').isHidden());
        if (side===target) {
            const picker=q('tape-take-b');
            const sourceOption=picker.locator('option').filter({hasText:/^Source .* · sound-b\.mp4 ·/});
            assert.equal(await sourceOption.count(),1);
            assert.equal(await picker.locator('option').filter({hasText:/^Source .* · sound-a\.mp4 ·/}).count(),1);
            const encoded=await picker.inputValue();
            assert(encoded);
            await picker.selectOption(await sourceOption.getAttribute('value'));
            await q('name-b').filter({hasText:name('b')}).waitFor();
            assert.match(await open('a','b',name('b')),/^Source [0-9]+ · /);
            await close();
            await picker.selectOption(encoded);
            assert.match(await open('b','b',download.suggestedFilename()),/^Encode [0-9]+ · /);
            await close();
            await picker.selectOption(await sourceOption.getAttribute('value'));
            await q('name-b').filter({hasText:name('b')}).waitFor();
            console.log('PASS selected B2, declined replacement, mid-encode Stop, retry, both originals and new take in picker');
        }
        const next=side===target?'b':'a';
        await open(side,next,await q('name-'+next).textContent()); // A fresh open resets the override.
        await close();
        console.log('PASS re-encoded H.264 slices and original AAC',side,'→',target,frames,'pictures');
        if (side==='a') await load('b'); // Restore the independently identifiable B source.
    }
    // Inspect the transport on a loaded deck without starting a comparison.
    await q('play-b').click();
    await page.waitForFunction(()=>document.getElementById('play-b').getAttribute('aria-pressed')==='true');
    await q('play-b').click();
    const position=await q('timeline').inputValue();
    await q('options-open').focus();
    await page.keyboard.press('ArrowRight');
    await page.keyboard.press('f');
    assert.equal(await q('timeline').inputValue(),position);
    assert.equal(await page.locator('.review').getAttribute('data-view'),null);
    for (const [width,height] of [[320,840],[390,840],[960,840],[1180,840],[1286,690],[1440,840],[1560,840]]) {
        await page.setViewportSize({width,height});
        const issues=await page.evaluate(async()=>{
            window.scrollTo(0,0);
            await new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(r)));
            const box=s=>document.querySelector(s).getBoundingClientRect();
            const errors=[];
            const a=box('.deck-a'), b=box('.deck-b'), monitor=box('.review');
            if (innerWidth>=960) {
                if (a.bottom>b.top+1 || Math.abs(a.left-b.left)>1 || Math.max(a.right,b.right)>monitor.left+1 ||
                    monitor.top>=a.bottom || monitor.bottom<=b.top) errors.push('expected A above B on the left');
            } else if (a.right>b.left+1 || Math.max(a.bottom,b.bottom)>monitor.top+1) errors.push('tapes overlap');
            const scrub=box('#timeline'), controller=box('.review .controller');
            if (!scrub.width || !scrub.height || scrub.top<box('#screen').bottom-1 ||
                scrub.bottom>controller.top+1 || scrub.bottom>box('#play').top+1)
                errors.push('expected timeline below the picture and above the controls');
            if (innerWidth>=1180) {
                const tabs=box('.selector');
                if (!tabs.width || !tabs.height || tabs.left<monitor.right-1 || tabs.right>innerWidth+1 ||
                    tabs.top < -1 || tabs.bottom>innerHeight+1 || tabs.top>=monitor.bottom)
                    errors.push('expected analysis tabs visible on the right');
            }
            const checkRow=(area,row)=>{
                const keys=row.map(box);
                if (keys.some((k,i)=>!k.width || !k.height || k.left<area.left-1 || k.right>area.right+1 ||
                    k.top<area.top-1 || k.bottom>area.bottom+1 || Math.abs(k.top-keys[0].top)>1 ||
                    i && keys[i-1].right>k.left+1)) errors.push(row.join(' '));
            };
            for (const side of ['a','b']) {
                const deck='.deck-'+side;
                checkRow(box(deck),[deck+' .deck-encode',deck+' #play-'+side,deck+' #inspect-'+side]);
            }
            if (box('#watch').width) errors.push('Duplicate Play');
            checkRow(controller,['#compare']);
            checkRow(monitor,['#mode-a','#mode-wipe','#mode-b','#mode-delta']);
            checkRow(box('#screen'),['#options-open','#enlarge','#monitor-full']);
            checkRow(monitor,['#prev','#rewind','#play','#speed','#loop','#next','#clear']);
            if (document.documentElement.scrollWidth>innerWidth+1) errors.push('page overflow');
            return errors;
        });
        assert.deepEqual(issues,[],width+'px '+issues.join(', '));
    }
    await q('play').click();
    await q('rewind').click();
    assert.equal(await q('play').getAttribute('aria-pressed'),'false');
    assert.equal(await q('watch').getAttribute('data-target'),'A+B');
    console.log('PASS manual playback, stepped transport layout and rewind');
    console.log('PASS keyboard deck routing on empty, single and paired decks',webkit?'(WebKit controls only)':'(Chrome)');
});
